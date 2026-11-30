// 기록 서버(apps-script/Code.gs) 시험 — 가짜 구글 서비스(gas-mock.mjs) 위에서 돌린다.  실행:  node --test tests/*.test.mjs
import test from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { loadGas } from './gas-mock.mjs';
const CODE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps-script', 'Code.gs');
const cidOf = (k) => crypto.createHash('sha256').update(k).digest('hex').slice(0, 12);
const key = 'abcdefghjkmnpqrstuvw', cid = cidOf(key), key2 = 'zzzzefghjkmnpqrstuvw', cid2 = cidOf(key2);
const sub = (g, o) => g.post(Object.assign({ a: 'submit', c: cid, title: '웨이트 3주차', name: '김가상', sid: '0123456', m: 'p', mo: '스쿼트', score: 87, n: 10, good: 8, dur: 31.2, done: 1, d: JSON.stringify({ v: 1, faults: { depth: 2 } }) }, o));

test('제출 → 교수 목록 → 답장 → 학생 조회', () => {
  const g = loadGas(CODE); g.api.setup();
  const a = sub(g, {}); assert.equal(a.ok, true); assert.match(a.rid, /^[A-Z][A-Z2-9]{7}$/);
  sub(g, { c: cid2, name: '다른반' });
  const l = g.post({ a: 'list', k: key }); assert.equal(l.ok, true); assert.equal(l.rows.length, 1);
  assert.equal(l.rows[0].name, '김가상'); assert.equal(l.rows[0].sid, '0123456', '학번 앞자리 0 유지'); assert.equal(l.rows[0].score, 87);
  assert.equal(JSON.parse(l.rows[0].d).faults.depth, 2);
  assert.equal(g.post({ a: 'list', k: key2 }).rows.length, 1, '다른 열쇠는 자기 수업만');
  assert.equal(g.post({ a: 'list', k: 'short' }).ok, false);
  assert.equal(g.post({ a: 'reply', k: key2, rid: a.rid, text: '남의 수업' }).ok, false, '다른 수업 열쇠로는 답장 불가');
  assert.equal(g.post({ a: 'reply', k: key, rid: a.rid, text: '깊이를 조금만 더.\n잘했어요', check: '{"resp":1}' }).ok, true);
  const one = g.post({ a: 'get', rid: a.rid.toLowerCase() }); assert.equal(one.ok, true); assert.equal(one.row.reply, '깊이를 조금만 더.\n잘했어요'); assert.equal(one.row.score, 87); assert.equal(one.row.hidden, false);
  assert.equal(g.post({ a: 'list', k: key }).rows[0].check, '{"resp":1}');
  assert.equal(g.post({ a: 'get', rid: 'NOPE1234' }).ok, false);
});
test('시험: 학번당 한 번, 학생 조회에는 점수 숨김', () => {
  const g = loadGas(CODE);
  const a = sub(g, { m: 'e' }); assert.equal(a.ok, true);
  const b = sub(g, { m: 'e' }); assert.equal(b.ok, false); assert.equal(b.final, true); assert.match(b.err, /이미 제출/);
  assert.equal(sub(g, { m: 'e', sid: '7654321' }).ok, true);
  const one = g.post({ a: 'get', rid: a.rid }); assert.equal(one.row.hidden, true); assert.equal(one.row.score, null); assert.equal(one.row.d, '{}');
  assert.equal(g.post({ a: 'list', k: key }).rows.length, 2);
});
test('수식으로 읽힐 수 있는 이름은 걸러 저장', () => {
  const g = loadGas(CODE);
  const a = sub(g, { name: '=HYPERLINK("http://x","y")', sid: '+82', title: '@cmd' }); assert.equal(a.ok, true);
  const r = g.post({ a: 'list', k: key }).rows[0]; assert.ok(!/^[=+\-@]/.test(r.name)); assert.equal(r.sid, '82');
});
test('잘못된 요청은 거절', () => {
  const g = loadGas(CODE);
  assert.equal(sub(g, { c: 'abc' }).ok, false); assert.equal(sub(g, { m: 'x' }).ok, false); assert.equal(sub(g, { name: '   ' }).ok, false);
  assert.equal(g.post({ a: 'nope' }).ok, false);
  assert.equal(JSON.parse(g.api.doPost({ postData: { contents: 'not json' } }).text).ok, false);
});
test('게임 순위는 이름·시간만, 그 수업의 게임 기록만', () => {
  const g = loadGas(CODE);
  sub(g, { m: 'g', name: '가', dur: 20.5 }); sub(g, { m: 'g', name: '나', dur: 18.1 }); sub(g, { m: 'p', name: '연습' }); sub(g, { m: 'g', c: cid2, name: '다른반' });
  const r = g.post({ a: 'rank', c: cid }); assert.equal(r.rows.length, 2); assert.deepEqual(Object.keys(r.rows[0]).sort(), ['done', 'dur', 'good', 'name', 'rid', 'score']);
});
test('영상: 제출 직후 올리고, 열쇠가 맞는 교수만 본다', () => {
  const g = loadGas(CODE);
  const a = sub(g, { m: 'a' }); const data = Buffer.from('fake-video-bytes').toString('base64');
  assert.equal(g.post({ a: 'video', rid: a.rid, mime: 'text/html', data }).ok, false);
  assert.equal(g.post({ a: 'video', rid: 'NOPE1234', mime: 'video/mp4', data }).ok, false);
  assert.equal(g.post({ a: 'video', rid: a.rid, mime: 'video/webm;codecs=vp8', data }).ok, true);
  assert.equal(g.post({ a: 'list', k: key }).rows[0].video, 1);
  assert.equal(g.post({ a: 'play', k: key2, rid: a.rid }).ok, false);
  const p = g.post({ a: 'play', k: key, rid: a.rid }); assert.equal(p.ok, true); assert.equal(Buffer.from(p.data, 'base64').toString(), 'fake-video-bytes'); assert.equal(p.mime, 'video/webm');
});

