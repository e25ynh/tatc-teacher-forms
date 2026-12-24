/**
 * ระบบเบิกค่าสอนเกินภาระงาน — แบ็กเอนด์ (Google Apps Script)
 * เก็บข้อมูลของแผนกไว้ใน Google Sheet แผ่นนี้ และตรวจชื่อผู้ใช้/รหัสผ่านของแผนก
 *
 * 1 แผนก = 1 ชื่อผู้ใช้ (ใช้ร่วมกันได้กี่คนก็ได้) และแต่ละแผนกเห็นเฉพาะข้อมูลของแผนกตัวเอง
 * ตั้งค่า: Project Settings (ไอคอนเฟือง) › Script Properties › เพิ่มทีละแผนก
 *   ชื่อคุณสมบัติ  USER:ชื่อผู้ใช้   ค่า = รหัสผ่านของแผนกนั้น   (เช่น  USER:basic-tech = รหัสผ่าน)
 *   (ชื่อผู้ใช้ใช้ a-z 0-9 _ - ได้ ไม่เกิน 40 ตัว; แบบเดิม USERNAME + PASSWORD ยังใช้ได้ เป็น 1 แผนก)
 * สมัครใช้งานเองจากหน้าล็อกอิน (action: register) เปิดไว้ตามค่าเริ่มต้น — 1 ชื่อแผนก = 1 บัญชี ซ้ำไม่ได้
 *   ปิดการสมัคร: เพิ่ม Script Property  REGISTER = off   (แผนกที่สมัครแล้วจะเห็นเป็น USER:ชื่อ ลบ/เปลี่ยนรหัสได้ที่นั่น)
 * รหัสผ่านที่ตั้งเอง (USER:ชื่อ = รหัสผ่านธรรมดา) จะถูกแปลงเป็นค่าเข้ารหัส (h1$…) อัตโนมัติเมื่อแผนกนั้นล็อกอินครั้งถัดไป
 * สำรองข้อมูลอัตโนมัติรายสัปดาห์: เลือกฟังก์ชัน setupBackup ในแถบด้านบนของตัวแก้ไข แล้วกด Run หนึ่งครั้ง (ดูคู่มือ)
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
    if (req.action === 'login') return out_(login_(req));
    if (req.action === 'register') return out_(register_(req));
    if (req.action === 'reset') return out_(reset_(req));
    var user = checkToken_(req.token);
    if (!user) return out_({ ok: false, error: 'auth' });
    if (req.action === 'list') return out_(list_(user, Number(req.since) || 0));
    if (req.action === 'setMany') return out_(setMany_(user, req.docs || []));
    if (req.action === 'del') return out_(setMany_(user, [{ path: req.path, deleted: true }]));
    if (req.action === 'newrecovery') return out_(newRecovery_(user, req));
    if (req.action === 'ping') return out_({ ok: true, user: user, features: features_() });
    return out_({ ok: false, error: 'bad_action' });
  } catch (err) {
    return out_({ ok: false, error: 'server', message: String(err && err.message || err) });
  }
}

/* ---------------- ล็อกอิน ---------------- */
var USER_RE = /^[a-z0-9_-]{1,40}$/;

function secret_() {
  var p = PropertiesService.getScriptProperties(), secret = p.getProperty('SECRET');
  if (!secret) { secret = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SECRET', secret); }
  return secret;
}

// รายชื่อแผนกทั้งหมดจาก Script Properties: {ชื่อผู้ใช้: รหัสผ่าน}
function usersFrom_(all) {
  var u = {};
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('USER:') === 0) { var n = k.slice(5).trim().toLowerCase(); if (USER_RE.test(n) && all[k]) u[n] = String(all[k]); }
  });
  if (all.USERNAME && all.PASSWORD) { var n0 = String(all.USERNAME).trim().toLowerCase(); if (USER_RE.test(n0) && !u[n0]) u[n0] = String(all.PASSWORD); }
  return u;
}
/* ---------------- เข้ารหัสรหัสผ่าน ----------------
 * USER:ชื่อ เก็บเป็น  h1$เกลือ$แฮช  (HMAC-SHA256 วนซ้ำ HASH_ROUNDS รอบ + SECRET ของระบบ) — ผู้ที่เปิดดู Script Properties ไม่เห็นรหัสผ่านจริง
 * ถ้าค่าเป็นข้อความธรรมดา (ผู้ดูแลพิมพ์เอง/บัญชีเก่า) ยังล็อกอินได้ และระบบจะแปลงเป็นค่าเข้ารหัสให้เมื่อล็อกอินสำเร็จ */
