// Code.gs 를 가짜 구글 서비스 위에서 그대로 돌리는 시험용 서버 (실제 구글과 같은 302 → 200 응답 흐름)
import fs from 'node:fs'; import crypto from 'node:crypto'; import http from 'node:http';
const signed = (buf) => Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
const unsigned = (arr) => Buffer.from(arr.map((b) => (b + 256) % 256));
export function loadGas(codePath) {
  const sheets = {}, files = {}, props = {}, cache = {}; let seq = 1;
  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    setNumberFormat(f) { if (f === '@') for (let i = 0; i < this.nc; i++) this.sh.text.add(this.c + i); return this; }
    setFontWeight() { return this; }
    setValues(v) { for (let i = 0; i < this.nr; i++) { while (this.sh.data.length < this.r + i) this.sh.data.push([]); for (let j = 0; j < this.nc; j++) this.sh.data[this.r - 1 + i][this.c - 1 + j] = this.sh.coerce(v[i][j], this.c + j); } return this; }
    setValue(v) { return this.setValues([[v]]); }
    getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = this.sh.data[this.r - 1 + i] || []; const a = []; for (let j = 0; j < this.nc; j++) a.push(row[this.c - 1 + j] === undefined ? '' : row[this.c - 1 + j]); o.push(a); } return o; }
  }
  class Sheet {
    constructor(name) { this.name = name; this.data = []; this.text = new Set(); }
    // 실제 시트처럼: 글자 서식이 아닌 칸에 숫자 모양 글자가 들어오면 숫자로 바꾼다
    coerce(v, col) { if (typeof v === 'string' && !this.text.has(col) && v.trim() !== '' && !isNaN(Number(v))) return Number(v); if (typeof v === 'string' && /^=/.test(v)) throw new Error('수식이 들어감: ' + v); return v; }
    getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
    appendRow(row) { this.data.push(row.map((v, i) => this.coerce(v, i + 1))); }
    getLastRow() { return this.data.length; } getMaxRows() { return 1000; } setFrozenRows() {} hideColumns() {}
  }
  const G = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => (sheets[n] = new Sheet(n)) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ text: s, setMimeType() { return this; } }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (a, v) => signed(crypto.createHash('sha256').update(String(v), 'utf8').digest()),
      base64Decode: (s) => signed(Buffer.from(s, 'base64')), base64Encode: (arr) => unsigned(arr).toString('base64'),
      newBlob: (bytes, mime, name) => ({ bytes, mime, name, getBytes: () => bytes, getContentType: () => mime }),
    },
    CacheService: { getScriptCache: () => ({
      get: (k) => (cache[k] && cache[k].exp > Date.now() ? cache[k].v : null),
      put: (k, v, ttl) => { if (typeof v !== 'string') throw new Error('캐시에는 글자만'); if (v.length > 100000) throw new Error('캐시 값이 너무 큼'); cache[k] = { v, exp: Date.now() + (ttl || 600) * 1000 }; },
      getAll: (keys) => { const o = {}; keys.forEach((k) => { if (cache[k] && cache[k].exp > Date.now()) o[k] = cache[k].v; }); return o; },
      remove: (k) => { delete cache[k]; },
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    DriveApp: {
      createFolder: (name) => { const id = 'folder' + seq++; files[id] = { name, getId: () => id, createFile: (a, content, mime) => { const blob = typeof a === 'string' ? { name: a, text: content, mime, getDataAsString: () => content, getBytes: () => signed(Buffer.from(content, 'utf8')), getContentType: () => mime } : a; const fid = 'file' + seq++; files[fid] = { getId: () => fid, getBlob: () => blob, name: blob.name }; return files[fid]; } }; return files[id]; },
      getFolderById: (id) => { if (!files[id]) throw new Error('no folder'); return files[id]; }, getFileById: (id) => { if (!files[id]) throw new Error('no file'); return files[id]; },
    },
    Logger: { log() {} },
  };
  const code = fs.readFileSync(codePath, 'utf8');
  const api = new Function(...Object.keys(G), code + '\nreturn { doGet, doPost, setup };')(...Object.values(G));
  return { api, sheets, files, cache, post: (obj) => JSON.parse(api.doPost({ postData: { contents: JSON.stringify(obj) } }).text) };
}
if (process.argv[1] && process.argv[1].endsWith('gas-mock.mjs') && process.argv[2] === 'serve') {
  const gas = loadGas(process.argv[3]); const port = +process.argv[4] || 8766; const pending = new Map(); let n = 0;
  http.createServer((req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*' };
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/dump') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ rows: (gas.sheets['기록'] || { data: [] }).data, files: Object.keys(gas.files) })); return; }
    if (u.pathname === '/echo') { const out = pending.get(u.searchParams.get('id')); pending.delete(u.searchParams.get('id')); res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' }); res.end(out || '{}'); return; }
    if (req.method === 'POST') { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => { let out; try { out = gas.api.doPost({ postData: { contents: Buffer.concat(chunks).toString('utf8') } }).text; } catch (e) { out = JSON.stringify({ ok: false, err: 'mock:' + e.message }); } const id = String(++n); pending.set(id, out); res.writeHead(302, { ...cors, Location: `http://127.0.0.1:${port}/echo?id=${id}` }); res.end(); }); return; }
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(gas.api.doGet().text);
  }).listen(port, '127.0.0.1', () => console.log('gas mock on', port));
}
