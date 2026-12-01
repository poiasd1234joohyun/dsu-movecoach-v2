/**
 * DSU 무브코치 — 기록 서버 (Google Apps Script)
 *
 * 구글 스프레드시트에 붙여 쓰는 스크립트입니다. 학생이 낸 결과를 '기록' 시트에 한 줄씩 쌓고,
 * 교수용 주소(열쇠)를 가진 사람에게만 그 수업의 기록을 돌려줍니다.
 * 그 밖에 학생 화면에 보여 줄 모범 장면(사진 몇 장)을 보관하고, 게임의 동시 시작을 맞춥니다.
 * 설치 방법은 README.md 의 "구글 시트 연결"을 보세요.
 *
 * 외부 AI는 호출하지 않습니다(토큰 0).
 */

const SHEET_NAME = '기록';
const HEAD = ['시각', '수업코드', '접수번호', '수업', '이름', '학번', '방식', '동작', '점수', '횟수', '정확', '시간(초)', '완료', '상세', '답장', '답장시각', '체크', '영상'];
const COL = {};
HEAD.forEach(function (h, i) { COL[h] = i; });
const TEXT_COLS = ['수업코드', '접수번호', '수업', '이름', '학번', '방식', '동작', '상세', '답장', '체크', '영상'];
const DEMO_SHEET = '모범';
const DEMO_HEAD = ['수업코드', '파일', '시각', '수업'];
const VIDEO_FOLDER = 'DSU 무브코치 영상';
const MAX_VIDEO_BYTES = 10 * 1024 * 1024;
const VIDEO_MIME = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };

/** 처음 한 번, 편집기에서 직접 실행하세요. 권한을 승인하고 '기록' 시트를 만듭니다. */
function setup() {
  sheet_();
  demoSheet_();
  folder_();
  CacheService.getScriptCache().put('setup', '1', 60);
  Logger.log('준비 완료. 이제 [배포] → [새 배포] → [웹 앱]으로 배포하세요.');
}

/** 브라우저로 주소를 직접 열었을 때 보이는 확인용 응답 */
function doGet() {
  return out_({ ok: true, v: 1, msg: 'DSU 무브코치 기록 서버가 동작 중입니다.' });
}

function doPost(e) {
  let p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, err: '요청을 읽지 못했습니다.' }); }
  let res;
  try {
    switch (p && p.a) {
      case 'ping': res = { ok: true, v: 2 }; break;
      case 'submit': res = submit_(p); break;       // 학생: 결과 제출
      case 'video': res = saveVideo_(p); break;     // 학생: 제출한 기록에 영상 붙이기
      case 'get': res = getOne_(p); break;          // 학생: 접수번호로 내 결과·답장 보기
      case 'rank': res = rank_(p); break;           // 게임 순위 (이름·시간만)
      case 'demoget': res = demoGet_(p); break;     // 학생: 모범 장면 보기
      case 'room': res = room_(p); break;           // 게임: 대기실·진행 상황 주고받기
      case 'start': res = start_(p); break;         // 게임: 모두 동시에 시작
      case 'say': res = say_(p); break;             // 게임: 대기실에서 한마디
      case 'demoset': res = demoSet_(p); break;     // 교수: 모범 장면 올리기
      case 'list': res = list_(p); break;           // 교수: 내 수업 기록 전체
      case 'reply': res = reply_(p); break;         // 교수: 답장·체크 저장
      case 'play': res = playVideo_(p); break;      // 교수: 제출 영상 보기
      default: res = { ok: false, err: '알 수 없는 요청입니다.' };
    }
  } catch (err) {
    res = { ok: false, err: String((err && err.message) || err) };
  }
  return out_(res);
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ── 시트 ─────────────────────────────────────────────────────
function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    TEXT_COLS.forEach(function (h) { sh.getRange(1, COL[h] + 1, sh.getMaxRows(), 1).setNumberFormat('@'); });   // 학번 앞자리 0, 접수번호가 숫자로 바뀌지 않게
    sh.getRange(1, 1, sh.getMaxRows(), 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
    sh.hideColumns(COL['상세'] + 1);
  }
  return sh;
}
function rows_() {
  const sh = sheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEAD.length).getValues();
}
function findRow_(rid) {
  const rows = rows_();
  for (let i = 0; i < rows.length; i++) if (String(rows[i][COL['접수번호']]) === rid) return { i: i + 2, row: rows[i] };
  return null;
}
/** 이름 같은 글자 칸: 길이를 자르고, 수식으로 읽힐 수 있는 첫 글자(= + - @)를 뗀다 */
function clean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/^[=+\-@\s]+/, '').slice(0, max);
}
function multi_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').replace(/^[=+\-@\s]+/, '').slice(0, max);
}
function num_(v, lo, hi) {
  const n = Number(v);
  return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : 0;
}
function iso_(v) {
  return v instanceof Date ? v.toISOString() : String(v || '');
}