var HASH_ROUNDS = 100;
function hashPw_(name, pw, salt) {
  var key = secret_() + '|' + salt, v = 'pw|' + name + '|' + pw;
  for (var i = 0; i < HASH_ROUNDS; i++) v = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(v, key));
  return v;
}
function makeHash_(name, pw) { var salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16); return 'h1$' + salt + '$' + hashPw_(name, pw, salt); }
function isHashed_(s) { return /^h1\$[0-9a-f]{16}\$[\w-]+=*$/.test(String(s)); }
function checkPw_(name, stored, pw) {
  stored = String(stored || '');
  if (isHashed_(stored)) { var p = stored.split('$'); return safeEq_(p[2], hashPw_(name, pw, p[1])); }
  return stored !== '' && safeEq_(stored, pw);
}
// แปลงรหัสผ่านธรรมดาของแผนกนี้เป็นค่าเข้ารหัส (เรียกหลังตรวจรหัสผ่านถูกแล้ว) · คืนค่าที่เก็บอยู่ตอนนี้
function upgradePw_(name, pw) {
  var P = PropertiesService.getScriptProperties(), lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var all = P.getProperties(), cur = usersFrom_(all)[name];
    if (!cur || isHashed_(cur) || !safeEq_(cur, pw)) return cur || '';
    var h = makeHash_(name, pw);
    P.setProperty('USER:' + name, h);
    if (all.USERNAME && String(all.USERNAME).trim().toLowerCase() === name) { P.deleteProperty('USERNAME'); P.deleteProperty('PASSWORD'); } // แบบเดิม 1 แผนก ย้ายมาอยู่ USER: แล้ว
    return h;
  } finally { lock.releaseLock(); }
}

function registerOn_(all) { return String((all || PropertiesService.getScriptProperties().getProperties()).REGISTER || '').trim().toLowerCase() !== 'off'; }
function users_() {
  var all = PropertiesService.getScriptProperties().getProperties(), u = usersFrom_(all);
  if (!Object.keys(u).length && !registerOn_(all)) throw new Error('ยังไม่ได้ตั้งผู้ใช้ — เพิ่ม USER:ชื่อผู้ใช้ ใน Script Properties');
  return u;
}

// สมัครใช้งานเอง: 1 ชื่อแผนก = 1 รหัสผ่าน (ชื่อซ้ำสมัครไม่ได้) แล้วล็อกอินให้ทันที
var REG_PER_HOUR = 20;           // กันสมัครรัวๆ (รวมทุกเครื่อง)
var MIN_PASS = 8;
function register_(req) {
  var P = PropertiesService.getScriptProperties();
  if (!registerOn_(P.getProperties())) return { ok: false, error: 'register_off' };
  var name = String(req.user || '').trim().toLowerCase(), pw = String(req.pass || '');
  if (!USER_RE.test(name)) return { ok: false, error: 'bad_name' };
  if (pw.length < MIN_PASS || pw.length > 100) return { ok: false, error: 'weak_pass' };
  var cache = CacheService.getScriptCache(), ck = 'regs:' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH'), cnt = Number(cache.get(ck) || 0);
  if (cnt >= REG_PER_HOUR) return { ok: false, error: 'rate_limited' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (usersFrom_(P.getProperties())[name]) return { ok: false, error: 'name_taken' };
    var stored = makeHash_(name, pw);
    P.setProperty('USER:' + name, stored);
    var recovery = setRecovery_(name);
  } finally { lock.releaseLock(); }
  cache.put(ck, String(cnt + 1), 3600);
  return { ok: true, token: makeToken_(name, stored), days: TOKEN_DAYS, user: name, features: features_(), registered: true, recovery: recovery };
}

/* ---------------- ลืมรหัสผ่าน: รหัสกู้คืน ----------------
 * ตอนสมัคร (และกด 🔑 รหัสกู้คืน ในแอป) ระบบสร้างรหัสกู้คืน 16 ตัว แสดงให้เห็นครั้งเดียว เก็บเฉพาะค่าแฮชไว้ที่ Script Property  REC:ชื่อ
 * ลืมรหัสผ่าน → กรอกชื่อผู้ใช้ + รหัสกู้คืน + รหัสผ่านใหม่ (ใช้ได้ครั้งเดียว ระบบออกรหัสกู้คืนใหม่ให้ทันที)
 * บัญชีที่ผู้ดูแลตั้งเอง/สมัครก่อนมีระบบนี้ ยังไม่มี REC: → ล็อกอินแล้วกด 🔑 รหัสกู้คืน เพื่อสร้าง หรือให้ผู้ดูแลเปลี่ยนค่า USER:ชื่อ ให้ */
