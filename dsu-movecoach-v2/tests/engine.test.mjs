// 판정 엔진 시험.  실행:  node --test tests/*.test.mjs
// index.html 안의 /* ENGINE-START */ ~ /* ENGINE-END */ 구간만 잘라 와서 시험한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(process.env.MC_SRC || path.join(here, '..', 'index.html'), 'utf8');
const m = html.match(/\/\* ENGINE-START[\s\S]*?\/\* ENGINE-END \*\//);
assert.ok(m, 'index.html 에서 ENGINE 구간을 찾지 못함');
const MC = new Function(m[0] + '\nreturn MC;')();

const FPS = 20;
const ALL = ['knee', 'kneeL', 'kneeR', 'hip', 'hipL', 'hipR', 'elbow', 'elbowL', 'elbowR', 'shoulder', 'shoulderL', 'shoulderR', 'line', 'lineL', 'lineR', 'lean', 'kneeGap', 'sag', 'armDrop', 'armTilt', 'shY'];
/** 값 묶음 V 로 한 프레임을 만든다 (신뢰도는 모두 1) */
const frame = (V) => {
  const C = {}; ALL.forEach((k) => { C[k] = 1; });
  return { V: Object.assign({ knee: 165, hip: 172, elbow: 160, shoulder: 20, line: 172, lean: 4, kneeGap: 1.1, sag: 0, armDrop: 1, armTilt: 5, shY: 0.3, torso2: 0.25, handsUp: 0 }, V), C, G: { sh: 1, el: 1, wr: 1, hip: 1, kn: 1, an: 1 } };
};
/** 부드러운 왕복(쉬는 값 ↔ 깊은 값) 한 번. dur 초 */
const wave = (rest, deep, dur) => Array.from({ length: Math.round(dur * FPS) }, (_, i) => rest + (deep - rest) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (dur * FPS))));
const hold = (v, sec) => Array(Math.round(sec * FPS)).fill(v);
function play(def, opt, values, mk) {
  const r = MC.createRunner(def, opt); const ev = []; let t = 0;
  for (const v of values) { ev.push(...r.push(t, frame(mk(v, t)))); t += 1 / FPS; }
  return { r, ev, reps: ev.filter((e) => e.type === 'rep'), cues: ev.filter((e) => e.type === 'cue') };
}
const SQ = MC.MOTIONS.squat;

test('스쿼트: 기준에 맞는 3회는 모두 정확', () => {
  const seq = [...hold(165, 1), ...wave(165, 85, 2.4), ...hold(165, .5), ...wave(165, 90, 2.4), ...hold(165, .5), ...wave(165, 95, 2.4), ...hold(165, 1)];
  const { r, reps } = play(SQ, { target: 3 }, seq, (v) => ({ knee: v, lean: 4 + (165 - v) * 0.3 }));
  assert.equal(reps.length, 3);
  assert.ok(reps.every((e) => e.ok));
  assert.ok(Math.abs(reps[0].rec.v - 85) <= 4, '최저 각도 ' + reps[0].rec.v);
  const res = r.result();
  assert.equal(res.score, 100); assert.equal(r.done, true);
});

test('스쿼트: 얕게 앉으면 "깊이 부족"과 교정 문구', () => {
  const { reps } = play(SQ, { target: 5 }, [...hold(165, 1), ...wave(165, 120, 2.4), ...hold(165, 1)], (v) => ({ knee: v }));
  assert.equal(reps.length, 1);
  assert.deepEqual(reps[0].flags, ['depth']);
  assert.equal(reps[0].cue, '더 깊이 앉으세요');
  assert.ok(reps[0].rec.s < 100 && reps[0].rec.s >= 60);
});

test('스쿼트: 상체를 많이 숙이면 그 자리에서 교정', () => {
  const { reps, cues } = play(SQ, { target: 5 }, [...hold(165, 1), ...wave(165, 88, 2.4), ...hold(165, 1)], (v) => ({ knee: v, lean: 4 + (165 - v) * 0.85 }));
  assert.ok(cues.some((c) => c.key === 'lean' && c.text === '상체를 세우세요'));
  assert.ok(reps[0].flags.includes('lean'));
});