// ── 열쇠 ─────────────────────────────────────────────────────
/** 교수용 열쇠 → 수업코드 (SHA-256 앞 12자리). 웹 화면도 같은 계산을 한다 */
function cid_(key) {
  key = String(key || '');
  if (key.length < 12 || key.length > 64) throw new Error('현황판 주소가 올바르지 않습니다.');
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('').slice(0, 12);
}
function newRid_() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ', B = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = A.charAt(Math.floor(Math.random() * A.length));
  for (let i = 0; i < 7; i++) s += B.charAt(Math.floor(Math.random() * B.length));
  return s;
}

// ── 학생 ─────────────────────────────────────────────────────
function submit_(p) {
  const cid = String(p.c || '').replace(/[^a-z0-9]/g, '');
  const mode = String(p.m || '');
  const name = clean_(p.name, 40);
  if (cid.length !== 12) return { ok: false, final: true, err: '수업 링크가 올바르지 않습니다.' };
  if (['p', 'a', 'e', 'g'].indexOf(mode) < 0) return { ok: false, final: true, err: '방식이 올바르지 않습니다.' };
  if (!name) return { ok: false, final: true, err: '이름이 비어 있습니다.' };
  const sid = clean_(p.sid, 30);
  let detail = String(p.d || '{}');
  if (detail.length > 40000 || detail.charAt(0) !== '{') detail = '{}';
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (mode === 'e' && sid) {                       // 시험은 학번당 한 번만 받는다
      const rows = rows_();
      for (let i = 0; i < rows.length; i++) {
        if (String(rows[i][COL['수업코드']]) === cid && String(rows[i][COL['방식']]) === 'e' && String(rows[i][COL['학번']]) === sid) {
          return { ok: false, final: true, err: '이 학번으로 이미 제출한 기록이 있습니다. 접수번호 ' + rows[i][COL['접수번호']] };
        }
      }
    }
    const rid = newRid_();
    const row = new Array(HEAD.length).fill('');
    row[COL['시각']] = new Date();
    row[COL['수업코드']] = cid;
    row[COL['접수번호']] = rid;
    row[COL['수업']] = clean_(p.title, 80);
    row[COL['이름']] = name;
    row[COL['학번']] = sid;
    row[COL['방식']] = mode;
    row[COL['동작']] = clean_(p.mo, 60);
    row[COL['점수']] = num_(p.score, 0, 100);
    row[COL['횟수']] = num_(p.n, 0, 100000);
    row[COL['정확']] = num_(p.good, 0, 100000);
    row[COL['시간(초)']] = num_(p.dur, 0, 100000);
    row[COL['완료']] = p.done ? 1 : 0;
    row[COL['상세']] = detail;
    sheet_().appendRow(row);
    return { ok: true, rid: rid };
  } finally {
    lock.releaseLock();
  }
}