var REC_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newRecoveryCode_() {
  var u = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''), out = '';
  for (var i = 0; i < 16; i++) out += REC_ALPHA.charAt(parseInt(u.substr(i * 2, 2), 16) % REC_ALPHA.length);
  return out.replace(/(.{4})(?=.)/g, '$1-');
}
function recHash_(name, code) {
  var c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('rec|' + name + '|' + c, secret_()));
}
function setRecovery_(name) { var code = newRecoveryCode_(); PropertiesService.getScriptProperties().setProperty('REC:' + name, recHash_(name, code)); return code; }

function reset_(req) {
  var P = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  var name = String(req.user || '').trim().toLowerCase(), pw = String(req.pass || '');
  if (!USER_RE.test(name)) return { ok: false, error: 'bad_name' };
  var key = 'rfails:' + name, fails = Number(cache.get(key) || 0);
  if (fails >= MAX_FAILS) return { ok: false, error: 'locked' };
  if (pw.length < MIN_PASS || pw.length > 100) return { ok: false, error: 'weak_pass' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  var recovery, stored;
  try {
    var all = P.getProperties();
    if (!usersFrom_(all)[name]) { cache.put(key, String(fails + 1), LOCK_SECONDS); return { ok: false, error: 'bad_code' }; }
    if (!all['REC:' + name]) return { ok: false, error: 'no_recovery' };
    if (!safeEq_(all['REC:' + name], recHash_(name, req.code))) { cache.put(key, String(fails + 1), LOCK_SECONDS); return { ok: false, error: 'bad_code' }; }
    stored = makeHash_(name, pw);
    P.setProperty('USER:' + name, stored);      // เปลี่ยนรหัสผ่าน → โทเค็นเดิมของแผนกนี้ใช้ไม่ได้ทุกเครื่อง
    recovery = setRecovery_(name);
  } finally { lock.releaseLock(); }
  cache.remove(key); cache.remove('fails:' + name);
  return { ok: true, token: makeToken_(name, stored), days: TOKEN_DAYS, user: name, features: features_(), recovery: recovery };
}

// ล็อกอินอยู่แล้ว ขอรหัสกู้คืนใหม่ (ต้องยืนยันรหัสผ่านปัจจุบัน) — รหัสเก่าใช้ไม่ได้อีก
function newRecovery_(user, req) {
  var cache = CacheService.getScriptCache(), key = 'fails:' + user, fails = Number(cache.get(key) || 0);
  if (fails >= MAX_FAILS) return { ok: false, error: 'locked' };
  if (!checkPw_(user, users_()[user], String(req.pass || ''))) { cache.put(key, String(fails + 1), LOCK_SECONDS); return { ok: false, error: 'bad_login' }; }
  cache.remove(key);
  return { ok: true, recovery: setRecovery_(user) };
}

function login_(req) {
  var name = String(req.user || '').trim().toLowerCase(), cache = CacheService.getScriptCache();
  var key = 'fails:' + name.slice(0, 40), fails = Number(cache.get(key) || 0);
  if (fails >= MAX_FAILS) return { ok: false, error: 'locked' };
  var U = users_(), good = false, pw = String(req.pass || '');
  Object.keys(U).forEach(function (n) { if (safeEq_(n, name) && checkPw_(n, U[n], pw)) good = true; });
  if (!good) { cache.put(key, String(fails + 1), LOCK_SECONDS); return { ok: false, error: 'bad_login' }; }
  cache.remove(key);
  var stored = isHashed_(U[name]) ? U[name] : upgradePw_(name, pw); // บัญชีเก่ารหัสผ่านธรรมดา → แปลงเป็นค่าเข้ารหัส
  return { ok: true, token: makeToken_(name, stored), days: TOKEN_DAYS, user: name, features: features_() };
}

function features_() { return {}; }

// โทเค็น = หมดอายุ.ผู้ใช้.ลายเซ็น  ผูกกับรหัสผ่านปัจจุบันของแผนกนั้น: เปลี่ยนรหัสผ่านเมื่อไร ทุกเครื่องของแผนกต้องล็อกอินใหม่
function sign_(text, pass) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret_() + '|' + pass));
}
function makeToken_(user, pass) {
  var body = String(Date.now() + TOKEN_DAYS * 86400000) + '.' + user;
  return body + '.' + sign_(body, pass);
}
// คืนชื่อผู้ใช้ถ้าโทเค็นถูกต้อง ไม่เช่นนั้นคืน ''
function checkToken_(t) {
  var parts = String(t || '').split('.');
  if (parts.length !== 3 || !(Number(parts[0]) > Date.now()) || !USER_RE.test(parts[1])) return '';
  var pass = users_()[parts[1]]; if (!pass) return '';
  return safeEq_(sign_(parts[0] + '.' + parts[1], pass), parts[2]) ? parts[1] : '';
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

// ข้อมูลของแต่ละแผนกเก็บใต้ "ชื่อผู้ใช้/" ในคอลัมน์ path จึงอ่านและเขียนได้เฉพาะของแผนกตัวเอง
function list_(user, since) {
  var props = PropertiesService.getScriptProperties();
  var tsUser = Number(props.getProperty('TS:' + user) || 0);
  if (tsUser && tsUser <= since) return { ok: true, docs: [], since: since }; // ไม่มีอะไรเปลี่ยน ไม่ต้องอ่านทั้งชีต
  var g = groups_(readAll_(sheet_())), docs = [], max = since, pre = user + '/';
  Object.keys(g).forEach(function (full) {
    if (full.indexOf(pre) !== 0) return;
    var path = full.slice(pre.length), o = g[full]; if (o.updatedAt <= since) return;
    max = Math.max(max, o.updatedAt);
    if (o.deleted) docs.push({ path: path, deleted: true, updatedAt: o.updatedAt });
    else { var data = null; try { data = JSON.parse(o.parts.join('')); } catch (e) { return; } docs.push({ path: path, data: data, updatedAt: o.updatedAt }); }
  });
  return { ok: true, docs: docs, since: max };
}

function validPath_(p) { return typeof p === 'string' && /^[\w.~:@+\/-]{1,200}$/.test(p) && p.charAt(0) !== '/' && p.indexOf('..') < 0; }

function setMany_(user, docs) {
  if (!docs.length) return { ok: true, saved: 0 };
  if (docs.length > 40) return { ok: false, error: 'too_many' };
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var sh = sheet_(), props = PropertiesService.getScriptProperties();
    var g = groups_(readAll_(sh)), last = Number(props.getProperty('LAST_TS') || 0), appendRows = [];
    docs.forEach(function (d) {
      if (!validPath_(d.path)) throw new Error('path ไม่ถูกต้อง: ' + d.path);
      var full = user + '/' + d.path;
      last = Math.max(Date.now(), last + 1);
      var json = d.deleted ? '' : JSON.stringify(d.data === undefined ? null : d.data);
      var parts = []; for (var i = 0; i < json.length || i === 0; i += CHUNK) parts.push(json.substr(i, CHUNK));
      var old = g[full] ? g[full].rows : [];
      parts.forEach(function (txt, k) {
        var row = [full, k, txt, last, d.deleted ? 1 : ''];
        if (k < old.length) sh.getRange(old[k], 1, 1, 5).setValues([row]); else appendRows.push(row);
      });
      for (var k = parts.length; k < old.length; k++) sh.getRange(old[k], 1, 1, 5).clearContent(); // ท่อนเก่าที่เกิน
    });
    if (appendRows.length) sh.getRange(sh.getLastRow() + 1, 1, appendRows.length, 5).setValues(appendRows);
    props.setProperty('LAST_TS', String(last)); props.setProperty('TS:' + user, String(last));
    return { ok: true, saved: docs.length };
  } finally { lock.releaseLock(); }
}