test('스쿼트: 무릎이 모이면 표시 (정면에서만)', () => {
  const { reps } = play(SQ, { target: 5 }, [...hold(165, 1), ...wave(165, 88, 2.4), ...hold(165, 1)], (v) => ({ knee: v, kneeGap: v < 120 ? 0.6 : 1.0 }));
  assert.ok(reps[0].flags.includes('valgus'));
});

test('스쿼트: 너무 빠른 반복은 "너무 빠름"', () => {
  const { reps } = play(SQ, { target: 5 }, [...hold(165, 1), ...wave(165, 88, 0.9), ...hold(165, 1)], (v) => ({ knee: v }));
  assert.equal(reps.length, 1);
  assert.ok(reps[0].flags.includes('fast'));
});

test('스쿼트: 다 일어서지 않고 이어 가면 "덜 일어섬"으로 세고 다음 반복 시작', () => {
  const seq = [...hold(165, 1), ...wave(165, 85, 2.4).slice(0, 24), ...wave(85, 125, 2.0), ...wave(165, 85, 2.4).slice(24), ...hold(165, 1)];   // 165→85→125→85→165
  const { reps } = play(SQ, { target: 5 }, seq, (v) => ({ knee: v }));
  assert.equal(reps.length, 2);
  assert.ok(reps[0].flags.includes('lock'));
});

test('스쿼트: 서서 조금 흔들리는 것은 세지 않음', () => {
  const seq = Array.from({ length: 200 }, (_, i) => 163 + 6 * Math.sin(i / 3));
  const { reps } = play(SQ, { target: 5 }, seq, (v) => ({ knee: v }));
  assert.equal(reps.length, 0);
});

test('스쿼트: 서 있는 각도가 사람마다 달라도(150°) 센다', () => {
  const seq = [...hold(150, 2), ...wave(150, 85, 2.4), ...hold(150, 1), ...wave(150, 85, 2.4), ...hold(150, 1)];
  const { reps } = play(SQ, { target: 5 }, seq, (v) => ({ knee: v }));
  assert.equal(reps.length, 2);
  assert.ok(reps.every((e) => e.ok));
});

test('스쿼트: "시작" 때 이미 앉는 중이던 반복은 세지 않고, 일어선 뒤부터 센다', () => {
  const seq = [...wave(165, 85, 2.4).slice(20), ...hold(165, .6), ...wave(165, 85, 2.4), ...hold(165, 1)];     // 중간(앉은 상태)에서 시작
  const { reps } = play(SQ, { target: 5 }, seq, (v) => ({ knee: v }));
  assert.equal(reps.length, 1);
  assert.ok(reps[0].ok, JSON.stringify(reps[0].flags));
});

test('게임 방식: 정확한 반복만 목표에 든다', () => {
  const seq = [...hold(165, 1), ...wave(165, 125, 2.4), ...hold(165, .5), ...wave(165, 85, 2.4), ...hold(165, .5), ...wave(165, 85, 2.4), ...hold(165, 1)];
  const { r, reps } = play(SQ, { target: 2, goodOnly: true }, seq, (v) => ({ knee: v }));
  assert.equal(reps.length, 3); assert.equal(r.state.good, 2); assert.equal(r.done, true);
});

test('푸시업: 엎드린 자세에서만 세고, 몸통이 무너지면 방향에 맞는 문구', () => {
  const P = MC.MOTIONS.pushup;
  const seq = [...hold(160, 1), ...wave(160, 90, 2), ...hold(160, 1)];
  const standing = play(P, { target: 5 }, seq, (v) => ({ elbow: v, lean: 5 }));
  assert.equal(standing.reps.length, 0, '서서 팔만 굽힌 것은 세지 않음');
  const good = play(P, { target: 5 }, seq, (v) => ({ elbow: v, lean: 80, line: 170 }));
  assert.equal(good.reps.length, 1); assert.ok(good.reps[0].ok);
  const sag = play(P, { target: 5 }, seq, (v) => ({ elbow: v, lean: 80, line: 138, sag: 0.1 }));
  assert.ok(sag.reps[0].flags.includes('line'));
  assert.ok(sag.cues.some((c) => c.text === '엉덩이를 올리세요'));
  const pike = play(P, { target: 5 }, seq, (v) => ({ elbow: v, lean: 80, line: 138, sag: -0.1 }));
  assert.ok(pike.cues.some((c) => c.text === '엉덩이를 내리세요'));
});

