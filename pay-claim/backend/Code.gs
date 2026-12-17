/**
 * ระบบเบิกค่าสอนเกินภาระงาน — แบ็กเอนด์ (Google Apps Script)
 * เก็บข้อมูลของแผนกไว้ใน Google Sheet แผ่นนี้ และตรวจชื่อผู้ใช้/รหัสผ่านของแผนก
 *
 * ตั้งค่า: Project Settings (ไอคอนเฟือง) › Script Properties › เพิ่ม
 *   USERNAME = ชื่อผู้ใช้ของแผนก      PASSWORD = รหัสผ่านของแผนก
 * แล้ว Deploy › New deployment › Web app (Execute as: Me, Who has access: Anyone)
 * ดูขั้นตอนเต็มใน README.md
 */

var SHEET_NAME = 'data';        // แผ่นงานเก็บข้อมูล (สร้างให้เอง)
var CHUNK = 40000;              // 1 เซลล์ใน Sheet เก็บได้ไม่เกิน 50,000 ตัวอักษร จึงแบ่งเอกสารใหญ่เป็นท่อน
var TOKEN_DAYS = 30;            // อายุการจำการล็อกอิน
var MAX_FAILS = 8;              // ใส่รหัสผิดเกินนี้จะถูกล็อก 15 นาที (นับรวมทุกเครื่อง)
var LOCK_SECONDS = 900;

function doGet() {
  return out_({ ok: true, name: 'otpay', message: 'ระบบพร้อมใช้งาน' });
}

function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var c = cfg_();
    if (req.action === 'login') return out_(login_(req, c));
    if (!checkToken_(req.token, c)) return out_({ ok: false, error: 'auth' });
    if (req.action === 'list') return out_(list_(Number(req.since) || 0));
    if (req.action === 'setMany') return out_(setMany_(req.docs || []));
    if (req.action === 'del') return out_(setMany_([{ path: req.path, deleted: true }]));
    if (req.action === 'ping') return out_({ ok: true });
    return out_({ ok: false, error: 'bad_action' });
  } catch (err) {
    return out_({ ok: false, error: 'server', message: String(err && err.message || err) });
  }
}

/* ---------------- ล็อกอิน ---------------- */
function cfg_() {
  var p = PropertiesService.getScriptProperties();
  var user = p.getProperty('USERNAME'), pass = p.getProperty('PASSWORD');
  if (!user || !pass) throw new Error('ยังไม่ได้ตั้ง USERNAME และ PASSWORD ใน Script Properties');
  var secret = p.getProperty('SECRET');
  if (!secret) { secret = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SECRET', secret); }
  return { user: String(user).trim().toLowerCase(), pass: String(pass), secret: secret };
}

function login_(req, c) {
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('fails') || 0);
  if (fails >= MAX_FAILS) return { ok: false, error: 'locked' };
  var okUser = safeEq_(String(req.user || '').trim().toLowerCase(), c.user);
  var okPass = safeEq_(String(req.pass || ''), c.pass);
  if (!(okUser && okPass)) {
    cache.put('fails', String(fails + 1), LOCK_SECONDS);
    return { ok: false, error: 'bad_login' };
  }
  cache.remove('fails');
  return { ok: true, token: makeToken_(c), days: TOKEN_DAYS };
}

// โทเค็นผูกกับรหัสผ่านปัจจุบัน: เปลี่ยนรหัสผ่านเมื่อไร ทุกเครื่องต้องล็อกอินใหม่
function sign_(text, c) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, c.secret + '|' + c.pass));
}
function makeToken_(c) {
  var exp = String(Date.now() + TOKEN_DAYS * 86400000);
  return exp + '.' + sign_(exp, c);
}
function checkToken_(t, c) {
  var parts = String(t || '').split('.');
  if (parts.length !== 2 || !(Number(parts[0]) > Date.now())) return false;
  return safeEq_(sign_(parts[0], c), parts[1]);
}
function safeEq_(a, b) {
  a = String(a); b = String(b);
  var d = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

/* ---------------- เก็บข้อมูล ---------------- */
// แผ่น data: A=path  B=chunk  C=json  D=updatedAt(ms)  E=deleted(1)
function sheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.getRange(1, 1, 1, 5).setValues([['path', 'chunk', 'json', 'updatedAt', 'deleted']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readAll_(sh) {
  var n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, 5).getValues() : [];
}

function groups_(rows) { // path -> {rows:[sheetRow...], chunks:[...], updatedAt, deleted}
  var g = {};
  rows.forEach(function (r, i) {
    var path = r[0]; if (!path) return;
    var o = g[path] || (g[path] = { rows: [], parts: [], updatedAt: 0, deleted: false });
    o.rows.push(i + 2); o.parts[Number(r[1]) || 0] = String(r[2] || '');
    o.updatedAt = Math.max(o.updatedAt, Number(r[3]) || 0); o.deleted = r[4] === 1 || r[4] === '1';
  });
  return g;
}

function list_(since) {
  var g = groups_(readAll_(sheet_())), docs = [], max = since;
  Object.keys(g).forEach(function (path) {
    var o = g[path]; if (o.updatedAt <= since) return;
    max = Math.max(max, o.updatedAt);
    if (o.deleted) docs.push({ path: path, deleted: true, updatedAt: o.updatedAt });
    else { var data = null; try { data = JSON.parse(o.parts.join('')); } catch (e) { return; } docs.push({ path: path, data: data, updatedAt: o.updatedAt }); }
  });
  return { ok: true, docs: docs, since: max };
}

function validPath_(p) { return typeof p === 'string' && /^[\w.~:@+\/-]{1,200}$/.test(p) && p.charAt(0) !== '/'; }

function setMany_(docs) {
  if (!docs.length) return { ok: true, saved: 0 };
  if (docs.length > 40) return { ok: false, error: 'too_many' };
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var sh = sheet_(), props = PropertiesService.getScriptProperties();
    var g = groups_(readAll_(sh)), last = Number(props.getProperty('LAST_TS') || 0), appendRows = [];
    docs.forEach(function (d) {
      if (!validPath_(d.path)) throw new Error('path ไม่ถูกต้อง: ' + d.path);
      last = Math.max(Date.now(), last + 1);
      var json = d.deleted ? '' : JSON.stringify(d.data === undefined ? null : d.data);
      var parts = []; for (var i = 0; i < json.length || i === 0; i += CHUNK) parts.push(json.substr(i, CHUNK));
      var old = g[d.path] ? g[d.path].rows : [];
      parts.forEach(function (txt, k) {
        var row = [d.path, k, txt, last, d.deleted ? 1 : ''];
        if (k < old.length) sh.getRange(old[k], 1, 1, 5).setValues([row]); else appendRows.push(row);
      });
      for (var k = parts.length; k < old.length; k++) sh.getRange(old[k], 1, 1, 5).clearContent(); // ท่อนเก่าที่เกิน
    });
    if (appendRows.length) sh.getRange(sh.getLastRow() + 1, 1, appendRows.length, 5).setValues(appendRows);
    props.setProperty('LAST_TS', String(last));
    return { ok: true, saved: docs.length };
  } finally { lock.releaseLock(); }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