function getOne_(p) {
  const rid = String(p.rid || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const f = rid ? findRow_(rid) : null;
  if (!f) return { ok: false, err: '이 접수번호의 기록을 찾지 못했습니다.' };
  const r = f.row, hidden = String(r[COL['방식']]) === 'e';        // 시험은 학생에게 점수를 돌려주지 않는다
  return {
    ok: true,
    row: {
      title: String(r[COL['수업']]), name: String(r[COL['이름']]), m: String(r[COL['방식']]), mo: String(r[COL['동작']]), ts: iso_(r[COL['시각']]),
      hidden: hidden, reply: String(r[COL['답장']] || ''),
      score: hidden ? null : r[COL['점수']], n: hidden ? null : r[COL['횟수']], good: hidden ? null : r[COL['정확']], dur: hidden ? null : r[COL['시간(초)']],
      d: hidden ? '{}' : String(r[COL['상세']] || '{}'),
    },
  };
}

function rank_(p) {
  const cid = String(p.c || '').replace(/[^a-z0-9]/g, '');
  const rows = rows_().filter(function (r) { return String(r[COL['수업코드']]) === cid && String(r[COL['방식']]) === 'g'; });
  return {
    ok: true,
    rows: rows.slice(-300).map(function (r) {
      return { rid: String(r[COL['접수번호']]), name: String(r[COL['이름']]), dur: Number(r[COL['시간(초)']]), score: Number(r[COL['점수']]), good: Number(r[COL['정확']]), done: Number(r[COL['완료']]) ? 1 : 0 };
    }),
  };
}

function saveVideo_(p) {
  const rid = String(p.rid || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const mime = String(p.mime || '').split(';')[0];
  if (!VIDEO_MIME[mime]) return { ok: false, final: true, err: '영상 형식을 받을 수 없습니다.' };
  const f = rid ? findRow_(rid) : null;
  if (!f) return { ok: false, final: true, err: '기록을 찾지 못했습니다.' };
  if (f.row[COL['영상']]) return { ok: true, dup: true };
  const ts = f.row[COL['시각']];
  if (ts instanceof Date && Date.now() - ts.getTime() > 30 * 60 * 1000) return { ok: false, final: true, err: '영상을 올릴 수 있는 시간이 지났습니다.' };   // 제출 직후에만 받는다
  const bytes = Utilities.base64Decode(String(p.data || ''));
  if (!bytes.length || bytes.length > MAX_VIDEO_BYTES) return { ok: false, final: true, err: '영상이 너무 큽니다.' };
  const name = [f.row[COL['수업코드']], rid, clean_(f.row[COL['이름']], 20)].join('_') + '.' + VIDEO_MIME[mime];
  const file = folder_().createFile(Utilities.newBlob(bytes, mime, name));
  sheet_().getRange(f.i, COL['영상'] + 1).setValue(file.getId());
  return { ok: true };
}

function folder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('videoFolder');
  if (id) { try { return DriveApp.getFolderById(id); } catch (err) { /* 지워졌으면 새로 만든다 */ } }
  const folder = DriveApp.createFolder(VIDEO_FOLDER);
  props.setProperty('videoFolder', folder.getId());
  return folder;
}

// ── 모범 장면 ────────────────────────────────────────────────
// 모범 영상 자체는 올리지 않는다. 학생 화면에 보여 줄 작은 사진 몇 장만 드라이브에 둔다.
function demoSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(DEMO_SHEET);
  if (!sh) {
    sh = ss.insertSheet(DEMO_SHEET);
    sh.getRange(1, 1, 1, DEMO_HEAD.length).setValues([DEMO_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    [1, 2, 4].forEach(function (c) { sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@'); });
  }
  return sh;
}
function demoSet_(p) {
  const cid = cid_(p.k);
  const frames = Array.isArray(p.frames) ? p.frames.slice(0, 16) : [];
  let total = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (typeof f !== 'string' || f.indexOf('data:image/jpeg;base64,') !== 0 || f.length > 90000) return { ok: false, final: true, err: '모범 장면 형식이 올바르지 않습니다.' };
    total += f.length;
  }
  if (!frames.length || total > 700000) return { ok: false, final: true, err: '모범 장면이 없거나 너무 큽니다.' };
  const body = JSON.stringify({ fps: num_(p.fps, 1, 30) || 6, frames: frames });
  const file = folder_().createFile('모범_' + cid + '.json', body, 'application/json');
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { demoSheet_().appendRow([cid, file.getId(), new Date(), clean_(p.title, 80)]); } finally { lock.releaseLock(); }
  return { ok: true };
}
function demoGet_(p) {
  const cid = String(p.c || '').replace(/[^a-z0-9]/g, '');
  const sh = demoSheet_(), last = sh.getLastRow();
  if (cid.length !== 12 || last < 2) return { ok: true, frames: [] };
  const rows = sh.getRange(2, 1, last - 1, 2).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][0]) !== cid) continue;
    try {
      const o = JSON.parse(DriveApp.getFileById(String(rows[i][1])).getBlob().getDataAsString());
      return { ok: true, fps: o.fps, frames: o.frames };
    } catch (err) { return { ok: true, frames: [] }; }
  }
  return { ok: true, frames: [] };
}