test('플랭크: 바른 자세로 버틴 시간만 쌓인다', () => {
  const P = MC.MOTIONS.plank;
  const seq = [...hold(0, 1), ...hold(1, 6), ...hold(2, 3), ...hold(1, 5)];       // 0 서 있음, 1 바른 자세, 2 엉덩이 처짐
  const { r, ev, cues } = play(P, { target: 10 }, seq, (v) => (v === 0 ? { lean: 5, line: 175 } : v === 1 ? { lean: 80, line: 172 } : { lean: 80, line: 140, sag: 0.12 }));
  assert.ok(ev.some((e) => e.type === 'start'));
  assert.ok(cues.some((c) => c.text === '엉덩이를 올리세요'));
  const res = r.result();
  assert.ok(res.n >= 9.8 && res.n <= 10.2, '유지 시간 ' + res.n);
  assert.equal(r.done, true);
  assert.ok(res.score > 70 && res.score < 85, '점수 ' + res.score);          // 10초 유지에 13초쯤 걸림
});

test('가슴압박: 분당 110회로 30회 누르면 통과', () => {
  const P = MC.MOTIONS.compress; const r = MC.createRunner(P, { target: 30 }); const ev = [];
  const f = 110 / 60;
  for (let i = 0; i < 25 * FPS && !r.done; i++) { const t = i / FPS; ev.push(...r.push(t, frame({ shY: 0.3 + 0.012 * Math.sin(2 * Math.PI * f * t), torso2: 0.25, armDrop: 0.9, elbow: 168, armTilt: 8 }))); }
  const res = r.result();
  assert.equal(res.n, 30);
  assert.ok(Math.abs(res.extra.rate - 110) <= 6, '속도 ' + res.extra.rate);
  assert.ok(res.score >= 90, '점수 ' + res.score);
});

test('가슴압박: 느리고 팔꿈치가 굽으면 문구와 감점', () => {
  const P = MC.MOTIONS.compress; const r = MC.createRunner(P, { target: 30 }); const ev = [];
  const f = 80 / 60;
  for (let i = 0; i < 40 * FPS && !r.done; i++) { const t = i / FPS; ev.push(...r.push(t, frame({ shY: 0.3 + 0.012 * Math.sin(2 * Math.PI * f * t), torso2: 0.25, armDrop: 0.9, elbow: 130, armTilt: 8 }))); }
  const res = r.result(); const cues = ev.filter((e) => e.type === 'cue').map((e) => e.text);
  assert.ok(cues.includes('팔꿈치를 펴세요'));
  assert.ok(Math.abs(res.extra.rate - 80) <= 6);
  assert.ok(res.score <= 30, '점수 ' + res.score);
  assert.ok(res.faults.slow > 0 && res.faults.elbow > 0);
});

test('가슴압박: 가만히 있을 때의 떨림은 세지 않음', () => {
  const P = MC.MOTIONS.compress; const r = MC.createRunner(P, { target: 30 });
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (let i = 0; i < 10 * FPS; i++) r.push(i / FPS, frame({ shY: 0.3 + 0.002 * rnd(), torso2: 0.25, armDrop: 0.9 }));
  assert.equal(r.state.count, 0);
});

