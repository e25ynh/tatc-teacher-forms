/* app.js — UI + storage for ระบบเบิกค่าสอนเกินภาระงาน */
(function () {
  'use strict';
  var C = window.Core;
  var $ = function (id) { return document.getElementById(id); };

  /* ---------------- tiny DOM helper (text is always set as text) ---------------- */
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else el.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  function sel(opts, value, onchange, attrs) {
    var s = h('select', attrs || {});
    opts.forEach(function (o) {
      if (o.group) { var g = h('optgroup', { label: o.group }); o.items.forEach(function (x) { g.append(h('option', { value: x[0], text: x[1] })); }); s.append(g); }
      else s.append(h('option', { value: o[0], text: o[1] }));
    });
    s.value = value == null ? '' : value;
    if (s.value !== String(value == null ? '' : value) && value) { s.append(h('option', { value: value, text: value + ' (ไม่อยู่ในรายการ)' })); s.value = value; }
    if (onchange) s.addEventListener('change', function () { onchange(s.value); });
    return s;
  }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function debounce(fn, ms) { var t; var f = function () { clearTimeout(t); t = setTimeout(fn, ms); }; f.flush = function () { clearTimeout(t); fn(); }; f.cancel = function () { clearTimeout(t); }; return f; }

  var uiPref = {};
  try { uiPref = JSON.parse(localStorage.getItem('otpay-ui') || '{}') || {}; } catch (e) { uiPref = {}; }
  function savePref() { try { localStorage.setItem('otpay-ui', JSON.stringify(uiPref)); } catch (e) {} }

  function toast(msg) { var t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 2600); }
  function ask(text, yesLabel, noLabel) {
    return new Promise(function (res) {
      $('modalText').textContent = text; $('modalYes').textContent = yesLabel || 'ตกลง'; $('modalNo').textContent = noLabel || 'ยกเลิก'; $('modal').hidden = false;
      function done(v) { $('modal').hidden = true; $('modalYes').onclick = $('modalNo').onclick = null; res(v); }
      $('modalYes').onclick = function () { done(true); }; $('modalNo').onclick = function () { done(false); };
    });
  }
  function setStatus(kind, text) { $('dot').className = 'dot ' + (kind || ''); $('statusText').textContent = text; }

  /* ---------------- state ---------------- */
  var S = { config: null, teachers: null, subjects: null, groups: null, sheets: {}, schedules: {}, loaded: {}, readOnly: false, mode: '' };
  var MASTER = ['config', 'teachers', 'subjects', 'groups'];
  /* ค่าตั้งต้น: ใส่ให้อัตโนมัติเมื่อแผนก/เครื่องนั้นยังไม่มีข้อมูลตั้งค่าเลย (สัปดาห์/ปฏิทิน ผู้ลงนาม อัตรา & สถานศึกษา ฟอนต์เอกสาร)
     ไม่รวม ครูผู้สอน / รายวิชา / กลุ่มผู้เรียน และไม่ใส่ที่อยู่ — แก้ได้ที่แท็บ ข้อมูลหลัก */
  var DEFAULT_CONFIG = {
    "college": "วิทยาลัยเทคนิคสัตหีบ",
    "province": "จังหวัดชลบุรี",
    "dept": "",
    "address": "",
    "term": "2/2569",
    "rates": {
      "ปวช": 200,
      "ปวส": 270
    },
    "perhead": {
      "ทฤษฎีปวช": {
        "min": 0,
        "rate": 5
      },
      "ทฤษฎีปวส": {
        "min": 0,
        "rate": 7
      },
      "ปฏิบัติปวช": {
        "min": 0,
        "rate": 10
      },
      "ปฏิบัติปวส": {
        "min": 0,
        "rate": 14
      }
    },
    "approvers": [
      {
        "name": "",
        "title": "หัวหน้าแผนกวิชา"
      },
      {
        "name": "นางสาวศิริมา ทานน",
        "title": "หัวหน้างานพัฒนาหลักสูตรและการจัดการเรียนรู้"
      },
      {
        "name": "นางสาวประกายวรรณ ธรรมสังวาลย์",
        "title": "หัวหน้างานบริหารและพัฒนาทรัพยากรบุคคล"
      },
      {
        "name": "นางปริญญารัตน์ แก้วยศ",
        "title": "หัวหน้างานการเงิน"
      },
      {
        "name": "นายบดีรัฏฐ์ ฐิติวิชญ์ภูวเสฏฐ์",
        "title": "รองผู้อำนวยการฝ่ายวิชาการ"
      },
      {
        "name": "นางสาวสำราญจิตร์ ภูมี",
        "title": "รองผู้อำนวยการฝ่ายบริหารทรัพยากร"
      },
      {
        "name": "นางอรทัย โยธินรุ่งเรือง สุดสงวน",
        "title": "ผู้อำนวยการวิทยาลัยเทคนิคสัตหีบ"
      }
    ],
    "weeks": [
      {
        "end": "2026-10-16",
        "no": 1,
        "start": "2026-10-12"
      },
      {
        "end": "2026-10-23",
        "no": 2,
        "start": "2026-10-19"
      },
      {
        "end": "2026-10-30",
        "no": 3,
        "start": "2026-10-26"
      },
      {
        "end": "2026-11-06",
        "no": 4,
        "start": "2026-11-02"
      },
      {
        "end": "2026-11-13",
        "no": 5,
        "start": "2026-11-09"
      },
      {
        "end": "2026-11-20",
        "no": 6,
        "start": "2026-11-16"
      },
      {
        "end": "2026-11-27",
        "no": 7,
        "start": "2026-11-23"
      },
      {
        "end": "2026-12-11",
        "no": 8,
        "start": "2026-12-07"
      },
      {
        "end": "2026-12-18",
        "no": 9,
        "start": "2026-12-14"
      },
      {
        "end": "2026-12-25",
        "no": 10,
        "start": "2026-12-21"
      },
      {
        "end": "2027-01-08",
        "no": 11,
        "start": "2027-01-04"
      },
      {
        "end": "2027-01-15",
        "no": 12,
        "start": "2027-01-11"
      },
      {
        "end": "2027-01-22",
        "no": 13,
        "start": "2027-01-18"
      },
      {
        "end": "2027-01-27",
        "no": 14,
        "start": "2027-01-25"
      },
      {
        "end": "2027-02-05",
        "no": 15,
        "start": "2027-02-01"
      },
      {
        "end": "2027-02-12",
        "no": 16,
        "start": "2027-02-08"
      },
      {
        "end": "2027-02-19",
        "no": 17,
        "start": "2027-02-15"
      },
      {
        "end": "2027-02-26",
        "no": 18,
        "start": "2027-02-22"
      }
    ],
    "font": {
      "family": "TH SarabunPSK",
      "scale": 140,
      "ui": false
    },
    "fonts": []
  };
  function cfg() { return S.config || { weeks: [], rates: { 'ปวช': 0, 'ปวส': 0 }, perhead: {}, approvers: [] }; }
  function teachers() { return S.teachers || []; }
  function weeks() { return (cfg().weeks || []).slice().sort(function (a, b) { return a.no - b.no; }); }
  function idx() { return C.buildIndex({ groups: S.groups || [], subjects: S.subjects || [] }); }
  function teacherById(id) { return teachers().filter(function (t) { return t.id === id; })[0] || null; }
  function sheetId(tid, wno) { return tid + '_w' + wno; }
  function rowsOf(tid, wno) { var d = S.sheets[sheetId(tid, wno)]; return (d && d.rows) || []; }

  /* ---------- สอนแทน: mirror a leave row into the substitute's sheet ---------- */
  var subCache = {}; // sheetId -> {rows, at}: writes not yet echoed back by the snapshot
  function liveRows(tid, wno) { var k = sheetId(tid, wno), c = subCache[k]; return c && Date.now() - c.at < 8000 ? c.rows : rowsOf(tid, wno); }
  function tShort(tid) { var t = teacherById(tid); return t ? 'อ.' + t.first : ''; }
  function putSubRows(tid, wno, fn) {
    if (!tid || tid === cur.tid) return Promise.resolve();
    var rows = fn(clone(liveRows(tid, wno)));
    rows = orderRows(rows);
    subCache[sheetId(tid, wno)] = { rows: rows, at: Date.now() };
    return Store.write('sheets/' + sheetId(tid, wno), { teacherId: tid, week: wno, rows: rows, updatedAt: new Date().toISOString() }).catch(writeErr);
  }
  function subKindOf(r) { return r.subKind === 'assign' ? 'assign' : 'sub'; }
  function autoNote(r) { return subKindOf(r) === 'assign' ? 'มอบหมายให้ ' + tShort(r.sub) + ' ดูแลแทน' : 'มอบให้ ' + tShort(r.sub) + ' สอนแทน'; }
  function isAutoNote(t) { return !t || /^(มอบหมายให้|มอบให้) อ\..+ (สอนแทน|ดูแลแทน)$/.test(t); }
  function subMode(r) { return r.subMode || (r.subIn ? 'in' : 'out'); }
  function syncSub(r, oldSub) {
    var wno = cur.wno, id = 'sub_' + r.id, want = r.note && r.sub && r.sub !== cur.tid ? r.sub : '';
    if (oldSub && oldSub !== want) putSubRows(oldSub, wno, function (rows) { return rows.filter(function (x) { return x.id !== id; }); });
    if (want) {
      var hrs = (Number(r.hin) || 0) + (Number(r.hout) || 0);
      var row = { id: id, date: r.date || '', type: r.type || '', subject: r.subject || '', group: r.group || '', time: r.time || '', note: '', subFrom: tShort(cur.tid), subOf: cur.tid, subKind: subKindOf(r) };
      var md = subMode(r);
      if (md === 'split') { if (Number(r.subHin)) row.hin = Number(r.subHin); if (Number(r.subHout)) row.hout = Number(r.subHout); }
      else if (hrs) row[md === 'in' ? 'hin' : 'hout'] = hrs;
      putSubRows(want, wno, function (rows) { return rows.filter(function (x) { return x.id !== id; }).concat([row]); });
    }
  }


  /* ---------------- storage: claude db, or this browser as fallback ---------------- */
  var Store = {
    db: null, local: null,
    write: function (path, data) {
      if (S.readOnly) return Promise.reject({ code: 'readonly' });
      if (this.db) return this.db.doc(path).set(data);
      if (Remote.on) return Remote.write(path, data);
      this.local[path] = clone(data); this.persist(); dispatch(path, clone(data)); return Promise.resolve();
    },
    remove: function (path) {
      if (this.db) return this.db.doc(path).delete();
      if (Remote.on) return Remote.write(path, null, true);
      delete this.local[path]; this.persist(); dispatch(path, null); return Promise.resolve();
    },
    persist: function () { try { localStorage.setItem('otpay-local', JSON.stringify(this.local)); } catch (e) { toast('บันทึกในเครื่องไม่ได้ (พื้นที่เต็ม?)'); } }
  };
  function dispatch(path, data) {
    var seg = path.split('/');
    if (seg[0] === 'master') onMaster(seg[1], data);
    else if (seg[0] === 'sheets') { if (data) S.sheets[seg[1]] = data; else delete S.sheets[seg[1]]; onSheets(); }
    else if (seg[0] === 'schedules') { if (data) S.schedules[seg[1]] = data; else delete S.schedules[seg[1]]; onSchedules(); }
  }
  function writeErr(e) {
    var code = e && e.code;
    if (code === 'invalid_argument' || code === 'readonly') { S.readOnly = true; showBanner(); setStatus('bad', 'ดูได้อย่างเดียว'); }
    else if (code === 'quota_exceeded') { setStatus('bad', 'พื้นที่ฐานข้อมูลเต็ม'); toast('ฐานข้อมูลเต็ม — ลบข้อมูลเก่าหรือส่งออกไฟล์สำรองก่อน'); }
    else { setStatus('bad', 'บันทึกไม่สำเร็จ'); toast('บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง'); }
  }

  function startLocal(reason) {
    if (S.mode) return;
    S.mode = 'local';
    try { Store.local = JSON.parse(localStorage.getItem('otpay-local') || '{}') || {}; } catch (e) { Store.local = {}; }
    Object.keys(Store.local).forEach(function (p) { dispatch(p, clone(Store.local[p])); });
    MASTER.forEach(function (m) { if (!S.loaded[m]) onMaster(m, null); });
    setStatus('busy', 'เก็บในเครื่องนี้เท่านั้น');
    S.bannerReason = reason; showBanner();
  }

  function startDb(db) {
    S.mode = 'db'; Store.db = db;
    var timer = setTimeout(function () { setStatus('bad', 'ยังเชื่อมฐานข้อมูลไม่ได้ — ข้อมูลอาจไม่เป็นปัจจุบัน'); }, 10000);
    var pending = { config: 1, teachers: 1, subjects: 1, groups: 1, sheets: 1, schedules: 1 };
    function arrived(k, fromCache) { if (!fromCache) delete pending[k]; if (!Object.keys(pending).length) { clearTimeout(timer); setStatus('ok', 'ซิงก์แล้ว'); } }
    function fail(e) { clearTimeout(timer); setStatus('bad', 'การเชื่อมต่อขัดข้อง'); console.warn(e); }
    MASTER.forEach(function (m) {
      db.doc('master/' + m).onSnapshot(function (s) { onMaster(m, s.exists ? s.data() : null, !s.metadata.fromCache); arrived(m, s.metadata.fromCache); }, fail);
    });
    db.collection('sheets').onSnapshot(function (q) {
      var m = {}; q.docs.forEach(function (d) { m[d.id] = d.data(); }); S.sheets = m; onSheets(); arrived('sheets', q.metadata.fromCache);
    }, fail);
    db.collection('schedules').onSnapshot(function (q) {
      var m = {}; q.docs.forEach(function (d) { m[d.id] = d.data(); }); S.schedules = m; onSchedules(); arrived('schedules', q.metadata.fromCache);
    }, fail);
  }

  /* ---------------- remote mode: department login + Google Sheet (Apps Script) ---------------- */
  var CFG = window.OTPAY_CONFIG || {};
  var Remote = {
    on: false, api: /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(CFG.api || '')) || /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(String(CFG.api || '')) ? String(CFG.api) : '',
    token: '', since: 0, timer: null, q: Promise.resolve(), first: true, polling: false,
    store: function () { try { return localStorage.getItem('otpay-token') ? localStorage : sessionStorage; } catch (e) { return sessionStorage; } },
    load: function () { try { Remote.token = localStorage.getItem('otpay-token') || sessionStorage.getItem('otpay-token') || ''; } catch (e) {} },
    save: function (t, remember) { try { localStorage.removeItem('otpay-token'); sessionStorage.removeItem('otpay-token'); (remember ? localStorage : sessionStorage).setItem('otpay-token', t); } catch (e) {} Remote.token = t; },
    clear: function () { Remote.token = ''; try { localStorage.removeItem('otpay-token'); sessionStorage.removeItem('otpay-token'); } catch (e) {} },
    call: function (action, body) {
      var payload = Object.assign({ action: action, token: Remote.token }, body || {});
      return fetch(Remote.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (!j || !j.ok) { var e = new Error((j && (j.message || j.error)) || 'error'); e.code = j && j.error; throw e; } return j; });
    },
    write: function (path, data, del) { // optimistic: show it now, save in order
      dispatch(path, del ? null : clone(data));
      var job = Remote.q.then(function () { return Remote.call('setMany', { docs: [del ? { path: path, deleted: true } : { path: path, data: data }] }); });
      Remote.q = job.catch(function () {});
      return job.then(function () { setStatus('ok', 'บันทึกแล้ว ' + clock()); }, function (e) { if (e && e.code === 'auth') { Remote.expired(); } throw e; });
    },
    expired: function () { Remote.clear(); stopPoll(); setStatus('bad', 'หมดอายุ — ล็อกอินใหม่'); showLogin('เซสชันหมดอายุ กรุณาล็อกอินอีกครั้ง'); }
  };
  function clock() { var d = new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function stopPoll() { if (Remote.timer) { clearInterval(Remote.timer); Remote.timer = null; } }
  function pollOnce() {
    if (!Remote.token || Remote.polling) return Promise.resolve();
    Remote.polling = true;
    return Remote.call('list', { since: Remote.since }).then(function (j) {
      (j.docs || []).forEach(function (d) { dispatch(d.path, d.deleted ? null : d.data); });
      Remote.since = Math.max(Remote.since, j.since || 0);
      if (Remote.first) { Remote.first = false; MASTER.forEach(function (m) { if (!S.loaded[m]) onMaster(m, null); }); }
      setStatus('ok', 'ซิงก์แล้ว ' + clock());
    }, function (e) {
      if (e && e.code === 'auth') Remote.expired(); else setStatus('bad', 'เชื่อมต่อไม่ได้ — จะลองใหม่');
    }).then(function () { Remote.polling = false; });
  }
  function startRemote(j) {
    if (j && j.features) Remote.features = j.features;
    if (j && j.user) { Remote.user = j.user; $('logoutBtn').title = 'ออกจากระบบ · แผนก ' + j.user; }
    $('keyBtn').hidden = false;
    if ($('sPdf')) $('sPdf').hidden = false; // นำเข้า PDF ผ่าน Apps Script → Claude API (ต้องตั้ง ANTHROPIC_API_KEY)
    S.mode = 'remote'; Remote.on = true; Remote.first = true; Remote.since = 0; S.sheets = {}; S.schedules = {};
    $('logoutBtn').hidden = false; setStatus('busy', 'กำลังโหลดข้อมูล…');
    pollOnce(); stopPoll();
    Remote.timer = setInterval(function () { if (!document.hidden) pollOnce(); }, 15000);
  }
  document.addEventListener('visibilitychange', function () { if (Remote.on && !document.hidden) pollOnce(); });
  function showLogin(msg) {
    var d = $('loginDlg'); $('loginErr').textContent = msg || ''; $('loginPass').value = '';
    if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
    setTimeout(function () { ($('loginUser').value ? $('loginPass') : $('loginUser')).focus(); }, 50);
  }
  $('loginDlg').addEventListener('cancel', function (e) { e.preventDefault(); });
  var loginMode = 'login'; // login | register | reset
  function setMode(m) {
    loginMode = m; var reg = m === 'register', rst = m === 'reset';
    $('loginTitle').textContent = reg ? 'สมัครใช้งาน' : rst ? 'ลืมรหัสผ่าน' : 'เข้าสู่ระบบ';
    $('loginHint').innerHTML = reg ? 'ตั้งชื่อผู้ใช้ของแผนก (ภาษาอังกฤษพิมพ์เล็ก ตัวเลข _ - ไม่เกิน 40 ตัว เช่น <b>basic-tech</b>) และรหัสผ่านอย่างน้อย 8 ตัว<br>1 แผนกสมัครได้ 1 บัญชี ใช้ร่วมกันได้หลายคน เห็นเฉพาะข้อมูลของแผนกตัวเอง · เมื่อสมัครเสร็จระบบจะให้ <b>รหัสกู้คืน</b> ไว้ใช้ตอนลืมรหัสผ่าน โปรดจดไว้'
      : rst ? 'กรอกชื่อผู้ใช้ + <b>รหัสกู้คืน</b> ที่ได้ตอนสมัคร แล้วตั้งรหัสผ่านใหม่ (ใช้รหัสกู้คืนได้ครั้งเดียว ระบบจะออกรหัสใหม่ให้)<br>ไม่มีรหัสกู้คืน (บัญชีที่ผู้ดูแลสร้างให้) → ติดต่อผู้ดูแลระบบให้เปลี่ยนรหัสผ่านให้'
      : 'ระบบเบิกค่าสอนเกินภาระงาน<br>ใช้ชื่อผู้ใช้และรหัสผ่านของแผนก';
    $('loginPass2Row').hidden = !(reg || rst); $('loginPass2').value = '';
    $('loginCodeRow').hidden = !rst; $('loginCode').value = '';
    $('loginForgotRow').hidden = m !== 'login';
    $('loginPassLbl').textContent = rst ? 'รหัสผ่านใหม่' : 'รหัสผ่าน';
    $('loginPass').setAttribute('autocomplete', m === 'login' ? 'current-password' : 'new-password');
    $('loginGo').textContent = reg ? 'สมัครและเข้าใช้งาน' : rst ? 'ตั้งรหัสผ่านใหม่และเข้าใช้งาน' : 'เข้าสู่ระบบ';
    $('loginSwitchTxt').textContent = m === 'login' ? 'แผนกยังไม่มีบัญชี?' : reg ? 'มีบัญชีแผนกแล้ว?' : 'จำรหัสผ่านได้แล้ว?';
    $('loginSwitch').textContent = m === 'login' ? 'สมัครใช้งาน' : 'เข้าสู่ระบบ';
    $('loginErr').textContent = '';
  }
  $('loginSwitch').addEventListener('click', function (e) { e.preventDefault(); setMode(loginMode === 'login' ? 'register' : 'login'); });
  $('loginForgot').addEventListener('click', function (e) { e.preventDefault(); setMode('reset'); });
  function showRecovery(code, why) { // แสดงรหัสกู้คืนครั้งเดียว ให้จด/คัดลอก/ดาวน์โหลด
    var box = h('div', { style: 'font:600 22px/1.4 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.06em;text-align:center;padding:14px 8px;margin:10px 0;border:2px dashed var(--line);border-radius:10px;user-select:all', text: code });
    var done = h('button', { class: 'btn pri', text: 'ฉันจดรหัสกู้คืนไว้แล้ว', disabled: true });
    var chk = h('input', { type: 'checkbox' }); chk.addEventListener('change', function () { done.disabled = !chk.checked; });
    done.addEventListener('click', function () { impClose(); });
    impShow([h('p', { class: 'small', text: why }), box,
      h('div', { class: 'row', style: 'justify-content:center;gap:8px' },
        h('button', { class: 'btn', text: 'คัดลอก', onclick: function () { try { navigator.clipboard.writeText(code); toast('คัดลอกแล้ว'); } catch (e) { toast('คัดลอกไม่ได้ — จดด้วยมือ'); } } }),
        h('button', { class: 'btn', text: 'ดาวน์โหลดเป็นไฟล์', onclick: function () { var a = document.createElement('a'), u = URL.createObjectURL(new Blob(['ระบบเบิกค่าสอนเกินภาระงาน\nแผนก: ' + (Remote.user || '') + '\nรหัสกู้คืน: ' + code + '\n(ใช้ตอนลืมรหัสผ่าน ได้ครั้งเดียว เก็บไว้ในที่ปลอดภัย)\n'], { type: 'text/plain' })); a.href = u; a.download = 'รหัสกู้คืน-' + (Remote.user || 'dept') + '.txt'; document.body.append(a); a.click(); setTimeout(function () { URL.revokeObjectURL(u); a.remove(); }, 1500); } })),
      h('p', { class: 'small', style: 'color:#b3261e', text: 'รหัสนี้แสดงครั้งเดียว ปิดหน้านี้แล้วดูซ้ำไม่ได้ (ขอรหัสใหม่ได้ที่ปุ่ม 🔑 มุมขวาบน)' }),
      h('label', { style: 'display:flex;gap:8px;align-items:center;margin:8px 0' }, chk, h('span', { text: 'บันทึก/จดไว้แล้ว' })),
      h('div', { class: 'row', style: 'justify-content:flex-end' }, done)], '🔑 รหัสกู้คืนของแผนก ' + (Remote.user || ''));
  }
  $('keyBtn').addEventListener('click', function () {
    var pw = h('input', { type: 'password', autocomplete: 'current-password', style: 'width:100%' }), err = h('p', { class: 'small', style: 'color:#b3261e;min-height:1.4em' });
    var go = h('button', { class: 'btn pri', text: 'สร้างรหัสกู้คืนใหม่', onclick: function () {
      if (!pw.value) { err.textContent = 'กรอกรหัสผ่านปัจจุบัน'; return; }
      go.disabled = true; err.textContent = 'กำลังสร้าง…';
      Remote.call('newrecovery', { pass: pw.value }).then(function (j) { showRecovery(j.recovery, 'รหัสกู้คืนใหม่แล้ว — รหัสเก่า (ถ้ามี) ใช้ไม่ได้อีก'); }, function (e) {
        var c = e && e.code; err.textContent = c === 'bad_login' ? 'รหัสผ่านไม่ถูกต้อง' : c === 'locked' ? 'ใส่ผิดหลายครั้ง ล็อกชั่วคราว 15 นาที' : c === 'bad_action' ? 'ระบบหลังบ้านยังเป็นโค้ดเก่า — ต้องวาง Code.gs ใหม่และ Deploy เวอร์ชันใหม่' : 'เชื่อมต่อไม่ได้'; go.disabled = false;
      });
    } });
    impShow([h('p', { class: 'small', text: 'ใช้ตอนลืมรหัสผ่าน (ที่หน้าล็อกอิน กด “ลืมรหัสผ่าน?”) รหัสเก่าจะใช้ไม่ได้อีก · ยืนยันด้วยรหัสผ่านปัจจุบันของแผนก' }), h('label', null, 'รหัสผ่านปัจจุบัน', pw), err, h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px' }, impCloseBtn('ยกเลิก'), go)], '🔑 สร้างรหัสกู้คืนใหม่');
  });
  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('loginGo'), u = $('loginUser').value.trim(), pw = $('loginPass').value, m = loginMode;
    if (!u || !pw) { $('loginErr').textContent = 'กรอกชื่อผู้ใช้และรหัสผ่าน'; return; }
    if (m !== 'login') {
      if (!/^[a-z0-9_-]{1,40}$/.test(u.toLowerCase())) { $('loginErr').textContent = 'ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 _ - (ไม่เกิน 40 ตัว)'; return; }
      if (m === 'reset' && !$('loginCode').value.trim()) { $('loginErr').textContent = 'กรอกรหัสกู้คืน'; return; }
      if (pw.length < 8) { $('loginErr').textContent = 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัว'; return; }
      if (pw !== $('loginPass2').value) { $('loginErr').textContent = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน'; return; }
    }
    btn.disabled = true; $('loginErr').textContent = m === 'register' ? 'กำลังสมัคร…' : m === 'reset' ? 'กำลังตั้งรหัสผ่านใหม่…' : 'กำลังตรวจสอบ…';
    Remote.call(m, { user: u, pass: pw, code: m === 'reset' ? $('loginCode').value.trim() : undefined }).then(function (j) {
      Remote.save(j.token, $('loginRemember').checked); try { localStorage.setItem('otpay-user', j.user || u); } catch (e2) {}
      $('loginDlg').close ? $('loginDlg').close() : $('loginDlg').removeAttribute('open');
      setMode('login'); startRemote(j);
      if (j.recovery) showRecovery(j.recovery, m === 'register' ? 'สมัครสำเร็จ — เก็บรหัสนี้ไว้ ใช้ตอนลืมรหัสผ่านของแผนก' : 'ตั้งรหัสผ่านใหม่สำเร็จ — นี่คือรหัสกู้คืนชุดใหม่ (ชุดเก่าใช้ไม่ได้แล้ว)');
    }, function (err) {
      var c = err && err.code;
      $('loginErr').textContent = c === 'bad_login' ? 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' : c === 'locked' ? 'ใส่ผิดหลายครั้ง ระบบล็อกชั่วคราว 15 นาที'
        : c === 'name_taken' ? 'ชื่อผู้ใช้นี้มีแผนกสมัครไว้แล้ว — ใช้ชื่ออื่น หรือกด "เข้าสู่ระบบ" ถ้าเป็นแผนกของคุณ'
        : c === 'bad_name' ? 'ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 _ - (ไม่เกิน 40 ตัว)'
        : c === 'weak_pass' ? 'รหัสผ่านต้องยาว 8–100 ตัว'
        : c === 'bad_code' ? 'ชื่อผู้ใช้หรือรหัสกู้คืนไม่ถูกต้อง'
        : c === 'no_recovery' ? 'บัญชีนี้ยังไม่มีรหัสกู้คืน — ติดต่อผู้ดูแลระบบให้เปลี่ยนรหัสผ่านให้ (ที่ Script Properties ค่า USER:' + u.toLowerCase() + ')'
        : c === 'register_off' ? 'ปิดรับสมัครใช้งานแล้ว — ติดต่อผู้ดูแลระบบ'
        : c === 'rate_limited' ? 'มีการสมัครถี่เกินไป รอสักครู่แล้วลองใหม่'
        : c === 'bad_action' ? 'ระบบหลังบ้าน (Apps Script) ยังเป็นโค้ดเวอร์ชันเก่า — ผู้ดูแลต้องวาง Code.gs ใหม่ แล้วเลือก ทำให้ใช้งานได้ › จัดการ › แก้ไข › เวอร์ชันใหม่'
        : c === 'server' ? 'ระบบหลังบ้านยังตั้งค่าไม่ครบ (' + (err.message || '') + ')' : 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่';
    }).then(function () { btn.disabled = false; });
  });
  $('logoutBtn').addEventListener('click', function () {
    Remote.clear(); stopPoll(); Remote.on = false; try { sessionStorage.removeItem('otpay-token'); } catch (e) {}
    location.reload();
  });
  function bootRemote() {
    try { $('loginUser').value = localStorage.getItem('otpay-user') || ''; } catch (e) {}
    Remote.load();
    if (Remote.token) { Remote.call('ping').then(startRemote, function (e) { if (e && e.code === 'auth') { Remote.clear(); showLogin(); } else { startRemote(); } }); }
    else showLogin();
  }

  if (!(window.claude && window.claude.use)) { if ($('sPdf')) $('sPdf').hidden = true; } // ปุ่ม PDF→JSON ถูกนำออกแล้ว (โค้ดแปลงยังอยู่แต่ไม่มีปุ่มเรียก)
  function boot() {
    if (Remote.api) { bootRemote(); return; }
    if (!window.claude || typeof window.claude.use !== 'function') { startLocal('เปิดนอกระบบ Claude — ข้อมูลจะเก็บไว้ในเบราว์เซอร์เครื่องนี้'); return; }
    var fallback = setTimeout(function () { startLocal('เชื่อมฐานข้อมูลกลางไม่ได้ — ตอนนี้ข้อมูลจะเก็บไว้ในเบราว์เซอร์เครื่องนี้เท่านั้น'); }, 20000);
    window.claude.use('db').then(function (db) {
      clearTimeout(fallback);
      if (S.mode) return;
      if (!db) { startLocal('เชื่อมฐานข้อมูลกลางไม่ได้ (อาจยังไม่ได้ลงชื่อเข้าใช้) — ตอนนี้ข้อมูลจะเก็บไว้ในเบราว์เซอร์เครื่องนี้เท่านั้น'); return; }
      startDb(db);
    }, function () { clearTimeout(fallback); startLocal('เชื่อมฐานข้อมูลกลางไม่ได้'); });
    window.claude.use('user').then(function (u) {
      if (!u || !u.can) return;
      Promise.resolve(u.can('data.write')).then(function (ok) { if (ok === false) { S.readOnly = true; showBanner(); renderAll(); } }, function () {});
    }, function () {});
  }

  function showBanner() {
    var extra = S.bannerReason, b = $('banner'); b.textContent = '';
    if (extra) b.append(h('div', { class: 'note warn', text: extra + ' · ใช้เมนู ข้อมูลหลัก › สำรองข้อมูล เพื่อนำเข้า/ส่งออกไฟล์ได้' }));
    if (S.readOnly) b.append(h('div', { class: 'note bad', text: 'บัญชีนี้มีสิทธิ์ดูอย่างเดียว แก้ไขหรือบันทึกไม่ได้ (ขอสิทธิ์ Contributor/Editor จากเจ้าของหน้า)' }));
    var empty = MASTER.every(function (m) { return S.loaded[m]; }) && !(S.teachers && S.teachers.length);
    if (empty) b.append(h('div', { class: 'note info' }, 'ยังไม่มีข้อมูลหลัก — ไปที่ ', h('b', { text: 'ข้อมูลหลัก' }), ' เพื่อเพิ่มครู รายวิชา กลุ่มผู้เรียน และสัปดาห์ หรือนำเข้าไฟล์สำรอง (.json)'));
  }

  /* ---------------- incoming data ---------------- */
  function onMaster(m, data, fresh) {
    if (m === 'config' && data == null && fresh !== false && !S.readOnly && !onMaster.seeded) { // ยังไม่เคยมีข้อมูลตั้งค่า → ใส่ค่าตั้งต้นให้
      onMaster.seeded = true; data = clone(DEFAULT_CONFIG);
      setTimeout(function () { Store.write('master/config', clone(DEFAULT_CONFIG)).catch(function () {}); }, 0);
    }
    var v = data == null ? null : (m === 'config' ? data : (data.items || []));
    S[m] = v; S.loaded[m] = true;
    if (draft && !draft.dirty[m]) draft[m] = clone(v);
    if (m === 'config') applyFonts();
    if (m === 'config' && S.config) $('subtitle').textContent = (S.config.college || '') + ' · แผนก' + (S.config.dept || '') + (S.config.term ? ' · ภาคเรียน ' + S.config.term : '');
    scheduleRender('m:' + m); scheduleRender('rows'); scheduleRender('slots');
  }
  function same(a, b) { return JSON.stringify(a || []) === JSON.stringify(b || []); }
  function onSheets() {
    var pj = JSON.stringify(S.sheets._pages || null); if (pj !== onSheets.pj) { onSheets.pj = pj; if (typeof formStyleEl !== 'undefined' && formStyleEl) applyFonts(); }
    if (cur && !cur.dirty) { var inc = rowsOf(cur.tid, cur.wno); if (!same(inc, cur.rows)) { cur.rows = clone(inc); scheduleRender('rows'); } }
    scheduleRender('sheets');
  }
  function onSchedules() {
    if (slotCur && !slotCur.dirty) { var inc = ((S.schedules[slotCur.tid] || {}).slots) || []; if (!same(inc, slotCur.slots)) { slotCur.slots = clone(inc); scheduleRender('slots'); } }
  }

  var pendingKinds = {}, renderQueued = false;
  function scheduleRender(kind) { pendingKinds[kind || 'full'] = true; if (renderQueued) return; renderQueued = true; requestAnimationFrame(function () { renderQueued = false; var k = pendingKinds; pendingKinds = {}; renderAll(k); }); }
  var SUBDOC = { teachers: 'teachers', subjects: 'subjects', groups: 'groups', weeks: 'config', approvers: 'config', rates: 'config', fonts: 'config' };
  function renderAll(k) {
    k = k || { full: true };
    showBanner();
    if (tab === 'entry') renderEntry(k);
    else if (tab === 'print') { if (k.full || k.sheets || Object.keys(k).some(function (x) { return x.slice(0, 2) === 'm:'; })) renderPrint(); }
    else if (k.full || (SUBDOC[mtab] && k['m:' + SUBDOC[mtab]] && !(draft && draft.dirty[SUBDOC[mtab]]))) renderMaster();
  }

  /* ---------------- tabs ---------------- */
  var tab = 'entry';
  document.querySelectorAll('nav.tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      if (cur && cur.dirty) saveSheet.flush();
      tab = b.dataset.tab;
      document.querySelectorAll('nav.tabs button').forEach(function (x) { x.setAttribute('aria-selected', x === b ? 'true' : 'false'); });
      ['entry', 'print', 'master'].forEach(function (t) { $('tab-' + t).hidden = t !== tab; });
      if (tab === 'master' && !draft) startDraft();
      if (tab === 'print') followEntry();
      renderAll({ full: true });
    });
  });

  /* =========================================================
     ① ENTRY
     ========================================================= */
  var cur = null;      // {tid, wno, rows, dirty}
  var slotCur = null;  // {tid, slots, dirty}

  function weekLabel(w) {
    var a = C.parts(w.start), b = C.parts(w.end);
    var rng = a && b && a.m === b.m ? a.d + '–' + b.d + ' ' + C.MON_S[a.m - 1] + ' ' + String(a.y + 543).slice(2) : C.thShort(w.start) + ' – ' + C.thShort(w.end);
    return 'สัปดาห์ที่ ' + w.no + ' · ' + rng;
  }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function defaultWeek() {
    var W = weeks(), t = todayIso(), best = W[0];
    W.forEach(function (w) { if (w.start <= t) best = w; });
    return best ? best.no : null;
  }
  function ensureSelection() {
    var T = teachers(), W = weeks();
    if (T.length && !T.some(function (t) { return t.id === uiPref.teacher; })) uiPref.teacher = T[0].id;
    if (W.length && !W.some(function (w) { return w.no === uiPref.week; })) uiPref.week = defaultWeek();
    if (!T.length || !W.length) return;
    if (uiPref.teacher && uiPref.week != null && (!cur || cur.tid !== uiPref.teacher || cur.wno !== uiPref.week)) {
      if (cur && cur.dirty) saveSheet.flush();
      cur = { tid: uiPref.teacher, wno: uiPref.week, rows: clone(rowsOf(uiPref.teacher, uiPref.week)), dirty: false };
    }
    if (uiPref.teacher && (!slotCur || slotCur.tid !== uiPref.teacher)) {
      if (slotCur && slotCur.dirty) saveSlots.flush();
      slotCur = { tid: uiPref.teacher, slots: clone(((S.schedules[uiPref.teacher] || {}).slots) || []), dirty: false };
    }
  }

  var saveSheet = debounce(function () {
    if (!cur || !cur.dirty) return;
    var c = cur, rows = clone(c.rows); c.dirty = false;
    setStatus('busy', 'กำลังบันทึก…');
    var p = sheetId(c.tid, c.wno);
    if (S.mode === 'db') S.sheets[p] = { teacherId: c.tid, week: c.wno, rows: rows };
    Store.write('sheets/' + p, { teacherId: c.tid, week: c.wno, rows: rows, updatedAt: new Date().toISOString() })
      .then(function () { setStatus(S.mode === 'db' || S.mode === 'remote' ? 'ok' : 'busy', S.mode === 'db' ? 'บันทึกแล้ว' : S.mode === 'remote' ? 'บันทึกแล้ว ' + clock() : 'บันทึกในเครื่องแล้ว'); }, writeErr);
  }, 700);
  var saveSlots = debounce(function () {
    if (!slotCur || !slotCur.dirty) return;
    var c = slotCur; c.dirty = false;
    Store.write('schedules/' + c.tid, { teacherId: c.tid, slots: clone(c.slots), updatedAt: new Date().toISOString() })
      .then(function () { $('sState').textContent = 'บันทึกตารางสอนประจำแล้ว'; }, writeErr);
  }, 700);
  window.addEventListener('pagehide', function () { saveSheet.flush(); saveSlots.flush(); });

  function subjectOptions(t) {
    var mine = (t && t.subjects) || [], I = idx(), all = (S.subjects || []).slice().sort(function (a, b) { return a.code < b.code ? -1 : 1; });
    var lab = function (code) { var s = I.subject(code); return code + (s ? ' · ' + s.name : ''); };
    var o = [['', '— วิชา —']];
    if (mine.length) o.push({ group: 'วิชาที่สอน', items: mine.map(function (c) { return [c, lab(c)]; }) });
    o.push({ group: 'รายวิชาทั้งหมด', items: all.map(function (s) { return [s.code, s.code + ' · ' + s.name]; }) });
    return o;
  }
  function groupDatalist() {
    var dl = $('dlGroups');
    if (!dl) { dl = h('datalist', { id: 'dlGroups' }); document.body.append(dl); }
    var key = (S.groups || []).length + ':' + ((S.groups || [])[0] || {}).name;
    if (dl.dataset.key !== key) { dl.textContent = ''; (S.groups || []).forEach(function (g) { dl.append(h('option', { value: g.name, label: g.level + (g.count ? ' · ' + g.count + ' คน' : '') })); }); dl.dataset.key = key; }
  }

  function fillSelect(el, opts, value) {
    var sig = JSON.stringify(opts);
    if (el.dataset.sig !== sig) { el.textContent = ''; opts.forEach(function (o) { el.append(h('option', { value: o[0], text: o[1] })); }); el.dataset.sig = sig; }
    el.value = value == null ? '' : value;
  }
  function renderEntry(k) {
    k = k || { full: true };
    var before = cur && cur.tid + ':' + cur.wno, beforeS = slotCur && slotCur.tid;
    ensureSelection();
    var moved = (cur && cur.tid + ':' + cur.wno) !== before, movedS = (slotCur && slotCur.tid) !== beforeS;
    fillSelect($('eTeacher'), teachers().map(function (t) { return [t.id, C.fullName(t)]; }), uiPref.teacher);
    fillSelect($('eWeek'), weeks().map(function (w) {
      var n = (cur && w.no === cur.wno && cur.tid === uiPref.teacher) ? cur.rows.length : rowsOf(uiPref.teacher, w.no).length;
      return [String(w.no), weekLabel(w) + (n ? '  (' + n + ' คาบ)' : '')];
    }), uiPref.week);
    var off = !cur || S.readOnly;
    ['eAdd', 'eFromSchedule', 'eFillMonth', 'eCopyPrev', 'sAdd'].forEach(function (id) { $(id).disabled = off; });
    groupDatalist();
    if (k.full || k.rows || moved) renderRows();
    if (k.full || k.slots || movedS) renderSlots();
    renderChips();
  }

  function rowGrid(cells, extraClass) { return h('div', { class: 'rr ' + (extraClass || '') }, cells); }
  function cell(label, input, cls) { return h('div', { class: cls || '' }, h('div', { class: 'lbl', text: label }), input); }
  /* ชม.ใน + ชม.นอก = ชม.ของคาบ (ล็อก): แก้ช่องหนึ่ง อีกช่องคำนวณให้อัตโนมัติ */
  function timeHours(s) { // "09.00-12.00" → 3 (ปัดเป็น 0.5 ชม.) ไม่ใช่รูปแบบเวลา → 0
    var m = /(\d{1,2})[.:](\d{2})\s*[-\u2013]\s*(\d{1,2})[.:](\d{2})/.exec(String(s || '')); if (!m) return 0;
    var d = (Number(m[3]) * 60 + Number(m[4])) - (Number(m[1]) * 60 + Number(m[2])); return d > 0 ? Math.round(d / 30) / 2 : 0;
  }
  function lockHrs(r, field, v) { // คืน null ถ้าไม่รู้ชม.ของคาบ (ไม่ล็อก) · ไม่ก็ตั้ง hin/hout ให้รวมเท่าชม.ของคาบ
    var T = Number(r.hrs) > 0 ? Number(r.hrs) : timeHours(r.time), cs = (Number(r.hin) || 0) + (Number(r.hout) || 0);
    if (!(Number(r.hrs) > 0) && cs > T) T = cs; // ข้อมูลเดิมที่ชม.รวมเกินช่วงเวลา: ใช้ยอดรวมเดิมเป็นเพดาน
    if (!(T > 0)) return null;
    var val = v === '' ? 0 : Math.min(Math.max(Number(v) || 0, 0), T), other = Math.round((T - val) * 100) / 100;
    r.hrs = T;
    if (field === 'hin') { r.hin = v === '' ? '' : val; r.hout = other || ''; } else { r.hout = v === '' ? '' : val; r.hin = other || ''; }
    return { T: T, clamped: v !== '' && Number(v) > T };
  }
  function numInput(v, on) { return h('input', { type: 'number', inputmode: 'decimal', min: '0', step: '0.5', value: v == null ? '' : v, oninput: function (e) { on(e.target.value === '' ? '' : Number(e.target.value)); } }); }

  function renderRows() {
    var box = $('eRows'); box.textContent = '';
    if (!cur) { box.append(h('p', { class: 'muted', text: teachers().length ? 'ยังไม่มีสัปดาห์ในปฏิทิน — เพิ่มได้ที่ ข้อมูลหลัก › สัปดาห์' : 'ยังไม่มีรายชื่อครู — เพิ่มได้ที่ ข้อมูลหลัก' })); return; }
    var w = weeks().filter(function (x) { return x.no === cur.wno; })[0];
    var t = teacherById(cur.tid);
    $('eTitle').textContent = 'คาบสอน · ' + (w ? weekLabel(w) : '');
    if (!cur.rows.length) { box.append(h('p', { class: 'muted', text: 'ยังไม่มีคาบในสัปดาห์นี้ — กด “ดึงจากตารางสอนประจำ” หรือ “+ เพิ่มคาบ”' })); return; }
    box.append(h('div', { class: 'rh' }, ['วันที่', 'ท/ป', 'รหัสวิชา', 'กลุ่มผู้เรียน', 'เวลา', 'ชม.ใน', 'ชม.นอก', 'หมายเหตุ', 'เบิก', ''].map(function (x) { return h('div', { text: x }); })));
    var days = w ? C.daysOf(w) : [];
    var I = idx(), conf = cfg();
    cur.rows.forEach(function (r, i) {
      var calcEl = h('div', { class: 'calc' }), warnEl = h('div', { class: 'warnline' });
      var subSel = sel([['', '— ไม่มี —']].concat(teachers().filter(function (x) { return x.id !== cur.tid; }).map(function (x) { return [x.id, 'อ.' + x.first]; })), r.sub || '', function (v) {
        var old = r.sub || ''; r.sub = v;
        if (v && isAutoNote(r.noteText)) { r.noteText = autoNote(r); noteIn.value = r.noteText; }
        cur.dirty = true; saveSheet(); syncSub(r, old); refresh();
        if (v) toast('เพิ่มคาบนี้ในใบเบิกของ ' + tShort(v) + ' แล้ว');
      });
      var kindSel = sel([['sub', 'สอนแทน'], ['assign', 'มอบหมายงาน (ดูแลแทน)']], subKindOf(r), function (v) {
        r.subKind = v;
        if (r.sub && isAutoNote(r.noteText)) { r.noteText = autoNote(r); noteIn.value = r.noteText; }
        cur.dirty = true; saveSheet(); if (r.sub) syncSub(r, r.sub); refresh();
      });
      var modeSel = sel([['out', 'นับเป็น ชม.นอก ทั้งหมด'], ['in', 'นับเป็น ชม.ใน ทั้งหมด'], ['split', 'แบ่ง ชม.ใน / ชม.นอก']], subMode(r), function (v) {
        r.subMode = v; delete r.subIn;
        if (v === 'split' && r.subHin == null && r.subHout == null) { r.subHin = 0; r.subHout = (Number(r.hin) || 0) + (Number(r.hout) || 0); splitIn.value = r.subHin; splitOut.value = r.subHout; }
        cur.dirty = true; saveSheet(); syncSub(r, r.sub || ''); refresh();
        toast('ปรับชั่วโมงในใบเบิกของ ' + tShort(r.sub) + ' แล้ว');
      });
      var syncSplit = debounce(function () { syncSub(r, r.sub || ''); }, 600);
      function splitNum(k) { return h('input', { type: 'number', min: '0', step: '0.5', value: r[k] == null ? '' : r[k], style: 'width:58px', oninput: function (e) { r[k] = e.target.value === '' ? null : Number(e.target.value); cur.dirty = true; saveSheet(); syncSplit(); } }); }
      var splitIn = splitNum('subHin'), splitOut = splitNum('subHout');
      var splitEl = h('span', { class: 'split' }, 'ใน', splitIn, 'นอก', splitOut, 'ชม.');
      var noteIn = h('input', { value: r.noteText || '', placeholder: 'เช่น มอบหมายให้ อ.นพพล ดูแลแทน / วันรัฐธรรมนูญ', oninput: function (e) { r.noteText = e.target.value; cur.dirty = true; saveSheet(); } });
      var noteEl = h('div', { class: 'noteline' },
        kindSel, subSel, modeSel, splitEl,
        h('span', { text: 'รายละเอียด' }),
        noteIn,
        h('button', { class: 'btn sm', text: 'ใช้กับทุกคาบในวันนี้', title: 'ใส่หมายเหตุและรายละเอียดนี้ให้ทุกแถวที่วันเดียวกัน', onclick: function () {
          var n = 0; cur.rows.forEach(function (x) { if (x !== r && x.date && x.date === r.date) { var old = x.sub || ''; x.note = r.note; x.noteText = r.noteText || ''; x.sub = r.sub || ''; x.subMode = subMode(r); delete x.subIn; if (x.subMode === 'split' && x.subHin == null && x.subHout == null) { x.subHin = 0; x.subHout = (Number(x.hin) || 0) + (Number(x.hout) || 0); } syncSub(x, old); n++; } });
          cur.dirty = true; saveSheet(); renderRows(); renderChips(); toast(n ? 'ใส่ให้อีก ' + n + ' คาบในวันเดียวกันแล้ว' : 'ไม่มีคาบอื่นในวันนี้');
        } }));
      var rowEl;
      function refresh() {
        var c = C.calcRow(r, conf, I);
        calcEl.textContent = '';
        calcEl.append(h('b', { text: c.money ? C.fmt(c.money) + ' ฿' : (r.note ? 'งดสอน' : '–') }), r.note ? (r.sub ? (subKindOf(r) === 'assign' ? 'มอบหมายให้: ' : 'สอนแทน: ') + tShort(r.sub) : '') : (r.subFrom ? (r.subKind === 'assign' ? 'ดูแลแทน ' : 'สอนแทน ') + r.subFrom : (c.level ? c.level + (c.hout ? ' · ' + c.mode : '') : '')));
        if (!r.note && (c.hout || c.hin)) calcEl.append(h('div', { class: 'tags' },
          c.hout ? h('span', { class: 'tg out', title: 'ชั่วโมงนอกเวลา — เบิกเงินได้', text: 'เบิกคาบนอก ' + C.fmt(c.hout) + ' ชม.' }) : '',
          c.hin ? h('span', { class: 'tg in', title: 'ชั่วโมงในเวลา (ชม.บังคับ) — ไม่ได้เบิก', text: 'ชม.ใน ' + C.fmt(c.hin) + ' (ไม่เบิก)' }) : ''));
        noteEl.hidden = !r.note; rowEl.classList.toggle('off', !!r.note); if (modeSel) { modeSel.hidden = !r.sub; splitEl.hidden = !r.sub || subMode(r) !== 'split'; }
        warnEl.textContent = c.warn.join(' · '); warnEl.hidden = !c.warn.length;
        rowEl.classList.toggle('bad', !!c.warn.length);
      }
      function upd(k) { return function (v) { r[k] = v; cur.dirty = true; refresh(); renderChips(); saveSheet(); }; }
      var inEl, outEl;
      function lockUpd(k) { // แก้ ใน → นอก = ชม.ของคาบ − ใน (และกลับกัน)
        return function (v) {
          var res = r.subFrom ? null : lockHrs(r, k, v);
          if (!res) { upd(k)(v); return; }
          var otherEl = k === 'hin' ? outEl : inEl, o = k === 'hin' ? 'hout' : 'hin';
          otherEl.value = r[o] === '' ? '' : r[o];
          if (res.clamped) { (k === 'hin' ? inEl : outEl).value = r[k]; toast('คาบนี้มี ' + C.fmt(res.T) + ' ชม. — ใส่เกินไม่ได้'); }
          cur.dirty = true; refresh(); renderChips(); saveSheet();
        };
      }
      var dayOpts = [['', '—']].concat(days.map(function (d) { return [d, C.DOW_S[C.dow(d)] + ' ' + C.thShort(d)]; }));
      var gIn = h('input', { list: 'dlGroups', value: r.group || '', placeholder: 'เช่น ชก.1/4', oninput: function (e) { upd('group')(e.target.value); } });
      gIn.addEventListener('change', function () { var g = I.group(gIn.value); if (g && g.name !== gIn.value) { gIn.value = g.name; upd('group')(g.name); } });
      rowEl = rowGrid([
        cell('วันที่', sel(dayOpts, r.date || '', upd('date'))),
        cell('ประเภท', sel([['', '—'], ['ท', 'ท'], ['ป', 'ป']], r.type || '', upd('type'))),
        cell('รหัสวิชา', sel(subjectOptions(t), r.subject || '', upd('subject')), 'wide'),
        cell('กลุ่มผู้เรียน', gIn, 'wide'),
        cell('เวลาที่สอน', h('input', { value: r.time || '', placeholder: '16.00-18.00', oninput: function (e) { var th = timeHours(e.target.value); if (th > 0 && !r.subFrom) r.hrs = th; upd('time')(e.target.value); } })),
        cell('ชม.ใน', inEl = numInput(r.hin, lockUpd('hin'))),
        cell('ชม.นอก', outEl = numInput(r.hout, lockUpd('hout'))),
        cell('หมายเหตุ', sel(C.NOTES.map(function (n) { return [n, n || '—']; }), r.note || '', function (v) { var old = r.sub || ''; if (!v) r.sub = ''; upd('note')(v); if (old && !v) syncSub(r, old); })),
        calcEl,
        h('button', { class: 'btn ghost sm del', title: 'ลบแถว', 'aria-label': 'ลบแถว', text: '✕', onclick: function () { if (r.sub) { var o = r.sub; r.note = ''; syncSub(r, o); } cur.rows.splice(i, 1); cur.dirty = true; saveSheet(); renderRows(); renderChips(); } }),
        noteEl,
        warnEl
      ]);
      box.append(rowEl); refresh();
      if (S.readOnly) rowEl.querySelectorAll('input,select,button').forEach(function (x) { x.disabled = true; });
    });
  }

  function weekReq(tid, wno, rows) { // ชม.บังคับ + ระดับที่ติ๊กไว้ ของสัปดาห์นั้น (เหมือนที่ใช้ในแผง ช่องติ๊กระดับชั้น)
    var conf = cfg(), I = idx(), W = weeks().filter(function (x) { return x.no === wno; })[0]; if (!W) return null;
    var d = S.sheets[sheetId(tid, wno) + 'h'], rq = S.sheets[tid + '_req'], wh = {}; if (d && d.hdr) wh[wno] = d.hdr;
    var ctx = { cfg: conf, teacher: teacherById(tid), idx: I, weeks: [W], sheets: {}, whdr: wh, req: rq && rq.req };
    var Wv = { week: W, rows: rows, t: C.sumRows(rows, conf, I) };
    return { RQ: C.effReq(ctx, Wv), WK: C.effWk(ctx, Wv), t: Wv.t };
  }
  function inOutChip(t, rq) { // ใน/นอก ของสัปดาห์ แยกระดับ  เช่น  ปวช. ใน 12/12 · นอก 10
    var parts = [];
    [['ปวช', 'pvc'], ['ปวส', 'pvs']].forEach(function (p) {
      var L = t.lv[p[0]], need = rq && rq.RQ[p[1]], on = rq && rq.WK[p[1]] && String(need).trim() !== '';
      if (!(L.hin + L.hout > 0) && !on) return;
      var short = on && L.hin < Number(need) - 1e-9;
      parts.push(h('span', { style: short ? 'color:#b3261e' : '' }, p[0] + '. ใน ', h('b', { text: C.fmt(L.hin) + (on ? '/' + C.fmt(Number(need)) : '') }), (short ? ' ⚠' : '') + ' · นอก ', h('b', { text: C.fmt(L.hout) })));
    });
    if (!parts.length) return null;
    var out = [h('span', { class: 'chip', title: 'ชั่วโมงใน (ชม.บังคับ ไม่ได้เบิก) / นอก (เบิกได้) ของสัปดาห์นี้ · ตัวเลขหลังเครื่องหมาย / คือ ชม.บังคับ ⚠ = ชม.ในยังไม่ถึงบังคับ' })];
    parts.forEach(function (x, i) { if (i) out[0].append(' | '); out[0].append(x); });
    return out[0];
  }
  function renderChips() {
    var box = $('eChips'); box.textContent = '';
    renderEntryHdrSoon();
    if (!cur) return;
    var conf = cfg(), I = idx(), t = C.sumRows(cur.rows, conf, I);
    var rd = C.monthRounds(weeks()).filter(function (r) { return cur.wno >= r.from && cur.wno <= r.to; })[0];
    var monthMoney = 0;
    if (rd) C.weeksIn(weeks(), rd.from, rd.to).forEach(function (w) { monthMoney += C.sumRows(w.no === cur.wno ? cur.rows : rowsOf(cur.tid, w.no), conf, I).money; });
    box.append(
      h('span', { class: 'chip', title: 'ชั่วโมงนอกเวลาที่เบิกเงินได้' }, 'เบิกคาบนอก ปวช. ', h('b', { text: C.fmt(t.lv['ปวช'].paid) }), ' ชม. · ปวส. ', h('b', { text: C.fmt(t.lv['ปวส'].paid) }), ' ชม.'),
      inOutChip(t, weekReq(cur.tid, cur.wno, cur.rows)) || '',
      cur.rows.length ? h('button', { class: 'btn sm', text: '⚖ ให้ระบบจัดใน/นอก', title: 'ทางเลือก: ให้ระบบเลือกชม.ใน/นอกให้อัตโนมัติ (ดูตัวอย่างก่อนบันทึก) — หรือจะกรอกเองก็ได้', disabled: S.readOnly, onclick: function () { $('eAuto').click(); } }) : '',
      h('span', { class: 'chip' }, 'สัปดาห์นี้ ', h('b', { text: C.fmt(t.money) }), ' ฿'),
      rd ? h('span', { class: 'chip' }, rd.month + ' รวม ', h('b', { text: C.fmt(monthMoney) }), ' ฿') : ''
    );
  }

  function renderSlots() {
    var box = $('sRows'); box.textContent = '';
    if (!slotCur) return;
    var t = teacherById(slotCur.tid);
    if (!slotCur.slots.length) { box.append(h('p', { class: 'muted small', text: 'ยังไม่ได้ตั้งตารางสอนประจำ — เพิ่มคาบที่สอนซ้ำทุกสัปดาห์ แล้วใช้ปุ่ม “ดึงจากตารางสอนประจำ” ได้ทันที' })); return; }
    box.append(h('div', { class: 'rh' }, ['วัน', 'ท/ป', 'รหัสวิชา', 'กลุ่มผู้เรียน', 'เวลา', 'ชม.ใน', 'ชม.นอก', ''].map(function (x) { return h('div', { text: x }); })));
    slotCur.slots.forEach(function (s, i) {
      function upd(k) { return function (v) { s[k] = v; slotCur.dirty = true; $('sState').textContent = ''; saveSlots(); }; }
      var el = rowGrid([
        cell('วัน', sel([1, 2, 3, 4, 5, 6, 0].map(function (d) { return [String(d), C.DOW_L[d]]; }), String(s.dow == null ? 1 : s.dow), function (v) { upd('dow')(Number(v)); })),
        cell('ประเภท', sel([['', '—'], ['ท', 'ท'], ['ป', 'ป']], s.type || '', upd('type'))),
        cell('รหัสวิชา', sel(subjectOptions(t), s.subject || '', upd('subject')), 'wide'),
        cell('กลุ่มผู้เรียน', h('input', { list: 'dlGroups', value: s.group || '', oninput: function (e) { upd('group')(e.target.value); } }), 'wide'),
        cell('เวลาที่สอน', h('input', { value: s.time || '', placeholder: '16.00-18.00', oninput: function (e) { upd('time')(e.target.value); } })),
        cell('ชม.ใน', numInput(s.hin, upd('hin'))),
        cell('ชม.นอก', numInput(s.hout, upd('hout'))),
        h('button', { class: 'btn ghost sm del', title: 'ลบ', 'aria-label': 'ลบคาบประจำ', text: '✕', onclick: function () { slotCur.slots.splice(i, 1); slotCur.dirty = true; saveSlots(); renderSlots(); } })
      ]);
      if (S.readOnly) el.querySelectorAll('input,select,button').forEach(function (x) { x.disabled = true; });
      box.append(el);
    });
  }

  $('eTeacher').addEventListener('change', function (e) { uiPref.teacher = e.target.value; savePref(); renderEntry(); });
  $('eWeek').addEventListener('change', function (e) { uiPref.week = Number(e.target.value); savePref(); renderEntry(); });
  function stepWeek(d) { var W = weeks(), i = W.findIndex(function (w) { return w.no === uiPref.week; }); var n = W[i + d]; if (n) { uiPref.week = n.no; savePref(); renderEntry(); } }
  $('ePrev').addEventListener('click', function () { stepWeek(-1); });
  $('eNext').addEventListener('click', function () { stepWeek(1); });
  $('eAdd').addEventListener('click', function () {
    if (!cur) return;
    var last = cur.rows[cur.rows.length - 1];
    cur.rows.push({ id: uid(), date: last ? last.date : '', type: last ? last.type : '', subject: '', group: '', time: '', hin: '', hout: '', note: '' });
    cur.dirty = true; saveSheet(); renderRows(); renderChips();
  });

  /* ---------- จัดชม.ใน/นอก อัตโนมัติ (ดู C.autoInOut ใน core.js) ---------- */
  function weekPlan(tid, wno, rows) {
    var conf = cfg(), I = idx(), W = weeks().filter(function (x) { return x.no === wno; })[0]; if (!W || !rows.length) return null;
    var d = S.sheets[sheetId(tid, wno) + 'h'], rq = S.sheets[tid + '_req'], wh = {}; if (d && d.hdr) wh[wno] = d.hdr;
    var ctx = { cfg: conf, teacher: teacherById(tid), idx: I, weeks: [W], sheets: {}, whdr: wh, req: rq && rq.req };
    var Wv = { week: W, rows: rows, t: C.sumRows(rows, conf, I) };
    var res = C.autoInOut(rows, conf, I, C.effReq(ctx, Wv), C.effWk(ctx, Wv));
    return { tid: tid, week: W, rows: rows, res: res, before: Wv.t, after: C.sumRows(res.rows, conf, I) };
  }
  function applyAuto(plans) {
    var n = 0;
    plans.forEach(function (p) {
      if (!p.res.changes.length) return;
      n++;
      if (cur && cur.tid === p.tid && cur.wno === p.week.no) { cur.rows = clone(p.res.rows); cur.dirty = true; return; }
      var id = sheetId(p.tid, p.week.no), d = { teacherId: p.tid, week: p.week.no, rows: clone(p.res.rows), updatedAt: new Date().toISOString() };
      S.sheets[id] = d; Store.write('sheets/' + id, d).catch(writeErr);
    });
    if (cur && cur.dirty) { saveSheet(); renderRows(); renderChips(); }
    renderEntryHdrSoon(); toast(n ? 'จัดชม.ใน/นอกแล้ว ' + n + ' สัปดาห์' : 'ไม่มีอะไรต้องเปลี่ยน');
  }
  $('eAuto').addEventListener('click', function () {
    if (!cur || !cur.tid) return;
    if (S.readOnly) { toast('ตอนนี้ดูได้อย่างเดียว'); return; }
    var tid = cur.tid, mine = weekPlan(tid, cur.wno, cur.rows), all = [];
    weeks().forEach(function (w) { var p = w.no === cur.wno ? mine : weekPlan(tid, w.no, rowsOf(tid, w.no)); if (p) all.push(p); });
    var money = function (arr, k) { return arr.reduce(function (a, p) { return a + p[k].money; }, 0); };
    var changedAll = all.filter(function (p) { return p.res.changes.length; });
    var nodes = [h('p', { class: 'small', text: 'ระบบเลือกคาบที่ได้เงินต่อชั่วโมงน้อยที่สุดเป็น ชม.ใน (ชม.บังคับ) ก่อน เพื่อให้คาบที่ได้เงินมากเป็น ชม.นอก (เบิกได้) · แยกตามระดับ ปวช./ปวส. · แบ่งชั่วโมงในคาบเดียวได้ · คาบที่ลา/ไปราชการไม่นับเป็น ชม.บังคับ · แถวสอนแทน/ดูแลแทนใช้ตามที่ตั้งไว้ในหมายเหตุ ไม่แตะ' })];
    if (!mine) nodes.push(h('p', { class: 'note warn', text: 'สัปดาห์นี้ยังไม่มีคาบ' }));
    else {
      var L = mine.res.levels;
      ['ปวช', 'ปวส'].forEach(function (lv) {
        var i = L[lv]; if (!i || i.skip === 'ไม่มีคาบ') return;
        var txt = i.skip ? lv + ': ข้าม (' + i.skip + ')'
          : lv + ': บังคับ ' + C.fmt(i.quota) + ' ชม. → ใน ' + C.fmt(i.inH + i.fixedIn) + ' · นอก (เบิก) ' + C.fmt(i.outH) + (i.fixedIn ? ' (รวมสอนแทน ใน ' + C.fmt(i.fixedIn) + ' ชม.)' : '') + (i.short > 0 ? ' · ⚠ สอนจริงไม่ถึงโควตา ขาดอีก ' + C.fmt(i.short) + ' ชม. จึงเป็น ใน ทั้งหมด ไม่ได้เบิก' : '');
        nodes.push(h('div', { class: 'small', style: 'margin:2px 0', text: txt }));
      });
      var u = mine.res.untouched; if (u.leave || u.sub || u.nolevel) nodes.push(h('div', { class: 'muted small', text: 'ไม่แตะ: ' + [u.leave ? 'แถวลา/ไปราชการ ' + u.leave : '', u.sub ? 'แถวสอนแทน/ดูแลแทน ' + u.sub : '', u.nolevel ? 'แถวที่ไม่พบกลุ่มผู้เรียน (หาระดับไม่ได้) ' + u.nolevel : ''].filter(Boolean).join(' · ') }));
      var lack = ['ปวช', 'ปวส'].filter(function (lv) { var i = L[lv]; return i && !i.skip && mine.before.lv[lv].hin < i.quota - 1e-9; });
      nodes.push(h('p', { style: 'margin:8px 0' }, 'สัปดาห์นี้ (ก่อนจัด = ตามที่กรอกไว้) ', h('b', { text: C.fmt(mine.before.money) + ' ฿' }), ' → ', h('b', { text: C.fmt(mine.after.money) + ' ฿' }), mine.res.changes.length ? '  (เปลี่ยน ' + mine.res.changes.length + ' แถว)' : '  (จัดไว้ดีที่สุดอยู่แล้ว)'));
      if (lack.length) nodes.push(h('p', { class: 'note warn', text: 'ก่อนจัด ชม.ใน ' + lack.join('/') + ' ยังไม่ถึงชม.บังคับ จึงดูเหมือนเบิกได้มากกว่า — ยอดหลังจัดคือยอดที่เบิกได้จริงตามโควตา' }));
      if (mine.res.changes.length) {
        var tb = h('table', { class: 'sumtable' }); tb.append(h('tr', null, ['วันที่', 'วิชา', 'กลุ่ม', 'ก่อน ใน/นอก', 'หลัง ใน/นอก'].map(function (x) { return h('th', { text: x }); })));
        var byId = {}; mine.res.rows.forEach(function (r) { byId[r.id] = r; });
        mine.res.changes.forEach(function (c) { var r = byId[c.id] || {}; tb.append(h('tr', null, h('td', { text: C.thShort(r.date) }), h('td', { text: r.subject || '' }), h('td', { text: r.group || '' }), h('td', { class: 'n', text: C.fmt(c.before.hin) + ' / ' + C.fmt(c.before.hout) }), h('td', { class: 'n', text: C.fmt(c.after.hin) + ' / ' + C.fmt(c.after.hout) }))); });
        nodes.push(h('div', { style: 'max-height:220px;overflow:auto' }, tb));
      }
    }
    if (all.length > 1) nodes.push(h('p', { class: 'small', style: 'margin:8px 0' }, 'ทุกสัปดาห์ที่มีคาบ (' + all.length + ' สัปดาห์): ', h('b', { text: C.fmt(money(all, 'before')) + ' ฿' }), ' → ', h('b', { text: C.fmt(money(all, 'after')) + ' ฿' }), ' · มีการเปลี่ยน ' + changedAll.length + ' สัปดาห์'));
    var btns = [impCloseBtn('ปิด')];
    if (mine && mine.res.changes.length) btns.push(h('button', { class: 'btn pri', text: 'ใช้กับสัปดาห์นี้', onclick: function () { applyAuto([mine]); impClose(); } }));
    if (changedAll.length > (mine && mine.res.changes.length ? 1 : 0)) btns.push(h('button', { class: 'btn', text: 'ใช้กับทุกสัปดาห์ (' + changedAll.length + ')', onclick: function () { applyAuto(changedAll); impClose(); } }));
    nodes.push(h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:10px' }, btns));
    impShow(nodes, '⚖ จัดชม.ใน/นอกอัตโนมัติ');
  });
  $('sAdd').addEventListener('click', function () {
    if (!slotCur) return;
    slotCur.slots.push({ id: uid(), dow: 1, type: '', subject: '', group: '', time: '', hin: '', hout: '' });
    slotCur.dirty = true; $('slotBox').open = true; renderSlots();
  });
  /* ---------- import a weekly timetable from a PDF (RMS export or a scan) ---------- */
  var pdfLibP = null;
  function loadPdfLib() {
    if (!pdfLibP) pdfLibP = import(new URL('pdf.min.mjs', document.baseURI).href).then(function (m) {
      m.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI).href; return m;
    });
    return pdfLibP;
  }
  function canvasBlob(cv) { return new Promise(function (ok) { cv.toBlob(ok, 'image/jpeg', 0.85); }); }
  function fileToInputs(file) { // → {text, images[]}: page images so Thai text reads right even from scans
    if (/^image\//.test(file.type)) return Promise.resolve({ text: '', images: [file] });
    return loadPdfLib().then(function (lib) { return file.arrayBuffer().then(function (buf) { return lib.getDocument({ data: buf }).promise; }); }).then(function (doc) {
      var n = Math.min(doc.numPages, 4), out = { text: '', images: [] }, chain = Promise.resolve();
      for (var i = 1; i <= n; i++) (function (no) {
        chain = chain.then(function () { return doc.getPage(no); }).then(function (pg) {
          var v0 = pg.getViewport({ scale: 1 }), sc = Math.min(2.5, 1700 / Math.max(v0.width, v0.height)), vp = pg.getViewport({ scale: sc });
          var cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
          var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
          return pg.getTextContent().then(function (tc) { out.text += '\n--- หน้า ' + no + ' ---\n' + tc.items.map(function (it) { return it.str; }).join(' '); })
            .then(function () { return pg.render({ canvasContext: cx, viewport: vp }).promise; })
            .then(function () { return canvasBlob(cv); }).then(function (b) { out.images.push(b); });
        });
      })(i);
      return chain.then(function () { return out; });
    });
  }
  function blobB64(b) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = no; r.readAsDataURL(b); }); }
  function pagesOf(file) { // → {n, page(no):Promise<Blob>}
    if (/^image\//.test(file.type)) return Promise.resolve({ n: 1, page: function () { return Promise.resolve(file); } });
    return loadPdfLib().then(function (lib) { return file.arrayBuffer().then(function (buf) { return lib.getDocument({ data: buf }).promise; }); }).then(function (doc) {
      return { n: doc.numPages, page: function (no) {
        return doc.getPage(no).then(function (pg) {
          var v0 = pg.getViewport({ scale: 1 }), sc = Math.min(2.5, 1700 / Math.max(v0.width, v0.height)), vp = pg.getViewport({ scale: sc });
          var cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
          var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
          return pg.render({ canvasContext: cx, viewport: vp }).promise.then(function () { return canvasBlob(cv); });
        });
      } };
    });
  }
  function remoteSample() { // เรียก Claude ผ่านแบ็กเอนด์ Apps Script (action: parse)
    return {
      limits: function () { return Promise.resolve({ images: true }); },
      json: function (ask, opts) {
        return Promise.all(((opts && opts.images) || []).map(blobB64)).then(function (imgs) { return Remote.call('parse', { prompt: ask, images: imgs }); })
          .then(function (j) { return j.result; }, function (e) { if (e && e.code === 'auth') Remote.expired(); throw e; });
      }
    };
  }
  var IMP_PROMPT = [
    'คุณอ่านตารางสอนรายสัปดาห์ของครูหนึ่งคน (มักเป็นไฟล์จากระบบ RMS ของวิทยาลัยอาชีวศึกษาไทย หรือภาพสแกน) แล้วแปลงเป็นรายการคาบสอน',
    'ตอบเป็น JSON อย่างเดียว รูปแบบ {"teacher":"ชื่อครูตามเอกสาร หรือ \\"\\"","slots":[{"dow":1,"type":"ท","subject":"20001-1001","name":"ชื่อวิชา","group":"ชย.1/1-2","start":"08.00","end":"09.00","hours":1}]}',
    'กติกา: dow 1=จันทร์ 2=อังคาร 3=พุธ 4=พฤหัสบดี 5=ศุกร์ 6=เสาร์ 0=อาทิตย์ · type "ท"=ทฤษฎี "ป"=ปฏิบัติ ถ้าไม่ระบุใช้ ""',
    'ถ้าคาบเดียวกันมีทั้งทฤษฎีและปฏิบัติ (เช่น ท-ป 1-2 หรือ 1-2-3) ให้แยกเป็น 2 รายการต่อกัน: ทฤษฎีก่อน แล้วปฏิบัติ แบ่งเวลาตามจำนวนชั่วโมง',
    'เวลาใช้รูปแบบ HH.MM 24 ชั่วโมง · hours = จำนวนชั่วโมงของรายการนั้น · group ใช้ชื่อกลุ่มตามเอกสาร ถ้ามีหลายกลุ่มเรียนพร้อมกันคั่นด้วยจุลภาค',
    'ข้ามช่องที่ไม่ใช่การสอน เช่น พักเที่ยง กิจกรรมหน้าเสาธง ประชุม · ห้ามเดาข้อมูลที่ไม่มีในเอกสาร ถ้าอ่านไม่ชัดให้ใส่ค่าที่เห็นใกล้เคียงที่สุด',
    'ช่องที่ผสานหลายคาบ (เส้นขอบกว้างกี่คาบ) ให้ start/end ครอบทุกคาบนั้น · group ไม่ต้องใส่คำว่า Ex หรือจำนวนนักเรียนในวงเล็บ',
    'ถ้ามุมบนขวาเขียน "สัปดาห์ที่ X - Y" ให้ใส่ "weeks":"X-Y" · ถ้าหัวตารางมีรายวิชาพร้อมช่อง "ช" (ชั่วโมง/สัปดาห์) ให้ใส่ "totals":{"รหัสวิชา":ชั่วโมงในช่อง ช} ไว้ตรวจความถูกต้อง'
  ].join('\n');
  function hm(x) { var m = String(x || '').trim().replace(':', '.').match(/^(\d{1,2})\.?(\d{2})?$/); return m ? ('0' + m[1]).slice(-2) + '.' + (m[2] || '00') : String(x || '').trim(); }
  function impDialog() { return $('impDlg'); }
  function impShow(nodes, title) { $('impTitle').textContent = title || 'นำเข้าตารางสอนจาก PDF'; var b = $('impBody'); b.textContent = ''; [].concat(nodes).forEach(function (n) { if (n) b.append(n); }); var d = impDialog(); if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); } }
  function impClose() { var d = impDialog(); if (d.close) d.close(); else d.removeAttribute('open'); }
  function impCloseBtn(t) { return h('button', { class: 'btn', text: t || 'ปิด', onclick: impClose }); }
  $('sPdf').addEventListener('click', function () { if (!slotCur || S.readOnly) return; $('sPdfFile').value = ''; $('sPdfFile').click(); });
  $('sPdfFile').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0]; if (!file || !slotCur) return;
    var tid = slotCur.tid, t = teacherById(tid), ac = new AbortController();
    var msg = h('p', null, h('span', { class: 'spin' }), h('span', { text: 'กำลังเปิดไฟล์ ' + file.name + ' …' }));
    impShow([msg, h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', text: 'ยกเลิก', onclick: function () { ac.abort(); impClose(); } }))]);
    var say = function (x) { msg.lastChild.textContent = x; };
    var sample = window.claude && window.claude.use ? window.claude.use('sample') : Remote.on ? Promise.resolve(remoteSample()) : Promise.resolve(null);
    Promise.all([sample, fileToInputs(file)]).then(function (r) {
      var smp = r[0], inp = r[1];
      if (!smp) throw { code: 'no_sample' };
      say('ให้ Claude อ่านตารางสอน (' + inp.images.length + ' หน้า) … ใช้เวลาประมาณ 20–60 วินาที');
      return smp.limits().then(function (lim) {
        var useImg = lim && lim.images;
        if (!useImg && inp.text.replace(/[\s\-–หน้า0-9]/g, '').length < 40) throw { code: 'no_text' };
        var ask = IMP_PROMPT + '\n\nครูที่กำลังนำเข้า: ' + teacherName(t) + (useImg ? '\nภาพแนบคือหน้าของไฟล์ ใช้ภาพเป็นหลัก ข้อความด้านล่างดึงจาก PDF อาจเรียงสระผิด ใช้ช่วยอ่านรหัสวิชาและตัวเลข' : '') + '\n\nข้อความจาก PDF:\n' + (inp.text || '(ไม่มี — เป็นไฟล์สแกน)').slice(0, 20000);
        return smp.json(ask, { images: useImg ? inp.images : undefined, signal: ac.signal, modelTier: 'complex' });
      });
    }).then(function (res) {
      var list = slotsFromResult(res);
      if (!list.length) throw { code: 'empty' };
      impPreview(tid, list, res.teacher || '');
    }).catch(function (err) {
      if (ac.signal.aborted) return;
      var c = err && err.code, txt = c === 'no_sample' || c === 'not_granted' ? 'หน้านี้ยังเรียกใช้ Claude อ่านไฟล์ไม่ได้ (ต้องเปิดเว็บแอปใน claude.ai และกดอนุญาตเมื่อระบบถาม)'
        : c === 'no_key' ? 'ยังไม่ได้เปิดใช้การอ่าน PDF — ผู้ดูแลต้องใส่ ANTHROPIC_API_KEY ใน Script Properties ของ Apps Script (ดูคู่มือติดตั้ง)'
        : c === 'too_big' ? 'ไฟล์ใหญ่เกินไป — ลองไฟล์ที่เล็กลงหรือไม่เกิน 4 หน้า'
        : c === 'bad_reply' ? 'Claude ตอบกลับในรูปแบบที่อ่านไม่ได้ ลองอีกครั้ง'
        : c === 'rate_limited' ? 'ใช้งานถี่เกินไป (หรือครบโควตาต่อวันของแผนก) รอสักครู่แล้วลองใหม่'
        : c === 'no_text' ? 'ไฟล์นี้เป็นภาพสแกน แต่หน้านี้ส่งภาพให้ Claude อ่านไม่ได้'
        : c === 'empty' ? 'อ่านไฟล์แล้วแต่ไม่พบคาบสอน — ตรวจว่าเป็นไฟล์ตารางสอนรายสัปดาห์'
        : 'อ่านไฟล์ไม่สำเร็จ' + (err && err.message ? ': ' + err.message : '');
      impShow([h('p', { class: 'note bad', text: txt }), h('div', { class: 'row', style: 'justify-content:flex-end' }, impCloseBtn())]);
    });
  });
  var DOW_TH = { 'อา': 0, 'จ': 1, 'อ': 2, 'พ': 3, 'พฤ': 4, 'ศ': 5, 'ส': 6 };
  function slotsFromResult(res) { // {teacher, slots:[{dow,type,subject,name,group,start,end|time,hours}]} → รายการที่ตรวจแล้ว
    var arr = Array.isArray(res) ? res : (res && Array.isArray(res.slots) ? res.slots : []);
    return arr.filter(function (x) { return x && (x.subject || x.group); }).map(function (x) {
      var d = typeof x.dow === 'string' && DOW_TH[x.dow.replace(/[\s.]/g, '')] !== undefined ? DOW_TH[x.dow.replace(/[\s.]/g, '')] : Number(x.dow);
      if (!(d >= 0 && d <= 6)) d = 1;
      var tm = x.start || x.end ? hm(x.start) + '-' + hm(x.end) : String(x.time || '').replace(/\s/g, '');
      return { dow: d, type: x.type === 'ท' || x.type === 'ป' ? x.type : '', subject: String(x.subject || '').trim(), name: String(x.name || '').trim(), group: String(x.group || '').trim(), time: tm, hours: Number(x.hours) || 0 };
    }).sort(function (a, b) { return ((a.dow || 7) - (b.dow || 7)) || a.time.localeCompare(b.time); });
  }
  $('sJson').addEventListener('click', function () { if (!slotCur || S.readOnly) return; $('sJsonFile').value = ''; $('sJsonFile').click(); });
  $('sJsonFile').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0]; if (!file || !slotCur) return;
    var tid = slotCur.tid;
    file.text().then(function (txt) {
      var res; try { res = JSON.parse(txt); } catch (err) { throw { code: 'bad_json' }; }
      if (res && Array.isArray(res.timetables)) { impChoose(tid, res.timetables); return; }
      var list = slotsFromResult(res); if (!list.length) throw { code: 'empty' };
      impPreview(tid, list, (res && res.teacher) || '');
    }).catch(function (err) {
      var c = err && err.code;
      impShow([h('p', { class: 'note bad', text: c === 'bad_json' ? 'อ่านไฟล์ไม่ได้ — ต้องเป็นไฟล์ JSON ตารางสอน' : c === 'empty' ? 'ไม่พบรายการคาบสอนในไฟล์ (ต้องมี slots ที่มี subject หรือ group)' : 'อ่านไฟล์ไม่สำเร็จ' }), h('div', { class: 'row', style: 'justify-content:flex-end' }, impCloseBtn())]);
    });
  });
  /* ---------- แปลง PDF/ภาพสแกน → ไฟล์ JSON (ครู 1 คนต่อ 1 หน้า) ---------- */
  function parseRange(txt, n) {
    txt = String(txt || '').replace(/[\s]/g, ''); var out = [];
    if (!txt) { for (var i = 1; i <= n; i++) out.push(i); return out; }
    txt.split(',').forEach(function (part) {
      var m = part.match(/^(\d+)(?:-(\d+))?$/); if (!m) return;
      var a = Number(m[1]), b = m[2] ? Number(m[2]) : a; for (var k = Math.max(1, a); k <= Math.min(n, b); k++) if (out.indexOf(k) < 0) out.push(k);
    });
    return out.sort(function (a, b) { return a - b; });
  }
  function slotOut(x) { var tm = String(x.time || '').split('-'); return { dow: x.dow, type: x.type, subject: x.subject, name: x.name, group: x.group, start: tm[0] || '', end: tm[1] || '', hours: x.hours }; }
  function dlJson(name, obj) {
    var a = document.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }));
    a.href = url; a.download = name.replace(/[^\u0E00-\u0E7Fa-zA-Z0-9 ._-]/g, '') || 'timetable.json'; document.body.append(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
  }
  var CONV_ERR = function (err) {
    var c = err && err.code;
    return c === 'no_sample' || c === 'not_granted' ? 'หน้านี้ยังเรียกใช้ Claude อ่านไฟล์ไม่ได้ (ต้องเข้าสู่ระบบก่อน หรือเปิดใน claude.ai)'
      : c === 'no_key' ? 'ยังไม่ได้เปิดใช้การอ่าน PDF — ผู้ดูแลต้องใส่ ANTHROPIC_API_KEY ใน Script Properties ของ Apps Script (ดูคู่มือติดตั้ง)'
      : c === 'rate_limited' ? 'ครบโควตาต่อวันของแผนก (40 หน้า/วัน) หรือใช้งานถี่เกินไป — ลองใหม่ภายหลัง'
      : c === 'too_big' ? 'หน้านี้ใหญ่เกินไป' : c === 'bad_reply' ? 'Claude ตอบกลับในรูปแบบที่อ่านไม่ได้' : 'อ่านไม่สำเร็จ' + (err && err.message ? ': ' + err.message : '');
  };
  $('sConv').addEventListener('click', function () { $('sConvFile').value = ''; $('sConvFile').click(); });
  $('sConvFile').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0]; if (!file) return;
    var ac = new AbortController(), msg = h('p', null, h('span', { class: 'spin' }), h('span', { text: 'กำลังเปิดไฟล์ ' + file.name + ' …' }));
    impShow([msg, h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', text: 'ยกเลิก', onclick: function () { ac.abort(); impClose(); } }))]);
    var sample = window.claude && window.claude.use ? window.claude.use('sample') : Remote.on ? Promise.resolve(remoteSample()) : Promise.resolve(null);
    Promise.all([sample, pagesOf(file)]).then(function (r) {
      if (ac.signal.aborted) return;
      var smp = r[0], pg = r[1]; if (!smp) throw { code: 'no_sample' };
      var rng = h('input', { type: 'text', placeholder: 'ว่าง = ทุกหน้า เช่น 3-10', style: 'width:11em' });
      impShow([
        h('p', { text: 'ไฟล์ "' + file.name + '" มี ' + pg.n + ' หน้า' }),
        h('p', { class: 'muted small', text: 'ให้ Claude อ่านทีละหน้า (1 หน้า = ครู 1 คน) ใช้โควตา 1 ครั้ง/หน้า จากโควตา 40 ครั้ง/วัน/แผนก — ถ้าหน้าแรกๆ เป็นหน้าปก ให้ระบุเฉพาะหน้าตารางสอน' }),
        h('label', null, 'แปลงหน้าที่ ', rng),
        h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:12px;gap:8px' }, impCloseBtn('ยกเลิก'), h('button', { class: 'btn pri', text: 'เริ่มแปลง', onclick: function () { runConv(file, smp, pg, parseRange(rng.value, pg.n)); } }))
      ]);
    }).catch(function (err) { if (!ac.signal.aborted) impShow([h('p', { class: 'note bad', text: CONV_ERR(err) }), h('div', { class: 'row', style: 'justify-content:flex-end' }, impCloseBtn())]); });
  });
  function runConv(file, smp, pg, pages) {
    if (!pages.length) { toast('ไม่พบหมายเลขหน้าที่ระบุ'); return; }
    var ac = new AbortController(), msg = h('p', null, h('span', { class: 'spin' }), h('span', { text: '' })), rows = [], fatal = null;
    impShow([msg, h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', text: 'ยกเลิก', onclick: function () { ac.abort(); impClose(); } }))]);
    var chain = Promise.resolve();
    pages.forEach(function (no, i) {
      chain = chain.then(function () {
        if (ac.signal.aborted || fatal) return;
        msg.lastChild.textContent = 'กำลังอ่านหน้า ' + no + ' (' + (i + 1) + '/' + pages.length + ') … หน้าละประมาณ 20–60 วินาที';
        return pg.page(no).then(function (b) {
          return smp.json(IMP_PROMPT + '\n\nอ่านเฉพาะหน้านี้หน้าเดียว (ครู 1 คน) ถ้าหน้านี้ไม่ใช่ตารางสอนให้ตอบ {"teacher":"","slots":[]}', { images: [b], signal: ac.signal, modelTier: 'complex' });
        }).then(function (res) {
          var list = slotsFromResult(res), sums = {}, warn = [];
          list.forEach(function (x) { if (x.subject) sums[x.subject] = (sums[x.subject] || 0) + x.hours; });
          if (res && res.totals && typeof res.totals === 'object') Object.keys(res.totals).forEach(function (c) { var want = Number(res.totals[c]); if (want && Math.abs((sums[c] || 0) - want) > 0.01) warn.push(c + ': ในตาราง ' + fmtN(sums[c] || 0) + ' ชม. ≠ หัวตาราง ' + fmtN(want)); });
          rows.push({ page: no, teacher: String((res && res.teacher) || ''), weeks: String((res && res.weeks) || ''), slots: list, warn: warn, hours: list.reduce(function (a, x) { return a + x.hours; }, 0) });
        }, function (err) {
          if (ac.signal.aborted) return;
          var c = err && err.code;
          if (c === 'auth' || c === 'no_key' || c === 'rate_limited' || c === 'no_sample') { fatal = err; return; }
          rows.push({ page: no, teacher: '', weeks: '', slots: [], warn: [], fail: CONV_ERR(err), hours: 0 });
        });
      });
    });
    chain.then(function () {
      if (ac.signal.aborted) return;
      var ok = rows.filter(function (r) { return r.slots.length; });
      var tb = h('table'); tb.append(h('tr', null, h('th', { text: 'หน้า' }), h('th', { text: 'ครู' }), h('th', { text: 'สัปดาห์' }), h('th', { class: 'c', text: 'คาบ' }), h('th', { class: 'c', text: 'ชม.' }), h('th', { text: 'ผลตรวจ' })));
      rows.forEach(function (r) {
        tb.append(h('tr', { class: r.warn.length || r.fail ? 'new' : '' }, h('td', { text: String(r.page) }), h('td', { text: r.teacher || '—' }), h('td', { text: r.weeks || '—' }), h('td', { class: 'c', text: String(r.slots.length) }), h('td', { class: 'c', text: fmtN(r.hours) }),
          h('td', { text: r.fail ? '✗ ' + r.fail : r.warn.length ? '⚠ ' + r.warn.join(' · ') : r.slots.length ? '✓ ชั่วโมงตรงหัวตาราง' : 'ข้าม (ไม่พบตารางสอน)' })));
      });
      var nodes = [];
      if (fatal) nodes.push(h('p', { class: 'note bad', text: 'หยุดกลางทาง: ' + CONV_ERR(fatal) + (ok.length ? ' · ผลที่อ่านได้แล้วดาวน์โหลดได้ด้านล่าง' : '') }));
      nodes.push(h('p', { class: 'muted small', text: 'แปลงแล้ว ' + ok.length + ' จาก ' + pages.length + ' หน้า — ตรวจชื่อครู ชั่วโมง และแถวที่มี ⚠ ก่อนใช้ (นำเข้าแล้วก็ยังดูตัวอย่างและแก้ได้อีกรอบ)' }), h('div', { class: 'tw' }, tb));
      var btns = [impCloseBtn()];
      if (ok.length) btns.push(h('button', { class: 'btn pri', text: '⬇ ดาวน์โหลดไฟล์ JSON', onclick: function () {
        var tts = ok.map(function (r) { return { teacher: r.teacher, weeks: r.weeks, source: file.name + ' หน้า ' + r.page, slots: r.slots.map(slotOut) }; });
        var base = file.name.replace(/\.[^.]+$/, '');
        if (tts.length === 1) dlJson('ตารางสอน ' + (tts[0].teacher || base) + (tts[0].weeks ? ' สัปดาห์' + tts[0].weeks : '') + '.json', tts[0]);
        else dlJson('ตารางสอน ' + base + '.json', { timetables: tts });
      } }));
      nodes.push(h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:12px;gap:8px' }, btns));
      impShow(nodes);
    });
  }
  function impChoose(tid, tts) { // ไฟล์ JSON ที่มีตารางหลายคน/หลายช่วงสัปดาห์: เลือกอันที่จะนำเข้า
    var t = teacherById(tid), first = t && t.first || '###', rows = tts.map(function (tt) { return { tt: tt, list: slotsFromResult(tt) }; }).filter(function (r) { return r.list.length; });
    if (!rows.length) throw { code: 'empty' };
    var mine = rows.filter(function (r) { return String(r.tt.teacher || '').indexOf(first) >= 0; });
    var btn = function (r) {
      var hrs = r.list.reduce(function (a, x) { return a + x.hours; }, 0);
      return h('button', { class: 'btn' + (mine.indexOf(r) >= 0 ? ' pri' : ''), style: 'display:block;width:100%;text-align:left;margin:6px 0', text: (r.tt.teacher || '(ไม่ระบุชื่อ)') + (r.tt.weeks ? ' · สัปดาห์ ' + r.tt.weeks : '') + ' · ' + r.list.length + ' คาบ ' + fmtN(hrs) + ' ชม.', onclick: function () { impPreview(tid, r.list, r.tt.teacher || ''); } });
    };
    impShow([h('p', { text: 'ไฟล์นี้มีตารางสอน ' + rows.length + ' ชุด — เลือกชุดที่จะนำเข้าให้ ' + teacherName(t) + (mine.length ? ' (ชุดที่ชื่อตรงกันเป็นปุ่มสีเด่น)' : ' (ไม่พบชื่อที่ตรงกัน ตรวจให้ดีว่าเลือกถูกคน)') }), h('div', null, rows.map(btn)), h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:8px' }, impCloseBtn('ยกเลิก'))]);
  }
  function teacherName(t) { return t ? ((t.prefix || '') + (t.first || '') + ' ' + (t.last || '')).trim() : ''; }
  function impPreview(tid, list, docName) {
    var t = teacherById(tid), I = idx(), known = function (c) { return !!I.subject(c); };
    var asSel = sel([['hin', 'ชม.ใน'], ['hout', 'ชม.นอก']], 'hin', function () {});
    var modeSel = sel([['replace', 'แทนที่ตารางสอนประจำเดิม'], ['append', 'เพิ่มต่อจากของเดิม']], slotCur.slots.length ? 'replace' : 'append', function () {});
    var tb = h('table'), keep = list.map(function () { return true; });
    tb.append(h('tr', null, h('th', { class: 'c', text: 'ใช้' }), h('th', { text: 'วัน' }), h('th', { class: 'c', text: 'ท/ป' }), h('th', { text: 'รหัสวิชา' }), h('th', { text: 'ชื่อวิชา' }), h('th', { text: 'กลุ่มผู้เรียน' }), h('th', { text: 'เวลา' }), h('th', { class: 'c', text: 'ชม.' })));
    list.forEach(function (x, i) {
      var nm = x.name || ((I.subject(x.subject) || {}).name) || '';
      tb.append(h('tr', { class: x.subject && !known(x.subject) ? 'new' : '' },
        h('td', { class: 'c' }, h('input', { type: 'checkbox', checked: true, onchange: function (e) { keep[i] = e.target.checked; } })),
        h('td', { text: C.DOW_L[x.dow] || '' }), h('td', { class: 'c', text: x.type || '—' }), h('td', { text: x.subject }), h('td', { text: nm }),
        h('td', { text: x.group }), h('td', { text: x.time }), h('td', { class: 'c', text: fmtN(x.hours) })));
    });
    var total = list.reduce(function (a, x) { return a + x.hours; }, 0), nNew = list.filter(function (x) { return x.subject && !known(x.subject); }).length;
    var warnName = docName && t && docName.indexOf(t.first || '###') < 0 ? h('p', { class: 'note warn', text: 'ชื่อในเอกสาร "' + docName + '" ไม่ตรงกับครูที่เลือก (' + teacherName(t) + ') — ตรวจว่าเลือกไฟล์ถูกคน' }) : null;
    impShow([
      h('p', { class: 'muted small', text: 'ตรวจรายการก่อนบันทึก: ' + list.length + ' คาบ รวม ' + fmtN(total) + ' ชม./สัปดาห์ ของ ' + teacherName(t) + (nNew ? ' · มีรายวิชาใหม่ ' + nNew + ' รายการ จะเพิ่มเข้าข้อมูลหลักให้' : '') + ' · ติ๊กออกแถวที่ไม่ต้องการ แก้รายละเอียดได้อีกครั้งในตารางสอนประจำหลังนำเข้า' }),
      warnName,
      h('div', { class: 'tw' }, tb),
      h('div', { class: 'opts' }, h('label', null, 'ชั่วโมงทั้งหมดนับเป็น ', asSel), h('label', null, modeSel), h('span', { class: 'muted small', text: 'แบ่ง ชม.ใน / ชม.นอก รายคาบได้ภายหลัง' })),
      h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:12px;gap:8px' }, impCloseBtn('ยกเลิก'), h('button', { class: 'btn pri', text: 'นำเข้าตารางสอน', onclick: function () {
        var pick = list.filter(function (x, i) { return keep[i]; }); if (!pick.length) { toast('ยังไม่ได้เลือกคาบ'); return; }
        impApply(tid, pick, asSel.value, modeSel.value); impClose();
      } }))
    ]);
  }
  function fmtN(v) { return String(Math.round(v * 100) / 100); }
  function impApply(tid, pick, as, mode) {
    if (!slotCur || slotCur.tid !== tid) return;
    var I = idx(), subs = (S.subjects || []).slice(), added = [];
    pick.forEach(function (x) { if (x.subject && !I.subject(x.subject) && !added.some(function (a) { return a.code === x.subject; })) added.push({ code: x.subject, name: x.name || '' }); });
    if (added.length) Store.write('master/subjects', { items: subs.concat(added) }).catch(writeErr);
    var T = (S.teachers || []).map(function (t) { return clone(t); }), me = T.find(function (t) { return t.id === tid; });
    if (me) {
      var codes = (me.subjects || []).slice(); pick.forEach(function (x) { if (x.subject && codes.indexOf(x.subject) < 0) codes.push(x.subject); });
      if (codes.length !== (me.subjects || []).length) { me.subjects = codes; Store.write('master/teachers', { items: T }).catch(writeErr); }
    }
    var rows = pick.map(function (x) { return { id: uid(), dow: x.dow, type: x.type, subject: x.subject, group: x.group, time: x.time, hin: as === 'hin' ? x.hours : '', hout: as === 'hout' ? x.hours : '' }; });
    slotCur.slots = mode === 'append' ? slotCur.slots.concat(rows) : rows;
    slotCur.dirty = true; saveSlots(); $('slotBox').open = true; renderSlots();
    toast('นำเข้า ' + rows.length + ' คาบแล้ว' + (added.length ? ' · เพิ่มรายวิชาใหม่ ' + added.length + ' วิชา' : ''));
  }
  function dropMirrors(rows) { (rows || []).forEach(function (r) { if (r.sub && r.note) { var o = r.sub; r.note = ''; syncSub(r, o); } }); } // replaced leave rows take their substitute copies with them
  function orderRows(rows) { // by date; within a day the teacher's own periods first, then the substitute periods together
    return rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (x, y) {
      var a = x.r, b = y.r;
      return String(a.date || '9').localeCompare(String(b.date || '9')) || (isSubRow(a) - isSubRow(b)) ||
        (isSubRow(a) ? String(a.time).localeCompare(String(b.time)) : x.i - y.i);
    }).map(function (o) { return o.r; });
  }
  function isSubRow(r) { return !!(r && r.subOf); }
  function ownRows(rows) { return (rows || []).filter(function (r) { return !isSubRow(r); }); }
  function keepSubs(oldRows, newRows) { // substitute rows stay when a week is refilled
    return orderRows(newRows.concat((oldRows || []).filter(isSubRow)));
  }
  function rowsFromSlots(slots, w) {
    var days = C.daysOf(w);
    return slots.slice().sort(function (a, b) { return ((a.dow || 7) - (b.dow || 7)) || String(a.time).localeCompare(String(b.time)); }).map(function (s) {
      var d = days.filter(function (x) { return C.dow(x) === Number(s.dow); })[0] || '';
      var r = { id: uid(), date: d, type: s.type || '', subject: s.subject || '', group: s.group || '', time: s.time || '', note: '' };
      var T = (Number(s.hin) || 0) + (Number(s.hout) || 0); if (!(T > 0)) T = timeHours(s.time);
      if (T > 0) { r.hin = T; r.hrs = T; } // เริ่มต้นเป็น ชม.ใน ทั้งหมด — ครูเลือกเองหรือให้ระบบจัดนอกเวลาทีหลัง
      return r;
    }).filter(function (r) { return r.date; });
  }
  $('eFillMonth').addEventListener('click', function () {
    if (!cur) return;
    if (slotCur && slotCur.dirty) saveSlots.flush();
    var rd = C.monthRounds(weeks()).filter(function (r) { return cur.wno >= r.from && cur.wno <= r.to; })[0]; if (!rd) return;
    var ws = C.weeksIn(weeks(), rd.from, rd.to), jobs = [], names = [];
    teachers().forEach(function (t) {
      var sl = (slotCur && slotCur.tid === t.id ? slotCur.slots : ((S.schedules[t.id] || {}).slots)) || [];
      if (!sl.length) return;
      var empty = ws.filter(function (w) { return !ownRows((cur.tid === t.id && cur.wno === w.no) ? cur.rows : rowsOf(t.id, w.no)).length; });
      if (empty.length) names.push(t.first + ' (สัปดาห์ ' + empty.map(function (w) { return w.no; }).join(',') + ')');
      empty.forEach(function (w) { jobs.push({ tid: t.id, w: w, rows: rowsFromSlots(sl, w) }); });
    });
    if (!jobs.length) { toast('ทุกสัปดาห์ของ' + rd.label + 'มีข้อมูลแล้ว (หรือยังไม่มีตารางสอนประจำ)'); return; }
    ask('ใส่คาบจากตารางสอนประจำให้สัปดาห์ที่ยังว่างของ' + rd.label + ': ' + names.join(' · ') + ' — สัปดาห์ที่มีข้อมูลแล้วจะไม่ถูกแตะ', 'ใส่ให้เลย').then(function (ok) {
      if (!ok) return;
      var i = 0;
      (function step() {
        if (i >= jobs.length) { setStatus(S.mode === 'db' ? 'ok' : 'busy', 'บันทึกแล้ว'); toast('ใส่ตารางให้แล้ว ' + jobs.length + ' สัปดาห์ (ชม.ทั้งหมดเป็นชม.ใน) — จัดใน/นอกได้ในแต่ละสัปดาห์'); return; }
        var j = jobs[i++]; setStatus('busy', 'กำลังใส่ตาราง ' + i + '/' + jobs.length);
        if (cur.tid === j.tid && cur.wno === j.w.no) { cur.rows = keepSubs(cur.rows, j.rows); cur.dirty = true; saveSheet(); renderRows(); renderChips(); step(); return; }
        Store.write('sheets/' + sheetId(j.tid, j.w.no), { teacherId: j.tid, week: j.w.no, rows: keepSubs(rowsOf(j.tid, j.w.no), j.rows), updatedAt: new Date().toISOString() }).then(step, writeErr);
      })();
    });
  });
  $('eFromSchedule').addEventListener('click', function () {
    if (!cur) return;
    if (slotCur && slotCur.dirty) saveSlots.flush();
    var slots = (slotCur && slotCur.slots) || [];
    if (!slots.length) { $('slotBox').open = true; toast('ยังไม่มีตารางสอนประจำ — ตั้งค่าด้านล่างก่อน'); return; }
    var w = weeks().filter(function (x) { return x.no === cur.wno; })[0]; if (!w) return;
    var rows = rowsFromSlots(slots, w);
    var own = ownRows(cur.rows).length, go = own ? ask('สัปดาห์นี้มีคาบอยู่แล้ว ' + own + ' แถว จะแทนที่ด้วยตารางสอนประจำ (' + rows.length + ' คาบ) หรือไม่?', 'แทนที่') : Promise.resolve(true);
    go.then(function (ok) { if (!ok) return; dropMirrors(cur.rows); cur.rows = keepSubs(cur.rows, rows); cur.dirty = true; saveSheet(); renderRows(); renderChips(); toast('ใส่ ' + rows.length + ' คาบจากตารางสอนประจำแล้ว');
      ask('ใส่ ' + rows.length + ' คาบจากตารางสอนประจำแล้ว โดยนับชั่วโมงทั้งหมดเป็น "ชม.ใน" ก่อน\n\nจะเบิกคาบไหนเป็นนอกเวลา เลือกได้ 2 แบบ:\n• ⚖ ให้ระบบจัด — เลือกคาบที่คุ้มที่สุดตามชม.บังคับ (ดูตัวอย่างก่อนบันทึก)\n• จัดเอง — กรอกช่อง ชม.ใน/ชม.นอก เอง (ใส่ช่องหนึ่ง อีกช่องคำนวณให้ รวมเท่าชม.ของคาบ)', '⚖ ให้ระบบจัด', 'จัดเอง').then(function (auto) { if (auto) $('eAuto').click(); }); });
  });
  $('eCopyPrev').addEventListener('click', function () {
    if (!cur) return;
    var W = weeks(), i = W.findIndex(function (w) { return w.no === cur.wno; }), prev = W[i - 1], w = W[i];
    if (!prev) { toast('ไม่มีสัปดาห์ก่อนหน้า'); return; }
    var src = ownRows(rowsOf(cur.tid, prev.no)); if (!src.length) { toast('สัปดาห์ที่ ' + prev.no + ' ยังไม่มีข้อมูล'); return; }
    var days = C.daysOf(w);
    var rows = src.map(function (r) { var d = r.date ? days.filter(function (x) { return C.dow(x) === C.dow(r.date); })[0] : ''; return Object.assign({}, r, { id: uid(), date: d || '', note: '' }); });
    var own = ownRows(cur.rows).length, go = own ? ask('แทนที่ ' + own + ' แถวเดิมด้วยข้อมูลจากสัปดาห์ที่ ' + prev.no + ' หรือไม่?', 'แทนที่') : Promise.resolve(true);
    go.then(function (ok) { if (!ok) return; dropMirrors(cur.rows); cur.rows = keepSubs(cur.rows, rows); cur.dirty = true; saveSheet(); renderRows(); renderChips(); });
  });

  /* =========================================================
     ② PRINT
     ========================================================= */
  var pr = { round: null, from: null, to: null, teacher: 'all', empty: false };
  var prSynced = '';
  function followEntry() { // open the print tab on the teacher and month being worked on in ①
    if (!cur || !cur.tid || cur.wno == null) return;
    var key = cur.tid + '|' + cur.wno; if (key === prSynced) return; prSynced = key;
    var rd = C.monthRounds(weeks()).filter(function (r) { return cur.wno >= r.from && cur.wno <= r.to; })[0];
    if (rd) { pr.round = rd.key; pr.from = rd.from; pr.to = rd.to; }
    if (teacherById(cur.tid)) pr.teacher = cur.tid;
  }
  function renderPrint() {
    var W = weeks(), R = C.monthRounds(W);
    if (pr.from == null && W.length) {
      var dw = defaultWeek(), r0 = R.filter(function (r) { return dw >= r.from && dw <= r.to; })[0] || R[0];
      pr.round = r0 ? r0.key : 'custom'; pr.from = r0 ? r0.from : W[0].no; pr.to = r0 ? r0.to : W[0].no;
    }
    var rSel = $('pRound'); rSel.textContent = '';
    R.forEach(function (r) { rSel.append(h('option', { value: r.key, text: r.label + ' (สัปดาห์ ' + r.from + (r.to > r.from ? '–' + r.to : '') + ')' })); });
    rSel.append(h('option', { value: 'custom', text: 'กำหนดเอง' })); rSel.value = pr.round || 'custom';
    [['pFrom', 'from'], ['pTo', 'to']].forEach(function (x) {
      var s = $(x[0]); s.textContent = ''; W.forEach(function (w) { s.append(h('option', { value: w.no, text: weekLabel(w) })); }); s.value = pr[x[1]] == null ? '' : pr[x[1]];
    });
    var tSel = $('pTeacher'); tSel.textContent = ''; tSel.append(h('option', { value: 'all', text: 'ทุกคน (' + teachers().length + ' คน)' }));
    teachers().forEach(function (t) { tSel.append(h('option', { value: t.id, text: C.fullName(t) })); });
    if (pr.teacher !== 'all' && !teacherById(pr.teacher)) pr.teacher = 'all';
    tSel.value = pr.teacher; $('pEmpty').checked = pr.empty;
    $('pPdf').disabled = $('pHtml').disabled = !teachers().length || pr.from == null;
    renderSummaryAndPreview();
  }
  function roundLabel(q) {
    q = q || pr;
    var r = C.monthRounds(weeks()).filter(function (x) { return x.key === q.round; })[0];
    if (r) return r.label;
    var ws = C.weeksIn(weeks(), q.from, q.to); if (!ws.length) return '';
    var a = C.thParts(ws[0].start), b = C.thParts(ws[ws.length - 1].end);
    return a.month === b.month ? a.month + ' ' + a.year : a.month + ' ' + a.year + ' – ' + b.month + ' ' + b.year;
  }
  function packets(q) {
    q = q || pr;
    var conf = cfg(), I = idx(), ws = C.weeksIn(weeks(), Math.min(q.from, q.to), Math.max(q.from, q.to)), label = roundLabel(q);
    var list = q.teacher === 'all' ? teachers() : [teacherById(q.teacher)].filter(Boolean);
    return list.map(function (t) {
      var sheets = {}; ws.forEach(function (w) { sheets[w.no] = orderRows((cur && cur.tid === t.id && cur.wno === w.no) ? cur.rows : rowsOf(t.id, w.no)); });
      var hd = S.sheets[hdrId(t.id, q)], wh = {}; ws.forEach(function (w) { var d = S.sheets[sheetId(t.id, w.no) + 'h']; if (d && d.hdr) wh[w.no] = d.hdr; });
      var rq = S.sheets[t.id + '_req'], ctx = { cfg: conf, teacher: t, idx: I, weeks: ws, sheets: sheets, hdr: hd && hd.hdr, whdr: wh, req: rq && rq.req };
      var p = C.renderTeacherPacket(ctx, label, { includeEmpty: q.empty });
      var k = fontScale(conf); p.html = p.pages.map(function (pg) { return scalePx(pg.html, k * pageScale(pg.type)); }).join(''); p.teacher = t; p.ctx = ctx; return p;
    });
  }
  function hdrId(tid, q) { q = q || pr; return tid + '_h' + (q.round && q.round !== 'custom' ? q.round : 'w' + q.from + '-' + q.to); }
  function hdrChanged() { if (tab === 'print') renderSummaryAndPreview(true); renderEntryHdr(); } // the tick panel lives in ①; ② only shows its result
  function saveHdr(tid, hdr, q) {
    var id = hdrId(tid, q);
    if (hdr) { var d = { teacherId: tid, round: (q || pr).round, hdr: hdr, updatedAt: new Date().toISOString() }; S.sheets[id] = d; Store.write('sheets/' + id, d).catch(writeErr); }
    else { delete S.sheets[id]; Store.remove('sheets/' + id).catch(writeErr); }
    hdrChanged();
  }
  function saveWk(tid, wno, hdr) {
    var id = sheetId(tid, wno) + 'h';
    if (hdr) { var d = { teacherId: tid, week: wno, hdr: hdr, updatedAt: new Date().toISOString() }; S.sheets[id] = d; Store.write('sheets/' + id, d).catch(writeErr); }
    else { delete S.sheets[id]; Store.remove('sheets/' + id).catch(writeErr); }
    hdrChanged();
  }
  function saveReq(tid, req) { // the teacher's usual required hours, used by every week that isn't changed on its own
    var id = tid + '_req', d = { teacherId: tid, req: req, updatedAt: new Date().toISOString() }; S.sheets[id] = d; Store.write('sheets/' + id, d).catch(writeErr);
    hdrChanged();
  }
  function wkTable(p) {
    var tid = p.teacher.id, t = p.teacher, tb = h('table', { class: 'sumtable wkh' }), base = C.baseReq(p.ctx);
    tb.append(h('tr', null, ['สัปดาห์', 'ระดับเดียว', '2 ระดับ', 'ปวช. (ในเวลาบังคับ)', 'ชม.บังคับ ปวช.', 'ปวส. (ในบังคับ)', 'ชม.บังคับ ปวส.', ''].map(function (x) { return h('th', { text: x }); })));
    var dnum = function (k, v) {
      return h('td', { class: 'c' }, h('input', { type: 'number', min: '0', step: '1', value: v, disabled: S.readOnly, style: 'width:62px;text-align:center;font-weight:600', 'aria-label': 'ชม.บังคับ ทุกสัปดาห์ ' + k, onchange: function (e) {
        var o = Object.assign({}, base); o[k === 'reqPvc' ? 'pvc' : 'pvs'] = e.target.value.trim(); saveReq(tid, { reqPvc: o.pvc, reqPvs: o.pvs });
      } }));
    };
    tb.append(h('tr', { class: 'dflt' }, h('td', null, h('b', { text: 'ทุกสัปดาห์ ' }), h('span', { class: 'muted small', text: '(ค่าตั้งต้น)' })), h('td'), h('td'), h('td'), dnum('reqPvc', base.pvc), h('td'), dnum('reqPvs', base.pvs), h('td')));
    p.R.weeks.forEach(function (W) {
      var m = (p.ctx.whdr && p.ctx.whdr[W.week.no]) || null, K = C.effWk(p.ctx, W), RQ = C.effReq(p.ctx, W), tr = h('tr', { class: m ? 'man' : '' });
      var put = function (k, v) { // merge one change into this week's override; drop it when nothing differs any more
        var o = Object.assign({}, m || {}); o[k] = v;
        if (k === 'reqPvc' || k === 'reqPvs') { if (String(v) === String(base[k === 'reqPvc' ? 'pvc' : 'pvs'])) delete o[k]; }
        saveWk(tid, W.week.no, Object.keys(o).length ? o : null);
      };
      var ck = function (k) {
        return h('td', { class: 'c' }, h('input', { type: 'checkbox', checked: !!K[k], disabled: S.readOnly, 'aria-label': 'สัปดาห์ ' + W.week.no + ' ' + k, onchange: function (e) {
          var o = Object.assign({}, m || {}); C.WK_KEYS.forEach(function (x) { o[x] = !!K[x]; }); o[k] = e.target.checked;
          if (k === 'one' && o.one) o.two = false; if (k === 'two' && o.two) o.one = false;
          saveWk(tid, W.week.no, o);
        } }));
      };
      var num = function (k, v) {
        var own = m && (k in m);
        return h('td', { class: 'c' }, h('input', { type: 'number', min: '0', step: '1', value: v, disabled: S.readOnly, class: own ? 'own' : '', style: 'width:62px;text-align:center', 'aria-label': 'สัปดาห์ ' + W.week.no + ' ' + k, onchange: function (e) { put(k, e.target.value.trim()); } }));
      };
      tr.append(h('td', { text: 'สัปดาห์ที่ ' + W.week.no + (W.rows.length ? '' : ' (ว่าง)') }), ck('one'), ck('two'), ck('pvc'), num('reqPvc', RQ.pvc), ck('pvs'), num('reqPvs', RQ.pvs));
      tr.append(h('td', null, m ? h('button', { class: 'btn sm ghost', text: '↺ อัตโนมัติ', disabled: S.readOnly, onclick: function () { saveWk(tid, W.week.no, null); } }) : h('span', { class: 'muted small', text: 'อัตโนมัติ' })));
      tb.append(tr);
    });
    return tb;
  }
  var foldOpen = (function () { try { return JSON.parse(localStorage.getItem('otpay-fold') || '{}') || {}; } catch (e) { return {}; } })();
  var dockOpen = (function () { try { return localStorage.getItem('otpay-dock') === '1'; } catch (e) { return false; } })();
  function setDock(on) {
    dockOpen = !!on; try { localStorage.setItem('otpay-dock', on ? '1' : '0'); } catch (e) {}
    $('eHdr').classList.toggle('open', dockOpen); $('eHdrTab').setAttribute('aria-expanded', dockOpen ? 'true' : 'false'); $('eHdrTab').style.display = dockOpen ? 'none' : '';
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dockOpen && tab === 'entry') setDock(false); });
  function foldCard(id, title, badge) {
    var box = $(id); box.textContent = '';
    if (id === 'eHdr') { // floats at the right edge of ①: a handle opens it, ✕ or Esc closes it
      var body = h('div', { class: 'dockbody' });
      box.append(h('div', { class: 'dockhead' }, h('span', { class: 'ft', text: title }), badge ? h('span', { class: 'fb', text: badge }) : '', h('button', { class: 'btn sm', text: '✕ ปิด', onclick: function () { setDock(false); } })), body);
      $('eHdrTab').classList.toggle('man', !!badge);
      return body;
    }
    var d = h('details', { class: 'fold' }); d.open = id in foldOpen ? !!foldOpen[id] : id === 'eHdr';
    d.addEventListener('toggle', function () { foldOpen[id] = d.open; try { localStorage.setItem('otpay-fold', JSON.stringify(foldOpen)); } catch (e) {} });
    d.append(h('summary', null, h('span', { class: 'ft', text: title }), badge ? h('span', { class: 'fb', text: badge }) : '', h('span', { class: 'fh muted small', text: d.open ? 'ยุบ ▲' : 'ขยาย ▼' })));
    d.addEventListener('toggle', function () { d.querySelector('.fh').textContent = d.open ? 'ยุบ ▲' : 'ขยาย ▼'; });
    box.append(d); return d;
  }
  var savePages = debounce(function () { var d = S.sheets._pages; if (d) Store.write('sheets/_pages', d).catch(writeErr); }, 900);
  function renderPageFontCard() {
    var ps = pageScales(), changed = PAGE_TYPES.filter(function (p) { return pageScale(p[0]) !== 1; }).length + (Number((S.sheets._pages && S.sheets._pages.ls) || 1) !== 1 ? 1 : 0);
    var d = foldCard('pFont', 'ขนาดตัวอักษรและระยะบรรทัด', changed ? 'ปรับแล้ว ' + changed + ' หน้า' : '');
    d.append(h('p', { class: 'muted small', text: 'ปรับเพิ่ม/ลดจากขนาดหลัก (' + Math.round(fontScale(cfg()) * 100) + '% ที่ตั้งในแท็บข้อมูลหลัก › ฟอนต์เอกสาร) เฉพาะหน้านั้น ๆ — ดูผลได้ทันทีในตัวอย่างด้านล่าง ใช้กับครูทุกคน' }));
    var grid = h('div', { class: 'pfgrid' });
    PAGE_TYPES.forEach(function (p) {
      var v = Math.round(pageScale(p[0]) * 100), out = h('b', { text: v + '%' });
      var apply = function (nv) {
        var cur2 = S.sheets._pages || { scale: {} }; cur2 = { scale: Object.assign({}, cur2.scale), ls: cur2.ls, updatedAt: new Date().toISOString() };
        cur2.scale[p[0]] = nv; S.sheets._pages = cur2; out.textContent = nv + '%'; applyFonts(); renderSummaryAndPreview(true); savePages();
      };
      var rng = h('input', { type: 'range', min: '70', max: '150', step: '5', value: v, disabled: S.readOnly, oninput: function (e) { apply(Number(e.target.value)); } });
      grid.append(h('div', { class: 'pfl', text: p[1] }), rng, out,
        h('button', { class: 'btn sm', text: '−', 'aria-label': 'ลดขนาด ' + p[1], disabled: S.readOnly, onclick: function () { var n = Math.max(70, Math.round(pageScale(p[0]) * 100) - 5); rng.value = n; apply(n); } }),
        h('button', { class: 'btn sm', text: '+', 'aria-label': 'เพิ่มขนาด ' + p[1], disabled: S.readOnly, onclick: function () { var n = Math.min(150, Math.round(pageScale(p[0]) * 100) + 5); rng.value = n; apply(n); } }),
        h('button', { class: 'btn sm', text: '100%', disabled: S.readOnly, onclick: function () { rng.value = 100; apply(100); } }));
    });
    d.append(grid);
    var curLs = Number((S.sheets._pages && S.sheets._pages.ls) || 1);
    var lsSel = sel([['1', '1.0 (บรรทัดเดี่ยว)'], ['1.15', '1.15'], ['1.3', '1.3'], ['1.5', '1.5']], String(curLs), function (v) {
      var c2 = S.sheets._pages || { scale: {} }; c2 = { scale: Object.assign({}, c2.scale), ls: Number(v), updatedAt: new Date().toISOString() };
      S.sheets._pages = c2; applyFonts(); renderSummaryAndPreview(true); savePages();
    });
    lsSel.disabled = S.readOnly;
    d.append(h('div', { class: 'pfls' }, h('span', { class: 'pfl', text: 'ระยะห่างบรรทัด (ทุกหน้า)' }), lsSel));
  }
  function renderHdrCard(P, q) {
    var anyMan = P.length === 1 && (!!S.sheets[hdrId(P[0].teacher.id, q)] || P[0].R.weeks.some(function (W) { return !!S.sheets[sheetId(P[0].teacher.id, W.week.no) + 'h']; }));
    var box = foldCard('eHdr', 'ช่องติ๊กระดับชั้น (ใบรวมชั่วโมง / ใบเบิกรายสัปดาห์)', anyMan ? 'มีการกำหนดเอง' : '');
    box.append(h('p', { class: 'muted small', style: 'margin:0 0 6px', text: 'รอบเบิก ' + roundLabel(q) + ' · สัปดาห์ ' + Math.min(q.from, q.to) + (q.from !== q.to ? '–' + Math.max(q.from, q.to) : '') + ' · ' + C.fullName(P[0].teacher) }), h('h3', { text: 'ใบรวมชั่วโมง — ทั้งเดือน' }));
    if (P.length !== 1) { box.append(h('p', { class: 'muted small', text: 'เลือกครูทีละคนในช่อง "ครู" ด้านบน เพื่อดูหรือแก้ช่องติ๊กระดับชั้น (ทั้งใบรวมชั่วโมงและใบเบิกรายสัปดาห์) ของครูคนนั้น' })); return; }
    var p = P[0], tid = p.teacher.id, manual = !!(S.sheets[hdrId(tid, q)] && S.sheets[hdrId(tid, q)].hdr), H = C.effHdr(p.ctx, p.R);
    function cb(k, label) {
      return h('label', { class: 'hck' }, h('input', { type: 'checkbox', checked: !!H[k], disabled: S.readOnly, onchange: function (e) { var o = {}; C.HDR_KEYS.forEach(function (x) { o[x] = !!H[x]; }); o[k] = e.target.checked; saveHdr(tid, o, q); } }), ' ' + label);
    }
    box.append(
      h('p', { class: 'muted small', text: manual ? 'กำหนดเองสำหรับรอบนี้ — ติ๊กหรือเอาออกได้ตามต้องการ' : 'ตอนนี้ติ๊กอัตโนมัติจากกลุ่มเรียนที่สอนในรอบนี้ — ติ๊กหรือเอาออกเพื่อกำหนดเองได้เลย' }),
      h('div', { class: 'hgrid' },
        h('div', null, h('div', { class: 'b', text: 'ด้านซ้าย' }),
          h('div', null, h('span', { class: 'hl', text: 'ปวช.' }), cb('c1', 'ปีที่ 1'), cb('c2', 'ปีที่ 2'), cb('c3', 'ปีที่ 3')),
          h('div', null, h('span', { class: 'hl', text: 'ปวส.' }), cb('s1', 'ปีที่ 1'), cb('s2', 'ปีที่ 2')),
          h('div', null, cb('sp', 'หลักสูตรพิเศษ'))),
        h('div', null, h('div', { class: 'b', text: 'ด้านขวา' }),
          h('div', null, cb('rs', 'สูงกว่ามัธยมศึกษาตอนปลาย (ปวส., ปทส.)')),
          h('div', null, cb('rc', 'มัธยมศึกษาตอนปลาย (ปวช.)')),
          h('div', null, cb('rsp', 'หลักสูตรพิเศษ')))),
      manual ? h('button', { class: 'btn sm', text: '↺ กลับไปติ๊กอัตโนมัติ', disabled: S.readOnly, onclick: function () { saveHdr(tid, null, q); } }) : '',
      h('h3', { text: 'ใบเบิกรายสัปดาห์', style: 'margin-top:18px' }),
      h('p', { class: 'muted small', text: 'ระบบติ๊กระดับให้อัตโนมัติจากคาบที่กรอกในแต่ละสัปดาห์ ชม.บังคับใส่ที่แถว "ทุกสัปดาห์" ครั้งเดียว ถ้าสัปดาห์ไหนเบิกต่างไป ติ๊กหรือแก้ตัวเลขได้เป็นรายสัปดาห์ (แถวที่แก้เองจะมีพื้นสีเหลือง)' }),
      h('div', { style: 'overflow-x:auto' }, wkTable(p)));
  }
  function entryQ() { // the month round (and teacher) of the week open in ①
    if (!cur || !cur.tid || cur.wno == null || !teacherById(cur.tid)) return null;
    var rd = C.monthRounds(weeks()).filter(function (r) { return cur.wno >= r.from && cur.wno <= r.to; })[0];
    return rd ? { round: rd.key, from: rd.from, to: rd.to, teacher: cur.tid, empty: false } : { round: 'custom', from: cur.wno, to: cur.wno, teacher: cur.tid, empty: false };
  }
  function renderEntryHdr() {
    var box = $('eHdr'), tabBtn = $('eHdrTab'), q = entryQ(); if (!box) return;
    var P = q ? packets(q) : [];
    box.hidden = tabBtn.hidden = !P.length;
    if (!P.length) { box.textContent = ''; return; }
    renderHdrCard(P, q); setDock(dockOpen);
  }
  var renderEntryHdrSoon = debounce(renderEntryHdr, 250);
  $('eHdrTab').addEventListener('click', function () { setDock(true); });
  function renderSummaryAndPreview(keepCards) {
    var tb = $('pSum'); tb.textContent = '';
    var warnBox = $('pWarn'); warnBox.textContent = '';
    var prev = $('pPreview'); prev.textContent = '';
    if (pr.from == null) return;
    var P = packets(), tot = { a: 0, b: 0, m: 0 }; if (!keepCards) renderPageFontCard();
    tb.append(h('tr', null, ['ครู', 'ชม.เบิก ปวช.', 'ชม.เบิก ปวส.', 'รวมเงิน (บาท)', 'สัปดาห์ที่มีข้อมูล', ''].map(function (x, i) { return h('th', { text: x, style: i && i < 5 ? 'text-align:right' : '' }); })));
    P.forEach(function (p) {
      var R = p.R, filled = R.weeks.filter(function (w) { return w.rows.length; }).length;
      tot.a += R.lv['ปวช'].paid; tot.b += R.lv['ปวส'].paid; tot.m += R.money;
      tb.append(h('tr', null, h('td', { text: C.fullName(p.teacher) }), h('td', { class: 'n', text: C.fmt(R.lv['ปวช'].paid) }), h('td', { class: 'n', text: C.fmt(R.lv['ปวส'].paid) }),
        h('td', { class: 'n', text: C.fmt(R.money, 2) }), h('td', { class: 'n', text: filled + '/' + R.weeks.length }), h('td', { text: R.warn.length ? '⚠ ' + R.warn.length : '' })));
      if (R.warn.length) warnBox.append(h('div', { class: 'note warn' }, h('b', { text: C.fullName(p.teacher) + ': ' }), R.warn.slice(0, 6).join(' · ') + (R.warn.length > 6 ? ' …' : '')));
    });
    if (P.length > 1) tb.append(h('tr', null, h('td', { class: 'b', text: 'รวมทั้งหมด' }), h('td', { class: 'n', text: C.fmt(tot.a) }), h('td', { class: 'n', text: C.fmt(tot.b) }), h('td', { class: 'n', text: C.fmt(tot.m, 2) }), h('td'), h('td')));
    // preview (scaled A4 pages)
    var html = P.map(function (p) { return p.html; }).join('');
    var holder = document.createElement('div'); holder.innerHTML = html; // all values escaped inside Core
    var scale = Math.min(1, (prev.clientWidth - 28) / 794) || 1;
    Array.prototype.slice.call(holder.children).forEach(function (pg) {
      var wrap = h('div', { class: 'pg', style: 'width:' + Math.round(794 * scale) + 'px;height:auto' });
      var inner = h('div', { style: 'width:794px;transform:scale(' + scale + ');transform-origin:top left' }); inner.append(pg);
      wrap.append(inner); prev.append(wrap);
      requestAnimationFrame(function () { wrap.style.height = Math.ceil(pg.offsetHeight * scale) + 'px'; });
    });
    if (!html) prev.append(h('p', { style: 'color:#fff', text: 'ไม่มีข้อมูล' }));
    requestAnimationFrame(function () { C.fitText(prev); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { C.fitText(prev); });
  }
  $('pRound').addEventListener('change', function (e) {
    pr.round = e.target.value;
    var r = C.monthRounds(weeks()).filter(function (x) { return x.key === pr.round; })[0];
    if (r) { pr.from = r.from; pr.to = r.to; }
    renderPrint();
  });
  $('pFrom').addEventListener('change', function (e) { pr.from = Number(e.target.value); pr.round = 'custom'; renderPrint(); });
  $('pTo').addEventListener('change', function (e) { pr.to = Number(e.target.value); pr.round = 'custom'; renderPrint(); });
  $('pTeacher').addEventListener('change', function (e) { pr.teacher = e.target.value; renderPrint(); });
  $('pEmpty').addEventListener('change', function (e) { pr.empty = e.target.checked; renderPrint(); });
  window.addEventListener('resize', debounce(function () { if (tab === 'print') renderSummaryAndPreview(); }, 250));

  function fileBase() {
    var who = pr.teacher === 'all' ? 'ทั้งแผนก' : ((teacherById(pr.teacher) || {}).first || '');
    return ('ใบเบิกค่าสอน ' + who + ' ' + roundLabel()).replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();
  }
  function getDownloads() {
    if (window.claude && window.claude.use) return window.claude.use('downloads');
    return Promise.resolve({ save: function (o) { // outside Claude: ordinary browser download
      var ext = String(o.filename).split('.').pop().toLowerCase(), type = { json: 'application/json', html: 'text/html', pdf: 'application/pdf' }[ext] || 'application/octet-stream';
      var blob = o.data instanceof Blob ? o.data : new Blob([o.data], { type: type + ';charset=utf-8' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = o.filename; document.body.append(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); return Promise.resolve();
    } });
  }
  function saveFile(name, data) {
    return getDownloads().then(function (dl) {
      if (!dl) { $('pState').textContent = 'มุมมองนี้ดาวน์โหลดไฟล์ไม่ได้ — ลองเปิดหน้านี้ในเบราว์เซอร์บนคอมพิวเตอร์'; return; }
      return dl.save({ filename: name, data: data }).then(function () { $('pState').textContent = 'บันทึกไฟล์แล้ว'; }, function (e) {
        var c = e && e.code;
        $('pState').textContent = c === 'declined' ? 'ยกเลิกการดาวน์โหลด' : c === 'host_unavailable' ? 'แอปนี้บันทึกไฟล์ไม่ได้ — เปิดหน้านี้ในเบราว์เซอร์แทน' : c === 'rate_limited' ? 'มีหน้าต่างดาวน์โหลดค้างอยู่ รอสักครู่แล้วลองใหม่' : 'ดาวน์โหลดไม่สำเร็จ';
      });
    });
  }
  $('pHtml').addEventListener('click', function () {
    var html = packets().map(function (p) { return p.html; }).join('');
    $('pState').textContent = 'กำลังเตรียมไฟล์…';
    exportFontCss().then(function (fontHead) {
      var doc = '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>' + C.esc(fileBase()) + '</title>' + fontHead +
        '<style>body{margin:0;background:#999}' + formCss(cfg()) + '.page{margin:12px auto;box-shadow:0 2px 8px rgba(0,0,0,.3)}@page{size:A4;margin:0}@media print{body{background:#fff}.page{margin:0;box-shadow:none;page-break-after:always;break-after:page;height:297mm;min-height:0;overflow:hidden}}</style></head><body>' +
        html + '<script>' + C.fitText.toString() + ';window.addEventListener("load",function(){(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){fitText(document);setTimeout(function(){window.print()},400)})})<\/script></body></html>';
      saveFile(fileBase() + '.html', doc);
    });
  });
  function loadScript(src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error(src)); }; document.head.append(s); }); }
  var libs = null;
  function pdfLibs() {
    if (!libs) libs = Promise.all([
      window.html2canvas ? 0 : loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'),
      window.jspdf ? 0 : loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js')
    ]).catch(function (e) { libs = null; throw e; });
    return libs;
  }
  $('pPdf').addEventListener('click', function () {
    var btn = $('pPdf'), st = $('pState'); btn.disabled = true; st.textContent = 'กำลังเตรียม…';
    var off = $('offscreen');
    pdfLibs().then(function () {
      var fam = cssFam(activeFamily(cfg())); return Promise.all([document.fonts.load('400 14px ' + fam, 'ก'), document.fonts.load('700 14px ' + fam, 'ก')]).then(function () { return document.fonts.ready; });
    }).then(function () {
      off.innerHTML = packets().map(function (p) { return p.html; }).join(''); C.fitText(off);
      var pages = Array.prototype.slice.call(off.querySelectorAll('.page'));
      var pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
      var i = 0;
      function next() {
        if (i >= pages.length) return Promise.resolve();
        var pg = pages[i]; st.textContent = 'กำลังสร้างหน้า ' + (i + 1) + '/' + pages.length + '…';
        return window.html2canvas(pg, { scale: 2, backgroundColor: '#ffffff', logging: false, windowWidth: 794 }).then(function (cv) {
          var img = cv.toDataURL('image/jpeg', 0.9), ratio = cv.height / cv.width, wmm = 210, hmm = 210 * ratio;
          if (hmm > 297) { hmm = 297; wmm = 297 / ratio; }
          if (i > 0) pdf.addPage('a4', 'portrait');
          pdf.addImage(img, 'JPEG', (210 - wmm) / 2, 0, wmm, hmm);
          i++; return next();
        });
      }
      return next().then(function () { off.textContent = ''; st.textContent = 'สร้าง PDF ' + pages.length + ' หน้าแล้ว'; return saveFile(fileBase() + '.pdf', pdf.output('blob')); });
    }).catch(function (e) { console.warn(e); st.textContent = 'สร้าง PDF ไม่สำเร็จ (โหลดตัวช่วยไม่ได้) — ลองปุ่ม “ไฟล์สำหรับสั่งพิมพ์” แทน'; })
      .then(function () { btn.disabled = false; off.textContent = ''; });
  });


  /* =========================================================
     FONTS — preset Google Fonts + uploaded font files (assets)
     ========================================================= */
  var FONT_PRESETS = [
    ['Sarabun', 'สารบรรณ — ใกล้เคียง TH Sarabun (ค่าเริ่มต้น)'], ['Noto Sans Thai', 'Noto Sans Thai'], ['Noto Serif Thai', 'Noto Serif Thai (มีหัว)'],
    ['IBM Plex Sans Thai', 'IBM Plex Sans Thai'], ['Bai Jamjuree', 'ใบจามจุรี'], ['Chakra Petch', 'จักรเพชร'], ['K2D', 'K2D'], ['Kanit', 'คณิต (Kanit)'],
    ['Krub', 'ครับ (Krub)'], ['Niramit', 'นิรมิต'], ['Prompt', 'พร้อม (Prompt)'], ['Mitr', 'มิตร (Mitr)'], ['Pridi', 'ปรีดี (Pridi)'],
    ['Taviraj', 'ทวิราช'], ['Trirong', 'ไตรรงค์'], ['Charm', 'ชาม (ลายมือ)']
  ];
  var SAMPLE = 'ใบเบิกค่าตอบแทนค่าสอนเกินภาระงาน ๑๒๓ 1,740.00 บาท';
  var formStyleEl = h('style'), faceStyleEl = h('style'), loadedG = {};
  function safeFam(n) { return String(n || '').replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60); }
  function cssFam(n) { return '"' + safeFam(n) + '"'; }
  /* fonts shipped with the app (files in /fonts): always available, no upload needed */
  var BUNDLED = [{ family: 'TH SarabunPSK', label: 'TH SarabunPSK (ฟอนต์ราชการ)', files: { 400: 'fonts/THSarabunPSK.ttf', 700: 'fonts/THSarabunPSK-Bold.ttf' } }];
  function bundled(f) { return BUNDLED.find(function (b) { return b.family === f; }); }
  function bundledUrl(path) { return new URL(path, document.baseURI).href; }
  function bundledFaceCss(srcOf) {
    return BUNDLED.map(function (b) { return [400, 700].map(function (w) { return '@font-face{font-family:' + cssFam(b.family) + ';src:url("' + srcOf(b.files[w]) + '");font-weight:' + w + ';font-style:normal;font-display:swap}'; }).join('\n'); }).join('\n');
  }
  function isPreset(f) { return FONT_PRESETS.some(function (p) { return p[0] === f; }); }
  function fontList(c) { return ((c && c.fonts) || []).filter(function (f) { return f && /^[\w-]+$/.test(String(f.id || '')) && safeFam(f.family); }); }
  function customFamilies(c) { var seen = {}; return fontList(c).map(function (f) { return safeFam(f.family); }).filter(function (f) { return !seen[f] && (seen[f] = 1); }); }
  function activeFamily(c) {
    var f = safeFam(c && c.font && c.font.family) || 'Sarabun';
    return (isPreset(f) || bundled(f) || customFamilies(c).indexOf(f) >= 0) ? f : 'Sarabun';
  }
  function fontScale(c) { var k = Number(c && c.font && c.font.scale) || 100; return Math.min(160, Math.max(70, k)) / 100; }
  function scalePx(str, k) { return k === 1 ? str : String(str).replace(/font-size:\s*([\d.]+)px/g, function (m, n) { return 'font-size:' + (Number(n) * k).toFixed(2) + 'px'; }); }
  function gfontUrl(fams) { return 'https://fonts.googleapis.com/css2?' + fams.map(function (f) { return 'family=' + f.replace(/ /g, '+') + ':wght@400;700'; }).join('&') + '&display=swap'; }
  function loadGoogle(fams) {
    fams = fams.filter(function (f) { return isPreset(f) && f !== 'Sarabun' && !loadedG[f]; });
    if (!fams.length) return;
    fams.forEach(function (f) { loadedG[f] = 1; });
    document.head.append(h('link', { rel: 'stylesheet', href: gfontUrl(fams) }));
  }
  function faceCss(c, srcOf) {
    return fontList(c).map(function (f) {
      var w = String(f.weight) === '700' ? 700 : 400;
      return '@font-face{font-family:' + cssFam(f.family) + ';src:url("' + srcOf(f) + '");font-weight:' + w + ';font-style:normal;font-display:swap}';
    }).join('\n');
  }
  /* per-page font size on top of the overall size: kept in sheets/_pages so anyone can tune it from the print tab */
  var PAGE_TYPES = [['cover', 'ใบสำคัญรับเงิน (หน้า 1)'], ['sec', 'ใบรอง / ลายเซ็น (หน้า 2)'], ['sum', 'ใบรวมชั่วโมง (หน้า 3)'], ['week', 'ใบเบิกรายสัปดาห์']];
  function pageScales() { var d = S.sheets && S.sheets._pages; return (d && d.scale) || {}; }
  function pageScale(t) { var v = Number(pageScales()[t]) || 100; return Math.min(150, Math.max(70, v)) / 100; }
  function formCss(c) {
    var k = fontScale(c), out = scalePx(C.FORM_CSS, k), sized = C.FORM_CSS.split('\n').filter(function (l) { return /font-size/.test(l); }).join('\n');
    PAGE_TYPES.forEach(function (p) {
      var f = pageScale(p[0]); if (f === 1) return;
      out += '\n' + scalePx(sized.replace(/\.page(?=[\s.{:,\[])/g, '.page.pt-' + p[0]), k * f);
    });
    var ls = Number((S.sheets && S.sheets._pages && S.sheets._pages.ls) || 1);
    return out + '\n.page{--ls:' + ls + '}\n.page{font-family:' + cssFam(activeFamily(c)) + ',Sarabun,"TH SarabunPSK",sans-serif}';
  }
  function applyFonts() {
    var c = cfg(), fam = activeFamily(c);
    faceStyleEl.textContent = faceCss(c, function (f) { return '/_blob/' + f.id; }) + '\n' + bundledFaceCss(bundledUrl);
    loadGoogle([fam]);
    formStyleEl.textContent = formCss(c) + (c.font && c.font.ui ? '\nbody{font-family:' + cssFam(fam) + ',Sarabun,system-ui,sans-serif}' : '');
  }
  function blobToDataUrl(b) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = rej; r.readAsDataURL(b); }); }
  function exportFontCss() {
    var c = cfg(), fam = activeFamily(c);
    if (isPreset(fam)) return Promise.resolve('<link rel="stylesheet" href="' + gfontUrl([fam]) + '">');
    var bf = bundled(fam);
    if (bf) return Promise.all([400, 700].map(function (w) { return fetch(bundledUrl(bf.files[w])).then(function (r) { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(blobToDataUrl); })).then(function (u) {
      return '<style>' + bundledFaceCss(function (path) { return u[path === bf.files[400] ? 0 : 1]; }) + '</style>';
    }, function (e) { console.warn(e); return ''; });
    var mine = fontList(c).filter(function (f) { return safeFam(f.family) === fam; }), data = {};
    return Promise.all(mine.map(function (f) {
      return fetch('/_blob/' + f.id).then(function (r) { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(blobToDataUrl).then(function (u) { data[f.id] = u; });
    })).then(function () {
      return '<style>' + faceCss({ fonts: mine }, function (f) { return data[f.id]; }) + '</style>';
    }, function (e) { console.warn(e); toast('ฝังฟอนต์ในไฟล์ไม่ได้ — ไฟล์จะใช้ฟอนต์ที่ติดตั้งในเครื่องแทน'); return ''; });
  }
  var assetsP = null;
  function getAssets() { if (!assetsP) assetsP = window.claude && window.claude.use ? window.claude.use('assets').catch(function () { return null; }) : Promise.resolve(null); return assetsP; }
  function guessFont(name) {
    var base = name.replace(/\.(ttf|otf|woff2?)$/i, '');
    var bold = /bold/i.test(base) && !/semi|demi|extra|ultra/i.test(base);
    var italic = /italic|oblique/i.test(base);
    var fam = base.replace(/[-_ ]*(bold\s*italic|bolditalic|bold|regular|italic|normal|book|roman)$/i, '').replace(/[-_]+/g, ' ');
    return { family: safeFam(fam) || 'ฟอนต์ของฉัน', weight: bold ? '700' : '400', italic: italic };
  }

  /* =========================================================
     ⚙ MASTER DATA
     ========================================================= */
  var draft = null, mtab = uiPref.mtab || 'teachers', mFilter = '';
  function startDraft() { draft = { dirty: {} }; MASTER.forEach(function (m) { draft[m] = clone(S[m]); }); }
  function dirtyAny() { return draft && Object.keys(draft.dirty).some(function (k) { return draft.dirty[k]; }); }
  function touch(m) { draft.dirty[m] = true; $('saveBar').hidden = false; $('saveMsg').textContent = 'มีการแก้ไขที่ยังไม่บันทึก'; }
  var MT = [['teachers', 'ครูผู้สอน'], ['subjects', 'รายวิชา'], ['groups', 'กลุ่มผู้เรียน'], ['weeks', 'สัปดาห์/ปฏิทิน'], ['approvers', 'ผู้ลงนาม'], ['rates', 'อัตรา & สถานศึกษา'], ['fonts', 'ฟอนต์เอกสาร'], ['backup', 'สำรองข้อมูล']];
  function D(m) { if (m === 'config' && !draft.config) draft.config = { college: 'วิทยาลัยเทคนิคสัตหีบ', province: 'จังหวัดชลบุรี', dept: '', address: '', term: '', rates: { 'ปวช': 200, 'ปวส': 270 }, perhead: {}, approvers: [], weeks: [] }; if (m !== 'config' && !draft[m]) draft[m] = []; return draft[m]; }
  function fld(label, value, on, attrs) {
    attrs = attrs || {};
    var input = attrs.options ? sel(attrs.options, value, on) : h('input', Object.assign({ value: value == null ? '' : value, oninput: function (e) { on(attrs.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value); } }, attrs.type ? { type: attrs.type } : {}, attrs.placeholder ? { placeholder: attrs.placeholder } : {}));
    return h('label', { class: 'f ' + (attrs.wide ? 'wide' : '') }, label, input);
  }
  function renderMaster() {
    if (!draft) startDraft();
    var nav = $('mNav'); nav.textContent = '';
    MT.forEach(function (x) { nav.append(h('button', { 'aria-pressed': x[0] === mtab ? 'true' : 'false', text: x[1], onclick: function () { mtab = x[0]; uiPref.mtab = mtab; savePref(); mFilter = ''; renderMaster(); } })); });
    $('saveBar').hidden = !dirtyAny();
    var b = $('mBody'); b.textContent = '';
    ({ teachers: mTeachers, subjects: mSubjects, groups: mGroups, weeks: mWeeks, approvers: mApprovers, rates: mRates, fonts: mFonts, backup: mBackup })[mtab](b);
    if (S.readOnly) b.querySelectorAll('input,select,button,textarea').forEach(function (x) { if (!x.dataset.keep) x.disabled = true; });
  }
  function searchBox(b, ph) {
    var s = h('input', { placeholder: ph, value: mFilter, style: 'max-width:280px', 'data-keep': '1' });
    s.addEventListener('input', debounce(function () { mFilter = s.value; renderMaster(); var n = $('mBody').querySelector('input'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250));
    return s;
  }
  function mTeachers(b) {
    var T = D('teachers');
    b.append(h('h2', { text: 'ครูผู้สอน (' + T.length + ' คน)' }));
    T.forEach(function (t, i) {
      var u = function (k) { return function (v) { t[k] = v; touch('teachers'); }; };
      b.append(h('div', { class: 'tcard' },
        fld('ลำดับ', t.no, u('no'), { type: 'number' }), fld('คำนำหน้า', t.prefix, u('prefix')), fld('ชื่อ', t.first, u('first')), fld('นามสกุล', t.last, u('last')),
        fld('ตำแหน่ง', t.position, u('position')), fld('ประเภทบุคลากร', t.kind, u('kind'), { options: [['ข้าราชการครู', 'ข้าราชการครู'], ['พนักงานราชการครู', 'พนักงานราชการครู'], ['ครูพิเศษ', 'ครูพิเศษ']] }),
        fld('หน้าที่พิเศษ', t.duty, u('duty'), { wide: true }),
        fld('รหัสวิชาที่สอน (คั่นด้วยเว้นวรรคหรือจุลภาค)', (t.subjects || []).join(', '), function (v) { t.subjects = v.split(/[\s,]+/).filter(Boolean); touch('teachers'); }, { wide: true }),
        fld('ที่อยู่ในใบสำคัญรับเงิน (เว้นว่าง = ใช้ค่าเริ่มต้น)', t.address, u('address'), { wide: true, placeholder: (D('config').address || '') }),
        h('div', { class: 'wide' }, h('button', { class: 'btn sm', text: 'ลบครูคนนี้', onclick: function () {
          ask('ลบ ' + C.fullName(t) + ' ออกจากรายชื่อ? (คาบสอนที่กรอกไว้จะยังอยู่ในฐานข้อมูล)', 'ลบ').then(function (ok) { if (ok) { T.splice(i, 1); touch('teachers'); renderMaster(); } });
        } }))));
    });
    b.append(h('button', { class: 'btn pri', text: '+ เพิ่มครู', onclick: function () { T.push({ id: 't' + uid(), no: T.length + 1, prefix: 'นาย', first: '', last: '', position: '', duty: '', kind: 'ข้าราชการครู', subjects: [], reqPvc: 12, reqPvs: 10, address: '' }); touch('teachers'); renderMaster(); } }));
  }
  function tableEditor(b, m, title, cols, blank, filterKey) {
    var L = D(m), q = C.normKey(mFilter);
    b.append(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:8px' }, h('h2', { style: 'margin:0', text: title + ' (' + L.length + ')' }), searchBox(b, 'ค้นหา…')));
    var tb = h('table', { class: 'mt' }); tb.append(h('tr', null, cols.map(function (c) { return h('th', { text: c[1], style: c[3] ? 'width:' + c[3] : '' }); }), h('th', { style: 'width:36px' })));
    var shown = 0;
    L.forEach(function (it, i) {
      if (q && C.normKey(cols.map(function (c) { return it[c[0]]; }).join(' ')).indexOf(q) < 0) return;
      if (++shown > 300) return;
      tb.append(h('tr', null, cols.map(function (c) {
        var on = function (v) { it[c[0]] = v; touch(m); };
        var inp = c[2] && c[2].options ? sel(c[2].options, it[c[0]], on) : h('input', Object.assign({ value: it[c[0]] == null ? '' : it[c[0]], oninput: function (e) { on(c[2] && c[2].type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value); } }, c[2] && c[2].type ? { type: c[2].type, min: '0' } : {}));
        return h('td', null, inp);
      }), h('td', null, h('button', { class: 'btn ghost sm', 'aria-label': 'ลบ', text: '✕', onclick: function () { L.splice(i, 1); touch(m); renderMaster(); } }))));
    });
    b.append(h('div', { style: 'overflow-x:auto' }, tb));
    if (shown > 300) b.append(h('p', { class: 'muted small', text: 'แสดง 300 รายการแรก — พิมพ์ค้นหาเพื่อกรอง' }));
    b.append(h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn pri', text: '+ เพิ่ม', onclick: function () { L.unshift(blank()); mFilter = ''; touch(m); renderMaster(); } })));
  }
  function mSubjects(b) { tableEditor(b, 'subjects', 'รายวิชา', [['code', 'รหัสวิชา', null, '160px'], ['name', 'ชื่อวิชา']], function () { return { code: '', name: '' }; }); }
  function mGroups(b) {
    var G = D('groups'), noCount = G.filter(function (g) { return g.count == null || g.count === ''; }).length;
    if (noCount) b.append(h('div', { class: 'note info', text: 'มี ' + noCount + ' กลุ่มที่ยังไม่ได้ใส่จำนวนนักเรียน — จำเป็นเฉพาะเมื่อเปิดใช้การคิดเงินแบบรายหัว (เมนู อัตรา & สถานศึกษา)' }));
    tableEditor(b, 'groups', 'กลุ่มผู้เรียน', [['name', 'ชื่อกลุ่ม/ห้อง'], ['level', 'ระดับ', { options: [['ปวช', 'ปวช.'], ['ปวส', 'ปวส.']] }, '110px'], ['count', 'จำนวนนักเรียน', { type: 'number' }, '130px']], function () { return { name: '', level: 'ปวช', count: null }; });
  }
  function mWeeks(b) {
    var c = D('config'); c.weeks = c.weeks || [];
    var W = c.weeks; W.sort(function (a, b2) { return a.no - b2.no; });
    b.append(h('h2', { text: 'สัปดาห์ในภาคเรียน (' + W.length + ')' }), h('p', { class: 'muted small', text: 'กำหนดวันเริ่ม–วันสิ้นสุดของแต่ละสัปดาห์ สัปดาห์ที่หยุดยาวให้ข้ามไปได้ รอบเบิกรายเดือนจะจัดกลุ่มตามเดือนของวันเริ่มต้นสัปดาห์' }));
    var tb = h('table', { class: 'mt' }); tb.append(h('tr', null, h('th', { text: 'สัปดาห์ที่', style: 'width:110px' }), h('th', { text: 'วันเริ่ม' }), h('th', { text: 'วันสิ้นสุด' }), h('th', { text: '' }), h('th', { style: 'width:36px' })));
    W.forEach(function (w, i) {
      tb.append(h('tr', null,
        h('td', null, h('input', { type: 'number', value: w.no, oninput: function (e) { w.no = Number(e.target.value); touch('config'); } })),
        h('td', null, h('input', { type: 'date', value: w.start, onchange: function (e) { w.start = e.target.value; touch('config'); renderMaster(); } })),
        h('td', null, h('input', { type: 'date', value: w.end, onchange: function (e) { w.end = e.target.value; touch('config'); renderMaster(); } })),
        h('td', { class: 'muted small', text: w.start && w.end ? C.thShort(w.start) + ' – ' + C.thShort(w.end) : '' }),
        h('td', null, h('button', { class: 'btn ghost sm', 'aria-label': 'ลบ', text: '✕', onclick: function () { W.splice(i, 1); touch('config'); renderMaster(); } }))));
    });
    b.append(h('div', { style: 'overflow-x:auto' }, tb));
    b.append(h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn pri', text: '+ เพิ่มสัปดาห์ถัดไป', onclick: function () {
      var last = W[W.length - 1]; var start = last ? C.addDays(last.start, 7) : todayIso();
      W.push({ no: last ? last.no + 1 : 1, start: start, end: C.addDays(start, 4) }); touch('config'); renderMaster();
    } })));
  }
  var ROLES = ['หัวหน้าแผนก — ตรวจการสอนตามตาราง และลงนามท้ายใบเบิกรายสัปดาห์', 'หัวหน้างานพัฒนาหลักสูตรฯ — ตรวจชั่วโมงการสอน', 'หัวหน้างานบุคลากร — ตรวจการลากิจ ลาป่วย ไปราชการ', 'หัวหน้างานการเงิน — ตรวจเอกสารการเบิก', 'รองผู้อำนวยการฝ่ายวิชาการ — ตรวจรายละเอียดการเรียนการสอน', 'รองผู้อำนวยการฝ่ายบริหารทรัพยากร — ตรวจเอกสารการเบิก', 'ผู้อำนวยการ — อนุมัติให้จ่าย'];
  function mApprovers(b) {
    var c = D('config'); c.approvers = c.approvers || [];
    b.append(h('h2', { text: 'ผู้ลงนามในใบรอง' }));
    ROLES.forEach(function (role, i) {
      var a = c.approvers[i] = c.approvers[i] || { name: '', title: '' };
      b.append(h('div', { class: 'tcard' }, h('div', { class: 'wide b small', text: (i + 1) + '. ' + role }),
        fld('ชื่อ-สกุล (ใส่คำนำหน้า)', a.name, function (v) { a.name = v; touch('config'); }), fld('ตำแหน่งที่พิมพ์ใต้ชื่อ', a.title, function (v) { a.title = v; touch('config'); }, { wide: false })));
    });
  }
  function mRates(b) {
    var c = D('config'); c.rates = c.rates || {}; c.perhead = c.perhead || {};
    var u = function (k) { return function (v) { c[k] = v; touch('config'); }; };
    b.append(h('h2', { text: 'ข้อมูลสถานศึกษา' }), h('div', { class: 'tcard' },
      fld('ชื่อสถานศึกษา', c.college, u('college')), fld('จังหวัด (ใบสำคัญรับเงิน)', c.province, u('province')), fld('แผนกวิชา', c.dept, u('dept')), fld('ภาคเรียน', c.term, u('term'), { placeholder: '2/2569' }),
      fld('ที่อยู่ค่าเริ่มต้นในใบสำคัญรับเงิน', c.address, u('address'), { wide: true })));
    b.append(h('h2', { text: 'อัตราค่าตอบแทน (บาท/ชั่วโมง)' }), h('div', { class: 'tcard' },
      fld('ปวช.', c.rates['ปวช'], function (v) { c.rates['ปวช'] = v; touch('config'); }, { type: 'number' }),
      fld('ปวส.', c.rates['ปวส'], function (v) { c.rates['ปวส'] = v; touch('config'); }, { type: 'number' })));
    b.append(h('h3', { text: 'การคิดเงินแบบรายหัว (ถ้าไม่ใช้ ให้ “นักเรียนขั้นต่ำ” เป็น 0 ทั้งหมด)' }),
      h('p', { class: 'muted small', text: 'ถ้ากลุ่มมีนักเรียน น้อยกว่า จำนวนขั้นต่ำ จะคิดเงิน = ชั่วโมง × อัตราต่อหัว × จำนวนนักเรียน แทนอัตราเต็ม (ตามสูตรในไฟล์ Excel เดิม)' }));
    var tb = h('table', { class: 'mt' }); tb.append(h('tr', null, h('th', { text: 'ประเภท' }), h('th', { text: 'นักเรียนขั้นต่ำ (คน)' }), h('th', { text: 'อัตราต่อหัว (บาท/ชม./คน)' })));
    ['ทฤษฎีปวช', 'ปฏิบัติปวช', 'ทฤษฎีปวส', 'ปฏิบัติปวส'].forEach(function (k) {
      var p = c.perhead[k] = c.perhead[k] || { min: 0, rate: 0 };
      tb.append(h('tr', null, h('td', { text: k.replace('ปวช', ' ปวช.').replace('ปวส', ' ปวส.') }),
        h('td', null, h('input', { type: 'number', min: '0', value: p.min, oninput: function (e) { p.min = Number(e.target.value || 0); touch('config'); } })),
        h('td', null, h('input', { type: 'number', min: '0', value: p.rate, oninput: function (e) { p.rate = Number(e.target.value || 0); touch('config'); } }))));
    });
    b.append(tb);
  }

  function mFonts(b) {
    var c = D('config'); c.font = c.font || { family: 'Sarabun', scale: 100, ui: false }; c.fonts = c.fonts || [];
    var fam = activeFamily(c), customs = customFamilies(c);
    // temporary @font-face for unsaved uploads so the samples render
    var tmp = h('style', { text: faceCss(c, function (f) { return '/_blob/' + f.id; }) + '\n' + bundledFaceCss(bundledUrl) });
    loadGoogle(FONT_PRESETS.map(function (p) { return p[0]; }));
    b.append(tmp, h('h2', { text: 'ฟอนต์ในเอกสารที่พิมพ์' }),
      h('p', { class: 'muted small', text: 'เลือกฟอนต์สำหรับใบสำคัญรับเงิน ใบรอง ใบรวมชั่วโมง และใบเบิกรายสัปดาห์ (ทั้ง PDF และไฟล์สั่งพิมพ์) แล้วกดบันทึก' }));
    function card(f, label, extra) {
      var on = f === fam;
      return h('button', { class: 'fcard' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', onclick: function () { c.font.family = f; touch('config'); renderMaster(); } },
        h('span', { class: 'fname', text: label + (on ? '  ✓' : '') }),
        h('span', { class: 'fsample', style: 'font-family:' + cssFam(f) + ',sans-serif;font-size:' + (17 * (c.font.scale || 100) / 100).toFixed(1) + 'px', text: SAMPLE }), extra || null);
    }
    b.append(h('h3', { text: 'ฟอนต์ที่มากับระบบ' }));
    var g0 = h('div', { class: 'fgrid' }); BUNDLED.forEach(function (x) { g0.append(card(x.family, x.label)); }); b.append(g0);
    if (customs.length) {
      b.append(h('h3', { text: 'ฟอนต์ที่อัปโหลด' }));
      var g1 = h('div', { class: 'fgrid' }); customs.forEach(function (f) { g1.append(card(f, f)); }); b.append(g1);
    }
    b.append(h('h3', { text: 'ฟอนต์ไทยสำเร็จรูป (Google Fonts)' }));
    var g2 = h('div', { class: 'fgrid' }); FONT_PRESETS.forEach(function (p) { g2.append(card(p[0], p[1])); }); b.append(g2);

    b.append(h('h3', { text: 'ขนาดตัวอักษร' }));
    var out = h('b', { text: (c.font.scale || 100) + '%' });
    var rng = h('input', { type: 'range', min: '70', max: '160', step: '5', value: c.font.scale || 100, style: 'width:260px', oninput: function (e) { c.font.scale = Number(e.target.value); out.textContent = c.font.scale + '%'; touch('config'); prevBox(); } });
    b.append(h('div', { class: 'row' }, rng, out, h('button', { class: 'btn sm', text: 'คืนค่า 100%', onclick: function () { c.font.scale = 100; touch('config'); renderMaster(); } })),
      h('p', { class: 'muted small', text: 'ฟอนต์ตระกูล TH (เช่น TH Sarabun New) ตัวเล็กกว่าฟอนต์ทั่วไป แนะนำตั้งไว้ราว 125–135% แล้วดูตัวอย่างในแท็บพิมพ์ใบเบิกว่าตารางไม่ล้นช่อง' }));
    b.append(h('label', { class: 'row', style: 'margin:6px 0' }, h('input', { type: 'checkbox', checked: c.font.ui ? 'checked' : null, onchange: function (e) { c.font.ui = e.target.checked; touch('config'); } }), 'ใช้ฟอนต์นี้กับหน้าจอแอปด้วย'));
    var pv = h('div', { class: 'fpreview' }); b.append(h('h3', { text: 'ตัวอย่างบนกระดาษ' }), pv);
    function prevBox() {
      pv.textContent = '';
      var k = (c.font.scale || 100) / 100, st = 'font-family:' + cssFam(fam) + ',Sarabun,sans-serif;';
      pv.append(h('div', { style: st + 'font-size:' + (20 * k) + 'px;font-weight:700;text-align:center', text: 'ใบเบิกค่าตอบแทนค่าสอนเกินภาระงาน' }),
        h('div', { style: st + 'font-size:' + (14 * k) + 'px', text: 'ข้าพเจ้า ' + (teachers()[0] ? C.fullName(teachers()[0]) : 'นาย ตัวอย่าง ใจดี') + ' ตำแหน่ง ครู แผนกวิชา' + (c.dept || '') + ' ขอเบิกค่าสอนเกินภาระงาน จำนวน ๑,๗๔๐.๐๐ บาท (หนึ่งพันเจ็ดร้อยสี่สิบบาทถ้วน)' }),
        h('div', { style: st + 'font-size:' + (12.5 * k) + 'px;margin-top:6px;border-top:1px solid #000;padding-top:4px', text: 'วันที่ 8 ธ.ค. 69 · 30000-1001 · ชก.1/4 · 16.00-19.30 · ชม.นอก 3.5' }));
    }
    prevBox();

    // upload
    b.append(h('h3', { text: 'อัปโหลดไฟล์ฟอนต์ของคุณเอง' }));
    var up = h('div'); b.append(up);
    getAssets().then(function (assets) {
      if (!assets) { up.append(h('p', { class: 'note warn', text: 'มุมมองนี้อัปโหลดไฟล์ไม่ได้ (ต้องเป็นเจ้าของหรือ Editor ของหน้านี้ และเปิดผ่าน claude.ai)' })); return; }
      var st = h('span', { class: 'muted small' });
      up.append(h('p', { class: 'muted small', text: 'รองรับ .ttf .otf .woff .woff2 — ถ้าฟอนต์มีไฟล์ตัวปกติกับตัวหนาแยกกัน (เช่น THSarabunNew.ttf กับ THSarabunNew Bold.ttf) ให้อัปโหลดทั้งสองไฟล์ ระบบจะจับเป็นตระกูลเดียวกันจากชื่อไฟล์' }),
        h('div', { class: 'row' }, h('label', { class: 'btn pri' }, '⬆ เลือกไฟล์ฟอนต์', h('input', { type: 'file', multiple: 'multiple', accept: '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2', hidden: 'hidden', onchange: function (e) {
          var files = Array.prototype.slice.call(e.target.files); e.target.value = '';
          var i = 0, added = 0, firstFam = null;
          (function step() {
            if (i >= files.length) { st.textContent = added ? 'อัปโหลดแล้ว ' + added + ' ไฟล์ — อย่าลืมกดบันทึก' : st.textContent; if (added) { if (firstFam) c.font.family = firstFam; touch('config'); renderMaster(); } return; }
            var f = files[i++], g = guessFont(f.name);
            if (!/\.(ttf|otf|woff2?)$/i.test(f.name)) { toast(f.name + ' ไม่ใช่ไฟล์ฟอนต์'); return step(); }
            if (f.size > 15 * 1024 * 1024) { toast(f.name + ' ใหญ่เกิน 15 MB'); return step(); }
            if (g.italic) { toast('ข้าม ' + f.name + ' — เอกสารไม่ใช้ตัวเอียง'); return step(); }
            st.textContent = 'กำลังอัปโหลด ' + f.name + '…';
            assets.upload(f).then(function (r) {
              c.fonts = (c.fonts || []).filter(function (x) { return !(safeFam(x.family) === g.family && String(x.weight) === g.weight); });
              c.fonts.push({ id: r.id, family: g.family, weight: g.weight, file: f.name.slice(0, 120), size: r.sizeBytes || f.size });
              firstFam = firstFam || g.family; added++; step();
            }, function (err) { console.warn(err); toast('อัปโหลด ' + f.name + ' ไม่สำเร็จ'); step(); });
          })();
        } })), st));
      var list = fontList(c);
      if (!list.length) return;
      var tb = h('table', { class: 'mt', style: 'margin-top:8px' });
      tb.append(h('tr', null, ['ไฟล์', 'ชื่อตระกูลฟอนต์', 'น้ำหนัก', ''].map(function (x) { return h('th', { text: x }); })));
      list.forEach(function (f) {
        tb.append(h('tr', null, h('td', { class: 'small', text: (f.file || f.id) + (f.size ? ' · ' + Math.round(f.size / 1024) + ' KB' : '') }),
          h('td', null, h('input', { value: f.family, onchange: function (e) { var was = safeFam(f.family); f.family = safeFam(e.target.value) || was; if (c.font.family === was) c.font.family = f.family; touch('config'); renderMaster(); } })),
          h('td', null, sel([['400', 'ปกติ'], ['700', 'ตัวหนา']], String(f.weight), function (v) { f.weight = v; touch('config'); renderMaster(); })),
          h('td', null, h('button', { class: 'btn ghost sm', text: 'ลบ', onclick: function () {
            ask('ลบไฟล์ฟอนต์ ' + (f.file || '') + ' ออกจากระบบ?', 'ลบ').then(function (ok) {
              if (!ok) return;
              c.fonts = c.fonts.filter(function (x) { return x.id !== f.id; }); touch('config');
              assets.delete(f.id).catch(function () {}); renderMaster();
            });
          } }))));
      });
      up.append(tb);
    });
  }
  function mBackup(b) {
    b.append(h('h2', { text: 'สำรอง / นำเข้าข้อมูล' }),
      h('p', { class: 'muted', text: 'ส่งออกข้อมูลทั้งหมด (ข้อมูลหลัก คาบสอน และตารางสอนประจำ) เป็นไฟล์ .json เก็บไว้ หรือนำเข้ากลับมาเมื่อต้องการย้าย/กู้คืน' }),
      h('div', { class: 'row' },
        h('button', { class: 'btn pri', text: '⬇ ส่งออกไฟล์สำรอง (.json)', 'data-keep': '1', onclick: function () {
          var data = { app: 'otpay', version: 1, exportedAt: new Date().toISOString(), config: S.config, teachers: S.teachers, subjects: S.subjects, groups: S.groups, sheets: S.sheets, schedules: S.schedules };
          getDownloads().then(function (dl) {
            if (!dl) { toast('มุมมองนี้ดาวน์โหลดไฟล์ไม่ได้'); return; }
            dl.save({ filename: 'สำรองข้อมูลค่าสอน ' + todayIso() + '.json', data: JSON.stringify(data, null, 1) }).then(function () { toast('ส่งออกแล้ว'); }, function (e) { if (e && e.code !== 'declined') toast('ส่งออกไม่สำเร็จ'); });
          });
        } }),
        h('label', { class: 'btn' }, '⬆ นำเข้าไฟล์สำรอง', h('input', { type: 'file', accept: '.json,application/json', hidden: 'hidden', onchange: function (e) { var f = e.target.files[0]; if (f) importFile(f); e.target.value = ''; } }))));
  }
  function importFile(f) {
    f.text().then(function (txt) {
      var d; try { d = JSON.parse(txt); } catch (e) { toast('ไฟล์ไม่ใช่ JSON'); return; }
      if (!d || d.app !== 'otpay') { toast('ไม่ใช่ไฟล์สำรองของระบบนี้'); return; }
      if (!(window.claude && window.claude.use) && d.config) { // uploaded font files live in Claude only: keep the choice if it is a preset/bundled font, else use the bundled one
        var fam = safeFam(d.config.font && d.config.font.family);
        d.config = Object.assign({}, d.config, { fonts: [] });
        if (!isPreset(fam) && !bundled(fam)) d.config.font = Object.assign({}, d.config.font, { family: 'TH SarabunPSK' });
      }
      var nS = Object.keys(d.sheets || {}).length;
      return ask('นำเข้าข้อมูลหลัก + คาบสอน ' + nS + ' สัปดาห์ จากไฟล์นี้? ข้อมูลที่ซ้ำกันจะถูกเขียนทับ', 'นำเข้า').then(function (ok) {
        if (!ok) return;
        var jobs = [];
        if (d.config) jobs.push(['master/config', d.config]);
        ['teachers', 'subjects', 'groups'].forEach(function (m) { if (Array.isArray(d[m])) jobs.push(['master/' + m, { items: d[m] }]); });
        Object.keys(d.sheets || {}).forEach(function (k) { if (/^[\w.~:@+-]+$/.test(k)) jobs.push(['sheets/' + k, d.sheets[k]]); });
        Object.keys(d.schedules || {}).forEach(function (k) { if (/^[\w.~:@+-]+$/.test(k)) jobs.push(['schedules/' + k, d.schedules[k]]); });
        var i = 0;
        (function step() {
          if (i >= jobs.length) { toast('นำเข้าเรียบร้อย ' + jobs.length + ' รายการ'); draft = null; renderAll(); return; }
          setStatus('busy', 'กำลังนำเข้า ' + (i + 1) + '/' + jobs.length);
          Store.write(jobs[i][0], jobs[i][1]).then(function () { i++; step(); }, writeErr);
        })();
      });
    });
  }
  $('mCancel').addEventListener('click', function () { startDraft(); renderMaster(); });
  $('mSave').addEventListener('click', function () {
    if (!draft) return;
    var jobs = MASTER.filter(function (m) { return draft.dirty[m]; }).map(function (m) {
      var v = clone(draft[m]);
      if (m === 'config') { (v.weeks || []).sort(function (a, b) { return a.no - b.no; }); return ['master/config', v]; }
      if (m === 'subjects') v = v.filter(function (s) { return s.code; }).map(function (s) { return { code: String(s.code).trim(), name: String(s.name || '').trim() }; });
      if (m === 'groups') v = v.filter(function (g) { return g.name; }).map(function (g) { return { name: String(g.name).trim(), level: g.level || 'ปวช', count: g.count === '' ? null : g.count }; });
      return ['master/' + m, { items: v }];
    });
    $('mSave').disabled = true; $('saveMsg').textContent = 'กำลังบันทึก…';
    var i = 0;
    (function step() {
      if (i >= jobs.length) { draft.dirty = {}; $('mSave').disabled = false; $('saveBar').hidden = true; toast('บันทึกข้อมูลหลักแล้ว'); return; }
      Store.write(jobs[i][0], jobs[i][1]).then(function () { draft.dirty[jobs[i][0].split('/')[1]] = false; i++; step(); }, function (e) { $('mSave').disabled = false; $('saveMsg').textContent = 'บันทึกไม่สำเร็จ'; writeErr(e); });
    })();
  });
  window.addEventListener('beforeunload', function (e) { if (dirtyAny()) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------------- go ---------------- */
  document.head.append(formStyleEl, faceStyleEl);
  applyFonts();
  renderAll();
  boot();
})();