// ── 게임 방 ──────────────────────────────────────────────────
// 같은 링크에 들어온 사람들의 이름·캐릭터·진행 횟수를 잠깐(90초) 기억해 서로 보여 주고, 시작 시각을 맞춘다.
// 대기실에서 나눈 말은 최근 30개만 1시간 동안 기억한다. 방 정보와 대화는 시트에 쓰지 않는다.
const START_DELAY_MS = 10000;                           // [게임 시작]을 누른 뒤 실제로 시작하기까지 (폰에서 물러설 시간)
const AV_KINDS = { m: 1, f: 1, t: 1 };                  // 캐릭터: 남학생, 여학생, 교수자
function roomIds_(p) {
  const cid = String(p.c || '').replace(/[^a-z0-9]/g, '');
  const pid = String(p.pid || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
  if (cid.length !== 12 || pid.length < 4) throw new Error('게임 방 정보가 올바르지 않습니다.');
  return { pid: pid, base: 'g:' + cid + ':' };
}
function room_(p) {
  const id = roomIds_(p), cache = CacheService.getScriptCache();
  let idx = JSON.parse(cache.get(id.base + 'idx') || '[]');
  if (idx.indexOf(id.pid) < 0) {                       // 처음 들어온 사람만 명단에 올린다 (이때만 잠금)
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      idx = JSON.parse(cache.get(id.base + 'idx') || '[]');
      if (idx.indexOf(id.pid) < 0) { idx.push(id.pid); if (idx.length > 60) idx = idx.slice(-60); cache.put(id.base + 'idx', JSON.stringify(idx), 21600); }
    } finally { lock.releaseLock(); }
  }
  const me = { name: clean_(p.name, 20), av: AV_KINDS[p.av] ? p.av : 'm', n: num_(p.n, 0, 9999), good: num_(p.good, 0, 9999), ready: p.ready ? 1 : 0, fin: num_(p.fin, 0, 9999), round: num_(p.round, 0, 1e9) };
  cache.put(id.base + 'p:' + id.pid, JSON.stringify(me), 90);
  const got = cache.getAll(idx.map(function (x) { return id.base + 'p:' + x; }).concat([id.base + 'st', id.base + 'chat']));
  const st = got[id.base + 'st'] ? JSON.parse(got[id.base + 'st']) : { round: 0, start: 0 };
  const players = [];
  idx.forEach(function (x, i) {
    const v = got[id.base + 'p:' + x];
    if (!v) return;                                    // 90초 동안 소식이 없으면 나간 것으로 본다
    const o = JSON.parse(v);
    players.push({ pid: x, ch: i, name: o.name, av: o.av || 'm', n: o.n, good: o.good, ready: o.ready, fin: o.fin, round: o.round });
  });
  const since = num_(p.cs, 0, 1e12);                    // 이 사람이 이미 본 마지막 말의 번호
  const chat = (got[id.base + 'chat'] ? JSON.parse(got[id.base + 'chat']) : []).filter(function (m) { return m.i > since; });
  return { ok: true, now: Date.now(), round: st.round, start: st.start, players: players, chat: chat };
}
/** 대기실에서 한마디. 말한 사람의 캐릭터 머리 위에 말풍선으로 뜬다 */
function say_(p) {
  const id = roomIds_(p), cache = CacheService.getScriptCache();
  const text = String(p.text == null ? '' : p.text).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!text) throw new Error('보낼 말이 없습니다.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const now = Date.now();
    let chat = JSON.parse(cache.get(id.base + 'chat') || '[]');
    for (let i = chat.length - 1; i >= 0; i--) {
      if (chat[i].p === id.pid) { if (now - chat[i].t < 700) throw new Error('조금 천천히 보내 주세요.'); break; }
    }
    const m = { i: (chat.length ? chat[chat.length - 1].i : 0) + 1, p: id.pid, n: clean_(p.name, 20), a: AV_KINDS[p.av] ? p.av : 'm', x: text, t: now };
    chat.push(m);
    if (chat.length > 30) chat = chat.slice(-30);
    cache.put(id.base + 'chat', JSON.stringify(chat), 3600);
    return { ok: true, now: now, i: m.i };
  } finally { lock.releaseLock(); }
}
function start_(p) {
  const id = roomIds_(p), cache = CacheService.getScriptCache();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const now = Date.now();
    let st = JSON.parse(cache.get(id.base + 'st') || '{"round":0,"start":0}');
    if (st.start && now < st.start + 8000) return { ok: true, now: now, round: st.round, start: st.start };   // 방금 다른 사람이 눌렀다 (같은 판으로 본다)
    st = { round: (st.round || 0) + 1, start: now + START_DELAY_MS };                                        // 10초 뒤에 모두 함께 시작
    cache.put(id.base + 'st', JSON.stringify(st), 21600);
    return { ok: true, now: now, round: st.round, start: st.start };
  } finally { lock.releaseLock(); }
}