const oneArm = (v) => ({ shoulderR: v, shoulderL: 20, shoulder: (v + 20) / 2, elbowR: 172, elbowL: 170, elbow: 171, kneeL: 170, kneeR: 170, hipL: 172, hipR: 172 });
function learnOneArm() {
  const samples = []; let t = 0;
  const seq = [...hold(20, .6), ...wave(20, 150, 3), ...hold(20, .4), ...wave(20, 150, 3), ...hold(20, .6)];
  for (const v of seq) { const F = frame(oneArm(v)); samples.push({ t, V: F.V, C: F.C, n: pose13() }); t += 0.1; }
  return MC.learn(samples, {});
}
test('모범에서 기준 만들기: 한쪽 팔 들기 → 그 기준으로 따라 하기', () => {
  const L = learnOneArm();
  assert.ok(!L.error, L.error);
  assert.equal(L.def.kind, 'rep');
  assert.equal(L.def.pri.j, 'shoulderR', '왼팔이 보이는데 안 움직였으므로 오른팔로 정함');
  assert.equal(L.info.reps, 2);
  assert.ok(Math.abs(L.def.pri.ref - 150) <= 4);
  assert.ok(L.info.clip && L.info.clip.t1 > L.info.clip.t0, '대표 한 번의 구간');
  assert.ok(L.def.demo.length >= 2 && L.def.demo.length <= 6, '모범 그림 장면 수 ' + L.def.demo.length);
  const packed = JSON.parse(JSON.stringify(MC.packDef(L.def)));
  assert.ok(packed.d.every((x) => x.length === 26), '한 장면 26글자');
  const def = MC.unpackDef(packed);
  assert.equal(def.pri.j, 'shoulderR'); assert.equal(def.demo.length, L.def.demo.length); assert.equal(def.demo[0].length, 13);
  assert.ok(def.demo[0].every((q, i) => Math.abs(q[0] - L.def.demo[0][i][0]) <= 2 && Math.abs(q[1] - L.def.demo[0][i][1]) <= 2), '그림 좌표가 거의 그대로');
  // 학생: 충분히 올린 1회, 덜 올린 1회
  const stu = [...hold(20, 1), ...wave(20, 148, 3), ...hold(20, .5), ...wave(20, 95, 3), ...hold(20, 1)];
  const { reps } = play(def, { target: 5 }, stu, oneArm);
  assert.equal(reps.length, 2);
  assert.equal(reps[0].ok, true);
  assert.deepEqual(reps[1].flags, ['depth']);
  assert.equal(reps[1].cue, '오른팔을 더 올리세요');
});

test('모범과 좌우 반대로(거울처럼) 따라 해도 인정하고, 문구는 학생이 실제로 쓴 쪽으로', () => {
  const def = MC.unpackDef(MC.packDef(learnOneArm().def));
  const mirror = (v) => ({ shoulderL: v, shoulderR: 20, shoulder: (v + 20) / 2, elbowL: 172, elbowR: 170, elbow: 171, kneeL: 170, kneeR: 170, hipL: 172, hipR: 172 });
  const stu = [...hold(20, 1), ...wave(20, 148, 3), ...hold(20, .5), ...wave(20, 95, 3), ...hold(20, 1)];
  const { r, reps } = play(def, { target: 5 }, stu, mirror);
  assert.equal(reps.length, 2);
  assert.equal(reps[0].ok, true);
  assert.equal(reps[1].cue, '왼팔을 더 올리세요');
  assert.equal(r.result().mirrored, 1);
  assert.equal(r.activeDef.pri.j, 'shoulderL');
});