test('모범 장면: 열쇠가 있는 사람만 올리고, 학생은 수업코드로 본다', () => {
  const g = loadGas(CODE); g.api.setup();
  const frames = ['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,BBBB'];
  assert.equal(g.post({ a: 'demoset', k: 'short', frames }).ok, false);
  assert.equal(g.post({ a: 'demoset', k: key, frames: ['<script>'] }).ok, false);
  assert.equal(g.post({ a: 'demoset', k: key, frames: [] }).ok, false);
  assert.equal(g.post({ a: 'demoset', k: key, title: '밴드 운동', fps: 6, frames }).ok, true);
  const d = g.post({ a: 'demoget', c: cid }); assert.equal(d.ok, true); assert.deepEqual(d.frames, frames); assert.equal(d.fps, 6);
  assert.deepEqual(g.post({ a: 'demoget', c: cid2 }).frames, [], '다른 수업에는 없음');
  assert.equal(g.post({ a: 'demoset', k: key, frames: ['data:image/jpeg;base64,CCCC'] }).ok, true);
  assert.deepEqual(g.post({ a: 'demoget', c: cid }).frames, ['data:image/jpeg;base64,CCCC'], '다시 올리면 새것으로');
});
test('게임 방: 들어온 사람이 서로 보이고, 한 명이 시작을 누르면 모두 같은 시각을 받는다', () => {
  const g = loadGas(CODE);
  const a = g.post({ a: 'room', c: cid, pid: 'aaaa1111', name: '가상1', ready: 1 });
  assert.equal(a.ok, true); assert.equal(a.players.length, 1); assert.equal(a.start, 0); assert.equal(a.round, 0);
  const b = g.post({ a: 'room', c: cid, pid: 'bbbb2222', name: '가상2' });
  assert.deepEqual(b.players.map((p) => [p.name, p.ch, p.ready]), [['가상1', 0, 1], ['가상2', 1, 0]]);
  assert.equal(g.post({ a: 'room', c: cid2, pid: 'cccc3333', name: '다른방' }).players.length, 1, '다른 링크는 다른 방');
  const s1 = g.post({ a: 'start', c: cid, pid: 'bbbb2222' }); assert.equal(s1.ok, true); assert.equal(s1.round, 1); assert.ok(s1.start - s1.now >= 5000 && s1.start - s1.now <= 7000);
  const s2 = g.post({ a: 'start', c: cid, pid: 'aaaa1111' }); assert.equal(s2.round, 1, '동시에 눌러도 한 판'); assert.equal(s2.start, s1.start);
  const a2 = g.post({ a: 'room', c: cid, pid: 'aaaa1111', name: '가상1', round: 1, n: 3, good: 2 });
  assert.equal(a2.start, s1.start); assert.equal(a2.round, 1); assert.equal(a2.players.find((p) => p.pid === 'aaaa1111').good, 2);
  assert.equal(g.post({ a: 'room', c: 'bad', pid: 'x' }).ok, false);
  assert.equal((g.sheets['기록'] || { data: [] }).data.length, 0, '방 정보는 시트에 쓰지 않음');
});