// ── 교수 ─────────────────────────────────────────────────────
function list_(p) {
  const cid = cid_(p.k);
  const rows = rows_().filter(function (r) { return String(r[COL['수업코드']]) === cid; });
  return {
    ok: true,
    rows: rows.map(function (r) {
      return {
        rid: String(r[COL['접수번호']]), ts: iso_(r[COL['시각']]), name: String(r[COL['이름']]), sid: String(r[COL['학번']]), m: String(r[COL['방식']]), mo: String(r[COL['동작']]),
        score: r[COL['점수']], n: r[COL['횟수']], good: r[COL['정확']], dur: r[COL['시간(초)']], done: Number(r[COL['완료']]) ? 1 : 0,
        d: String(r[COL['상세']] || '{}'), reply: String(r[COL['답장']] || ''), check: String(r[COL['체크']] || ''), video: r[COL['영상']] ? 1 : 0,
      };
    }),
  };
}

/** 열쇠가 그 기록의 수업과 맞는지 확인하고 줄을 돌려준다 */
function owned_(p) {
  const cid = cid_(p.k);
  const rid = String(p.rid || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const f = rid ? findRow_(rid) : null;
  if (!f || String(f.row[COL['수업코드']]) !== cid) throw new Error('이 수업의 기록이 아닙니다.');
  return f;
}

function reply_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const f = owned_(p);
    let check = String(p.check || '');
    if (check.length > 600 || (check && check.charAt(0) !== '{')) check = '';
    sheet_().getRange(f.i, COL['답장'] + 1, 1, 3).setValues([[multi_(p.text, 1500), new Date(), check]]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function playVideo_(p) {
  const f = owned_(p);
  const id = String(f.row[COL['영상']] || '');
  if (!id) return { ok: false, err: '제출한 영상이 없습니다.' };
  const blob = DriveApp.getFileById(id).getBlob();
  return { ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}