test('옆모습 모범(한쪽만 보임)은 좌우 구분 없는 이름으로 만든다', () => {
  const samples = []; let t = 0;
  for (const v of [...hold(168, .6), ...wave(168, 75, 2.4), ...hold(168, .4), ...wave(168, 75, 2.4), ...hold(168, .4), ...wave(168, 75, 2.4), ...hold(168, .6)]) {
    const F = frame({ kneeR: v, knee: v, hipR: 60 + (v - 75) * 1.2, hip: 60 + (v - 75) * 1.2, lean: 46 - (v - 75) * 0.45, elbowR: 150, elbow: 150, shoulderR: 22, shoulder: 22 });
    ['kneeL', 'hipL', 'elbowL', 'shoulderL'].forEach((k) => { F.C[k] = 0.2; });           // 카메라 반대쪽은 가려짐
    samples.push({ t, V: F.V, C: F.C, n: pose13() }); t += 0.1;
  }
  const L = MC.learn(samples, {});
  assert.equal(L.def.pri.j, 'knee'); assert.equal(L.info.joint, '무릎'); assert.equal(L.info.reps, 3); assert.equal(L.def.target, 3, '목표 기본값은 모범의 반복 수');
  assert.deepEqual(L.def.checks.map((c) => c.j).sort(), ['elbow', 'hip', 'lean', 'shoulder']);
  assert.equal(MC.mirrorDef(L.def), null, '좌우 구분이 없으면 거울 기준도 필요 없음');
});

test('절반도 못 가고 돌아오면 횟수로 치지 않고 "더 크게"만 알려 준다', () => {
  const { reps, cues } = play(SQ, { target: 5 }, [...hold(165, 1), ...wave(165, 140, 2), ...hold(165, 1)], (v) => ({ knee: v }));
  assert.equal(reps.length, 0);
  assert.deepEqual(cues.map((c) => c.text), ['더 깊이 앉으세요']);
});

test('모범에서 기준 만들기: 거의 안 움직이면 유지 자세', () => {
  const samples = []; for (let i = 0; i < 30; i++) { const F = frame({ elbowL: 92 + (i % 3), shoulderL: 88, lean: 3 }); samples.push({ t: i / 10, V: F.V, C: F.C, n: pose13() }); }
  const L = MC.learn(samples, {});
  assert.equal(L.def.kind, 'hold');
  const def = MC.unpackDef(MC.packDef(L.def));
  const okSeq = play(def, { target: 3 }, hold(1, 5), () => ({ elbowL: 95, shoulderL: 85, lean: 3 }));
  assert.equal(okSeq.r.done, true);
  const bad = play(def, { target: 3 }, [...hold(1, 2), ...hold(2, 3)], (v) => (v === 1 ? { elbowL: 95, shoulderL: 85 } : { elbowL: 150, shoulderL: 85 }));
  assert.ok(bad.cues.some((c) => c.text === '왼쪽 팔꿈치를 더 굽히세요'), JSON.stringify(bad.cues));
});

test('사람이 없는 영상은 안내 문구를 돌려준다', () => {
  assert.ok(MC.learn([], {}).error);
});

test('답장 초안과 코멘트', () => {
  const { r } = play(SQ, { target: 2 }, [...hold(165, 1), ...wave(165, 125, 2.4), ...hold(165, .5), ...wave(165, 85, 2.4), ...hold(165, 1)], (v) => ({ knee: v }));
  const res = r.result();
  const cs = MC.comments(SQ, res);
  assert.equal(cs[0].key, 'depth'); assert.equal(cs[0].label, '깊이 부족');
  const d = MC.draftFeedback(SQ, res, '김가상');
  assert.match(d, /김가상 학생, 스쿼트 2회 가운데 1회가 기준에 맞았습니다/);
});

test('관절 좌표에서 각도 계산', () => {
  const P = (x, y, z) => ({ x, y, z: z || 0, visibility: 1 });
  assert.ok(Math.abs(MC.ang(P(0, 0), P(0, 1), P(1, 1)) - 90) < 1e-6);
  assert.ok(Math.abs(MC.ang(P(0, 0), P(0, 1), P(0, 2)) - 180) < 1e-6);
});

function pose13() {       // 그림용 좌표(33개 자리)를 대충 채운 것
  const a = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  [[0, .5, .1], [11, .45, .25], [12, .55, .25], [13, .42, .4], [14, .58, .4], [15, .42, .52], [16, .58, .52], [23, .46, .55], [24, .54, .55], [25, .46, .75], [26, .54, .75], [27, .46, .95], [28, .54, .95]].forEach(([i, x, y]) => { a[i] = { x, y, z: 0, visibility: 1 }; });
  return a;
}