/* ---------------- สำรอง Sheet อัตโนมัติรายสัปดาห์ ----------------
 * วิธีเปิด: ในตัวแก้ไข Apps Script เลือกฟังก์ชัน setupBackup ที่แถบด้านบน แล้วกด Run (อนุญาตสิทธิ์ Drive ตามที่ขอ)
 * จะสร้างสำเนาของ Google Sheet นี้ลงโฟลเดอร์ "สำรอง …" ใน Drive ทุกวันอาทิตย์ราวตี 2 เก็บย้อนหลัง BACKUP_KEEP ชุด
 * หมายเหตุ: สำเนาเก็บเฉพาะข้อมูลในชีต (รายวิชา ตารางสอน คาบสอน) ส่วนบัญชีผู้ใช้อยู่ใน Script Properties ไม่ได้อยู่ในชีต */
var BACKUP_KEEP = 8;
function setupBackup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'weeklyBackup_') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('weeklyBackup_').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(2).create();
  return weeklyBackup_(); // ลองสำรองให้ทันที 1 ครั้งเพื่อตรวจว่าใช้ได้
}
function weeklyBackup_() {
  var ss = SpreadsheetApp.getActive(), file = DriveApp.getFileById(ss.getId()), fname = 'สำรอง ' + ss.getName();
  var it = DriveApp.getFoldersByName(fname), folder = it.hasNext() ? it.next() : DriveApp.createFolder(fname);
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HHmm');
  file.makeCopy(ss.getName() + ' — สำรอง ' + stamp, folder);
  var list = [], fi = folder.getFiles();
  while (fi.hasNext()) { var f = fi.next(); list.push({ f: f, t: f.getDateCreated().getTime() }); }
  list.sort(function (x, y) { return y.t - x.t; });
  list.slice(BACKUP_KEEP).forEach(function (x) { x.f.setTrashed(true); });
  return { ok: true, kept: Math.min(list.length, BACKUP_KEEP), folder: fname };
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
