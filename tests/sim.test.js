'use strict';
// 実行: node --test tests/
// index.html 内の data / sim ブロックを抽出して vm で評価する（実装の複製を持たない）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function block(name) {
  const m = html.match(new RegExp('<script data-module="' + name + '">([\\s\\S]*?)</script>'));
  assert.ok(m, 'script block missing: ' + name);
  return m[1];
}
// DOM のない空のコンテキストで純粋モジュールだけを読む（副作用があれば ReferenceError で落ちる）
const ctx = vm.createContext({});
['data', 'sim'].forEach((n) => vm.runInContext(block(n), ctx, { filename: n + '.js' }));
const { Data, Sim } = ctx.Microbe;
const C = Data.CREATURES, CFG = Data.CONFIG;
const byId = (id) => C.find((c) => c.id === id);

// ---------- データ ----------
test('微生物は5種で id/src/name が一意、画像ファイルが assets-v3/ に実在する', () => {
  assert.equal(C.length, 5);
  assert.equal(C.map((c) => c.id).sort().join(','), 'copepod,daphnia,diatom,euglena,volvox');
  assert.equal(new Set(C.map((c) => c.id)).size, 5);
  C.forEach((c) => {
    assert.ok(c.name && c.text, c.id + ' name/text');
    assert.equal(c.src, 'assets-v3/' + c.id + '.png');
    assert.ok(fs.existsSync(path.join(ROOT, c.src)), c.src + ' exists');
  });
});
test('データは凍結されている（シミュレーションが書き換えない）', () => {
  assert.ok(Object.isFrozen(C) && Object.isFrozen(C[0]) && Object.isFrozen(CFG.HOP));
});
test('spec: 名前と一言', () => {
  assert.equal(byId('daphnia').text, '心臓が透けて見えるサンタ');
  assert.equal(byId('copepod').text, 'トナカイ役。逃げる速さは体長の数百倍/秒');
  assert.equal(byId('volvox').name, 'ボルボックス');
  assert.equal(byId('volvox').text, '緑の球状群体。玉自体がオーナメント');
  assert.equal(byId('euglena').text, '光合成するツリー。鞭毛で泳ぐ');
  assert.equal(byId('diatom').text, 'ガラスの殻のオーナメント');
});
test('spec: ミジンコが最大で中央寄り', () => {
  const d = byId('daphnia');
  C.forEach((c) => { if (c !== d) assert.ok(d.w > c.w, c.id); });
  assert.ok(Math.hypot(d.x, d.y) < 0.1);
});

// ---------- シミュレーション ----------
test('creaturePose は決定的で入力を変更しない', () => {
  const before = JSON.stringify(C);
  const a = Sim.creaturePose(C[0], 12.34, NaN), b = Sim.creaturePose(C[0], 12.34, NaN);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(JSON.stringify(C), before);
});
test('creaturePose: t=0 の値が式どおり', () => {
  const c = byId('daphnia'), p = Sim.creaturePose(c, 0, NaN);
  assert.ok(Math.abs(p.x - (c.x + c.ax * Math.sin(c.px) + c.ax * 0.4 * Math.sin(c.py))) < 1e-12);
  assert.ok(Math.abs(p.y - (c.y + c.ay * Math.sin(c.py) + c.bob * Math.sin(c.px))) < 1e-12);
  assert.ok(Math.abs(p.rot - c.rot * Math.sin(c.pr)) < 1e-12);
  assert.equal(p.scale, 1);
});
test('漂いは振幅の範囲内に収まる', () => {
  C.forEach((c) => {
    for (let t = 0; t < 600; t += 0.7) {
      const p = Sim.creaturePose(c, t, NaN);
      assert.ok(Math.abs(p.x - c.x) <= c.ax * 1.4 + 1e-9);
      assert.ok(Math.abs(p.y - c.y) <= c.ay + c.bob + 1e-9);
      assert.ok(Math.abs(p.rot) <= c.rot + 1e-9);
    }
  });
});
test('hopPose: 範囲外/NaN は補正なし、中間で最大', () => {
  const none = { dy: 0, scale: 1, rot: 0 };
  const J = (o) => JSON.stringify(o);
  [NaN, -1, CFG.HOP_MS, CFG.HOP_MS + 1, 1e9, undefined].forEach((v) => assert.equal(J(Sim.hopPose(v)), J(none)));
  const mid = Sim.hopPose(CFG.HOP_MS / 2);
  assert.ok(Math.abs(mid.dy + CFG.HOP.rise) < 1e-12);
  assert.ok(Math.abs(mid.scale - (1 + CFG.HOP.grow)) < 1e-12);
  assert.equal(J(Sim.hopPose(0)), J(none));
});
test('跳ねは姿勢に加算される', () => {
  const c = byId('copepod');
  const base = Sim.creaturePose(c, 5, NaN), hop = Sim.creaturePose(c, 5, CFG.HOP_MS / 2);
  assert.ok(hop.y < base.y);
  assert.ok(hop.scale > 1);
});

test('wrap01 / clamp', () => {
  assert.equal(Sim.wrap01(1.25), 0.25);
  assert.ok(Math.abs(Sim.wrap01(-0.25) - 0.75) < 1e-12);
  assert.equal(Sim.clamp(5, -1, 1), 1);
  assert.equal(Sim.clamp(-5, -1, 1), -1);
});
test('makeParticles: 個数・種別・乱数注入で再現可能', () => {
  const seq = () => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const a = Sim.makeParticles(seq(), CFG.PARTICLE_COUNTS), b = Sim.makeParticles(seq(), CFG.PARTICLE_COUNTS);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.length, 160);
  ['mote', 'dust', 'bubble', 'snow'].forEach((k) => assert.equal(a.filter((p) => p.k === k).length, CFG.PARTICLE_COUNTS[k]));
  a.forEach((p) => { assert.ok(p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1 && p.r > 0); });
});
test('makeParticles: 微細粒が過半・1〜3px級・奥行きでサイズ/濃さがばらつく・藻の近くに寄る', () => {
  let s = 11; const rng = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const ps = Sim.makeParticles(rng, CFG.PARTICLE_COUNTS), motes = ps.filter((p) => p.k === 'mote');
  assert.ok(ps.length <= CFG.PARTICLE_MAX && CFG.PARTICLE_MAX === 160 && CFG.PARTICLE_FPS === 30);
  assert.ok(motes.length > ps.length / 2);
  motes.forEach((p) => { assert.ok(p.r * 2 >= 1 && p.r * 2 <= 3, 'diameter ' + p.r * 2); });
  const far = motes.filter((p) => p.z < 0.3), near = motes.filter((p) => p.z > 0.7);
  const avg = (a, k) => a.reduce((t, p) => t + p[k], 0) / a.length;
  assert.ok(far.length && near.length && avg(far, 'r') < avg(near, 'r') && avg(far, 'a') < avg(near, 'a'));
  assert.ok(motes.some((p) => p.blur > 0.5) && motes.some((p) => p.blur <= 0.45));
  const close = motes.filter((p) => CFG.ALGAE_ANCHORS.some((a) => Math.abs(p.x - a.x) <= 0.11 && Math.abs(p.y - a.y) <= 0.08));
  assert.ok(close.length >= motes.length * 0.3, 'near algae ' + close.length);
});
test('particlePose: 巡回して常に視野近傍、気泡は上へ・雪は下へ', () => {
  const ps = Sim.makeParticles(() => 0.5, CFG.PARTICLE_COUNTS);
  ps.forEach((p) => {
    for (let t = 0; t < 500; t += 13) {
      const q = Sim.particlePose(p, t);
      assert.ok(q.x > -0.02 && q.x < 1.02 && q.y > -0.02 && q.y < 1.02);
    }
  });
  const bub = { k: 'bubble', x: 0.5, y: 0.5, vx: 0, vy: -0.02, ph: 0 };
  assert.ok(Sim.particlePose(bub, 1).y < Sim.particlePose(bub, 0).y);
  const snow = { k: 'snow', x: 0.5, y: 0.5, vx: 0, vy: 0.02, ph: 0 };
  assert.ok(Sim.particlePose(snow, 1).y > Sim.particlePose(snow, 0).y);
});

test('parallaxTarget: 中央0・端±1・範囲外はクランプ', () => {
  const r = { left: 100, top: 50, width: 400, height: 400 };
  const J = (o) => JSON.stringify(o);   // vm 内で作られたオブジェクトは prototype が別なので JSON で比較
  assert.equal(J(Sim.parallaxTarget(300, 250, r)), J({ tx: 0, ty: 0 }));
  assert.equal(J(Sim.parallaxTarget(500, 50, r)), J({ tx: 1, ty: -1 }));
  assert.equal(J(Sim.parallaxTarget(9999, -9999, r)), J({ tx: 1, ty: -1 }));
});
test('parallaxStep: 目標へ収束・入力を変更しない・reduce では原点', () => {
  const s0 = Object.freeze({ tx: 1, ty: -1, x: 0, y: 0 });
  let s = s0;
  for (let i = 0; i < 200; i++) s = Sim.parallaxStep(s, false);
  assert.ok(Math.abs(s.x - 1) < 1e-3 && Math.abs(s.y + 1) < 1e-3);
  assert.equal(JSON.stringify(s0), JSON.stringify({ tx: 1, ty: -1, x: 0, y: 0 }));
  const r = Sim.parallaxStep({ tx: 1, ty: 1, x: 0.5, y: 0.5 }, true);
  assert.equal(r.x, 0); assert.equal(r.y, 0);
});
test('layerOffset: 奥のレイヤほど小さく、符号は逆向き', () => {
  const par = { x: 1, y: -1 };
  const w = Sim.layerOffset(par, 600, 'water'), c = Sim.layerOffset(par, 600, 'creatures');
  assert.ok(Math.abs(w.x) < Math.abs(c.x));
  assert.ok(w.x < 0 && w.y > 0);
});

// ---------- 配置（既知の描画問題: ユーグレナがミジンコに重なる） ----------
const TOL = 0.85;   // 体の外接円のうち透明な角を許す係数
function sweep(fn) {
  let worst = Infinity;
  for (let t = 0; t < 1800; t += 0.25) worst = Math.min(worst, fn(t));
  return worst;
}
test('5匹どうし、全時刻で重ならない（総当たり）', () => {
  for (let i = 0; i < C.length; i++) for (let j = i + 1; j < C.length; j++) {
    const g = sweep((t) => Sim.pairGap(C[i], C[j], t, TOL));
    assert.ok(g >= 0, C[i].id + '-' + C[j].id + ' gap=' + g.toFixed(4));
  }
});
test('回帰: 旧配置(ミジンコ0.30@(.04,.05) / ユーグレナ0.17@(.22,.26))は同じ指標で重なりと判定される', () => {
  const oldD = Object.assign({}, byId('daphnia'), { w: 0.30, x: 0.04, y: 0.05 });
  const oldE = Object.assign({}, byId('euglena'), { w: 0.17, x: 0.22, y: 0.26 });
  assert.ok(sweep((t) => Sim.pairGap(oldE, oldD, t, TOL)) < 0);
  assert.ok(sweep((t) => Sim.pairGap(byId('euglena'), byId('daphnia'), t, TOL)) >= 0);
});
test('全員が円形視野内に収まる（全時刻）', () => {
  C.forEach((c) => {
    const g = sweep((t) => Sim.edgeGap(c, t, TOL));
    assert.ok(g >= 0, c.id + ' edge gap=' + g.toFixed(4));
  });
});
test('ユーグレナは旧配置より大きい（小さすぎ指摘への対応。新素材は縦長なので体高で比べる）', () => {
  const e = byId('euglena');
  assert.ok(e.w * e.aspect > 0.17 * 1.262);   // 旧: 幅0.17 × 縦横比1.262
});

// ---------- 構成（file:// と外部依存） ----------
test('file:// 対応: ES module / 外部 URL / fetch を使わない', () => {
  assert.ok(!/type\s*=\s*["']module["']/.test(html));
  assert.ok(!/<script[^>]*\ssrc=/.test(html));
  assert.ok(!/<link[^>]*rel=["']?(stylesheet|modulepreload)/.test(html));
  assert.ok(!/https?:\/\//.test(html));
  assert.ok(!/\b(fetch|XMLHttpRequest|import\s*\(|@import)\b/.test(html));
});
test('起動順: data → sim → render → input → main', () => {
  const order = [...html.matchAll(/<script data-module="(\w+)">/g)].map((m) => m[1]);
  assert.deepEqual(order, ['data', 'sim', 'render', 'input', 'main']);
});
test('純粋モジュール(data/sim)は DOM・時計・乱数に触れない', () => {
  ['data', 'sim'].forEach((n) => {
    const s = block(n).replace(/typeof globalThis !== 'undefined' \? globalThis : window/, 'globalThis').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/\b(document|window|performance|requestAnimationFrame|localStorage)\b/.test(s), n);
    assert.ok(!/Math\.random\(\)/.test(s.replace(/rng \|\| Math\.random/, '')), n + ' Math.random');
  });
});

// ---------- 処理集中の回避（上限・間引き・静止判定） ----------
test('capCounts: 上限以下はそのまま、超過は比例縮小で上限内', () => {
  const J = (o) => JSON.stringify(o);
  assert.equal(J(Sim.capCounts({ mote: 104, dust: 26, bubble: 8, snow: 22 }, 160)), J({ mote: 104, dust: 26, bubble: 8, snow: 22 }));
  const c = Sim.capCounts({ mote: 1000, dust: 700, bubble: 180, snow: 600 }, 160);
  assert.ok(c.mote + c.dust + c.bubble + c.snow <= 160);
  assert.ok(c.mote > 0 && c.dust > 0 && c.bubble > 0 && c.snow > 0);
});
test('makeParticles: 粒子総数は PARTICLE_MAX を超えない', () => {
  const ps = Sim.makeParticles(() => 0.5, { mote: 1000, dust: 1000, bubble: 1000, snow: 1000 });
  assert.ok(ps.length <= CFG.PARTICLE_MAX);
});
test('dueForStep: 初回は必ず実行、60Hzの刻みで30fpsに間引かれる', () => {
  assert.equal(Sim.dueForStep(NaN, 0, 33.3), true);
  assert.equal(Sim.dueForStep(0, 10, 33.3), false);
  let last = NaN, runs = 0;
  for (let i = 0; i < 600; i++) { const now = i * (1000 / 60); if (Sim.dueForStep(last, now, 1000 / CFG.PARTICLE_FPS)) { last = now; runs++; } }
  assert.ok(runs >= 295 && runs <= 305, 'runs=' + runs);   // 10秒で約300回
});
test('parallaxSettled: 目標に十分近ければ静止', () => {
  assert.equal(Sim.parallaxSettled({ tx: 0, ty: 0, x: 0, y: 0 }), true);
  assert.equal(Sim.parallaxSettled({ tx: 1, ty: 0, x: 0, y: 0 }), false);
  let s = { tx: 1, ty: -1, x: 0, y: 0 };
  for (let i = 0; i < 300; i++) s = Sim.parallaxStep(s, false);
  assert.equal(Sim.parallaxSettled(s), true);
});

// ---------- 生きている動き（motion） ----------
const G = Data.MOTION_GROUPS;
const TAUV = Math.PI * 2;
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9);
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };   // 度の巡回差
const motionOf = (id) => byId(id).motion;

test('motion: 全員がプロファイル(kind/period/phase)を持ち、割り当てが仕様どおり', () => {
  C.forEach((c) => {
    assert.ok(['swim', 'pull', 'rotate', 'sway'].includes(c.motion.kind), c.id);
    assert.ok(c.motion.period > 0 && Number.isFinite(c.motion.phase), c.id);
  });
  assert.equal(motionOf('daphnia').kind, 'pull');
  assert.equal(motionOf('copepod').kind, 'pull');
  assert.equal(motionOf('volvox').kind, 'rotate');
  assert.equal(motionOf('euglena').kind, 'sway');
  assert.equal(motionOf('diatom').kind, 'rotate');
});
test('motion: 純粋（決定的・入力を変更しない）で、未知/欠損プロファイルは動かない', () => {
  const before = JSON.stringify([C, G]);
  const a = Sim.motionPose(motionOf('volvox'), 3.3), b = Sim.motionPose(motionOf('volvox'), 3.3);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(JSON.stringify([C, G]), before);
  const none = JSON.stringify({ dx: 0, dy: 0, rot: 0 });
  [undefined, null, {}, { kind: 'swim', period: 0 }, { kind: 'nope', period: 2, phase: 0 }].forEach((m) =>
    assert.equal(JSON.stringify(Sim.motionPose(m, 7)), none));
});
test('motion: 個体成分は period 秒ごと、群成分は群の period 秒ごとに厳密に巡回する（回転は角度として巡回）', () => {
  C.forEach((c) => {
    const solo = Object.assign({}, c.motion, { group: undefined });      // 群成分を除いた個体だけの動き
    for (let t = 0; t < 40; t += 1.37) {
      const a = Sim.motionPose(solo, t), b = Sim.motionPose(solo, t + solo.period);
      assert.ok(near(a.dx, b.dx) && near(a.dy, b.dy), c.id + ' pos t=' + t);
      assert.ok(angDiff(a.rot, b.rot) < 1e-6, c.id + ' rot t=' + t);
    }
  });
  Object.keys(G).forEach((k) => {
    for (let t = 0; t < 40; t += 1.37) {
      const a = Sim.groupOffset(k, t), b = Sim.groupOffset(k, t + G[k].period);
      assert.ok(near(a.dx, b.dx) && near(a.dy, b.dy), k + ' t=' + t);
    }
  });
});
test('motion: 振幅の上限を超えない（位置・傾き）', () => {
  const lim = (m) => {
    const g = m.group ? G[m.group] : { ax: 0, ay: 0 };
    if (m.kind === 'swim') return { x: m.surge, y: m.amp, r: m.rot };
    if (m.kind === 'pull') return { x: g.ax + m.amp, y: g.ay + m.amp * 0.3, r: m.rot };
    if (m.kind === 'sway') return { x: m.amp, y: 0, r: m.rot };
    return { x: 0, y: 0, r: 0 };
  };
  C.forEach((c) => {
    const L = lim(c.motion);
    for (let t = 0; t < 600; t += 0.37) {
      const p = Sim.motionPose(c.motion, t);
      assert.ok(Math.abs(p.dx) <= L.x + 1e-9, c.id + ' dx');
      assert.ok(Math.abs(p.dy) <= L.y + 1e-9, c.id + ' dy');
      if (c.motion.kind === 'rotate') assert.ok(p.rot >= 0 && p.rot < 360, c.id + ' rot range');
      else assert.ok(Math.abs(p.rot) <= L.r + 1e-9, c.id + ' rot');
    }
  });
});
test('motion: 各 kind の特徴（swim は上下動＋前進、sway は横揺れ、rotate は一定速度で一周）', () => {
  const sw = { kind: 'swim', amp: 0.008, surge: 0.006, period: 1.8, phase: 0.4, rot: 3 }, s = [];   // swim は現在どの種にも割り当てないので合成プロファイルで確認
  for (let t = 0; t < sw.period; t += sw.period / 64) s.push(Sim.motionPose(sw, t));
  assert.ok(Math.max(...s.map((p) => p.dy)) > sw.amp * 0.99 && Math.min(...s.map((p) => p.dy)) < -sw.amp * 0.99);
  assert.ok(Math.max(...s.map((p) => p.dx)) > sw.surge * 0.99);
  const sy = motionOf('euglena'), q0 = Sim.motionPose(sy, 0), q1 = Sim.motionPose(sy, sy.period / 2);
  assert.equal(q0.dy, 0);
  assert.ok(near(q0.dx, -q1.dx, 1e-9));                       // 半周期で左右反転
  const ro = motionOf('diatom'), vo = motionOf('volvox');
  assert.ok(near(Sim.motionPose(ro, 0).rot, 0));
  assert.ok(near(Sim.motionPose(ro, ro.period / 4).rot, 90, 1e-6));   // 1/4 周期で 90°
  assert.equal(Sim.motionPose(ro, 5).dx, 0);
  const rev = Object.assign({}, ro, { dir: -1 });
  assert.ok(near(Sim.motionPose(rev, ro.period / 4).rot, 270, 1e-6));   // 逆回転
  assert.ok(vo.dir < 0 && near(Sim.motionPose(vo, vo.period * 3 / 4 - vo.phase * vo.period / (2 * Math.PI)).rot, 90, 1e-6));   // ボルボックスは反時計回りの rotate
});
test('motion: ソリ組（ミジンコ＋カイアシ類）は同じ group offset を共有し、個体差がある', () => {
  const d = motionOf('daphnia'), k = motionOf('copepod');
  assert.equal(d.group, 'sled');
  assert.equal(d.group, k.group);
  // 個体の振幅を0にすると、2体の位置は群オフセットそのものに一致する（＝連動）
  const flat = (m) => Object.assign({}, m, { amp: 0, rot: 0 });
  for (let t = 0; t < 30; t += 0.9) {
    const go = Sim.groupOffset('sled', t), a = Sim.motionPose(flat(d), t), b = Sim.motionPose(flat(k), t);
    assert.ok(near(a.dx, go.dx) && near(a.dy, go.dy) && near(b.dx, go.dx) && near(b.dy, go.dy), 't=' + t);
  }
  // 実データでは個体差があり、同一にはならない。ただし群オフセットからのずれは個体振幅の範囲内
  let differ = 0;
  for (let t = 0; t < 30; t += 0.9) {
    const go = Sim.groupOffset('sled', t), a = Sim.motionPose(d, t), b = Sim.motionPose(k, t);
    if (Math.abs(a.dx - b.dx) > 1e-6) differ++;
    assert.ok(Math.abs(a.dx - go.dx) <= d.amp + 1e-9 && Math.abs(b.dx - go.dx) <= k.amp + 1e-9);
  }
  assert.ok(differ > 20);
  // 群オフセット自体は純粋で、振幅の範囲内。未知の group は 0
  for (let t = 0; t < 100; t += 1.1) {
    const go = Sim.groupOffset('sled', t);
    assert.ok(Math.abs(go.dx) <= G.sled.ax + 1e-9 && Math.abs(go.dy) <= G.sled.ay + 1e-9);
  }
  assert.equal(JSON.stringify(Sim.groupOffset('none', 3)), JSON.stringify({ dx: 0, dy: 0 }));
});
test('livePose: 漂い＋motion の合計で、時間とともに実際に動く。rotate 以外の傾きは小さい', () => {
  C.forEach((c) => {
    const base = Sim.creaturePose(c, 8.1, NaN), m = Sim.motionPose(c.motion, 8.1), p = Sim.livePose(c, 8.1, NaN);
    assert.ok(near(p.x, base.x + m.dx) && near(p.y, base.y + m.dy) && near(p.rot, base.rot + m.rot) && p.scale === 1, c.id);
    let moved = false;
    for (let t = 0; t < 20 && !moved; t += 0.5) {
      const a = Sim.motionPose(c.motion, t), b = Sim.motionPose(c.motion, t + 0.5);
      moved = Math.abs(a.dx - b.dx) + Math.abs(a.dy - b.dy) + Math.abs(a.rot - b.rot) > 1e-6;
    }
    assert.ok(moved, c.id + ' 動いている');
  });
  // クリックの跳ねは motion 込みでも加算される
  const c = byId('copepod');
  assert.ok(Sim.livePose(c, 5, CFG.HOP_MS / 2).y < Sim.livePose(c, 5, NaN).y);
});
test('pairGap/edgeGap は motion 込みの姿勢で測る（motion を外すと値が変わる）', () => {
  const noMotion = (c) => Object.assign({}, c, { motion: undefined });
  const d = byId('daphnia'), k = byId('copepod');
  assert.notEqual(Sim.pairGap(d, k, 3, 1), Sim.pairGap(noMotion(d), noMotion(k), 3, 1));
  assert.notEqual(Sim.edgeGap(k, 3, 1), Sim.edgeGap(noMotion(k), 3, 1));
});

// ---------- 顕微鏡操作（view / ピント / 光量） ----------
const V = CFG.VIEW;
const deq = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));   // vm 由来のオブジェクトは構造だけ比べる
const view = (z, cx, cy) => ({ z, cx, cy });

test('clampZoom: 範囲内に収まり、NaN/Infinity は等倍', () => {
  assert.equal(Sim.clampZoom(0.2), V.ZOOM_MIN);
  assert.equal(Sim.clampZoom(99), V.ZOOM_MAX);
  assert.equal(Sim.clampZoom(2.5), 2.5);
  assert.equal(Sim.clampZoom(NaN), 1);
  assert.equal(Sim.clampZoom(Infinity), 1);
});
test('panLimit: 倍率が上がるほど動ける範囲が広がる。等倍でも余白ぶんは動ける', () => {
  assert.equal(Sim.panLimit(1), V.STAGE_MARGIN);
  assert.ok(Sim.panLimit(2) > Sim.panLimit(1) && Sim.panLimit(4) > Sim.panLimit(2));
  assert.ok(near(Sim.panLimit(4), 0.5 * 0.75 + V.STAGE_MARGIN));
});
test('clampView: 円の外に出ない・方向は保つ・範囲内はそのまま・入力を変更しない', () => {
  const v = view(2, 9, 12), copy = JSON.stringify(v);
  const c = Sim.clampView(v);
  assert.equal(JSON.stringify(v), copy);
  assert.ok(near(Math.hypot(c.cx, c.cy), Sim.panLimit(2)));
  assert.ok(near(c.cx / c.cy, 9 / 12));
  deq(Sim.clampView(view(2, 0.1, -0.1)), view(2, 0.1, -0.1));
  deq(Sim.clampView(view(9, NaN, 0)), view(V.ZOOM_MAX, 0, 0));
});
test('世界に収まる: どの向きでも 視野の円は 水面(半径0.7)の内側', () => {
  for (let z = 1; z <= 4; z += 0.5) for (let a = 0; a < 6.3; a += 0.4) {
    const c = Sim.clampView(view(z, 5 * Math.cos(a), 5 * Math.sin(a)));
    assert.ok(Math.hypot(c.cx, c.cy) + 0.5 / z <= 0.7 + 1e-9, 'z=' + z);
  }
});
test('panView: +x で右を見る。倍率が高いほど同じ操作での移動が小さい。端でクランプ', () => {
  assert.ok(near(Sim.panView(view(1, 0, 0), 0.1, 0).cx, 0.1));
  assert.ok(near(Sim.panView(view(4, 0, 0), 0.1, 0).cx, 0.025));
  const far = Sim.panView(view(2, 0, 0), 50, 0);
  assert.ok(near(far.cx, Sim.panLimit(2)));
  deq(Sim.panView(view(2, 0, 0), NaN, undefined), view(2, 0, 0));
});
test('zoomAt: 指した点は動かず、倍率は範囲内、factor が不正なら変えない', () => {
  const v = view(1.5, 0.05, -0.04), a = { x: 0.3, y: -0.2 };
  const w0 = { x: v.cx + a.x / v.z, y: v.cy + a.y / v.z };           // 指した点の世界座標
  const u = Sim.zoomAt(v, 1.6, a.x, a.y);
  assert.ok(near(u.z, 2.4));
  assert.ok(near(u.cx + a.x / u.z, w0.x) && near(u.cy + a.y / u.z, w0.y));
  assert.equal(Sim.zoomAt(v, 1e6, 0, 0).z, V.ZOOM_MAX);
  assert.equal(Sim.zoomAt(v, 1e-6, 0, 0).z, V.ZOOM_MIN);
  assert.equal(Sim.zoomAt(v, 0, 0, 0).z, v.z);
  assert.equal(Sim.zoomAt(v, NaN, 0, 0).z, v.z);
});
test('zoomAt: 縮小で端に残らず、クランプされる', () => {
  const out = Sim.zoomAt(view(4, 0.375, 0), 0.25, 0, 0);
  assert.equal(out.z, 1);
  assert.ok(Math.hypot(out.cx, out.cy) <= Sim.panLimit(1) + 1e-9);
});
test('倍率表示: z=1 が ×10、z=4 が ×40。対物レンズが範囲に収まる', () => {
  assert.equal(Sim.magLabel(1), '×10');
  assert.equal(Sim.magLabel(2), '×20');
  assert.equal(Sim.magLabel(4), '×40');
  assert.equal(Sim.magLabel(1.55), '×16');
  V.OBJECTIVES.forEach((m) => { assert.equal(Sim.magOf(Sim.zOfMag(m)), m); });
  assert.equal(Sim.zOfMag(400), V.ZOOM_MAX);
});
test('viewStep: 目標へ収束して吸着・reduce は即時・入力を変更しない', () => {
  const t = view(3, 0.2, 0.1);
  let cur = view(1, 0, 0), n = 0;
  const copy = JSON.stringify(cur);
  Sim.viewStep(cur, t, false);
  assert.equal(JSON.stringify(cur), copy);
  while (!Sim.viewSettled(cur, t) && n++ < 200) cur = Sim.viewStep(cur, t, false);
  assert.ok(n < 80, 'n=' + n);
  deq(Sim.viewStep(cur, t, false), Sim.clampView(t));
  deq(Sim.viewStep(view(1, 0, 0), t, true), Sim.clampView(t));
});
test('toScreen / inView: 視野中心が原点になり、倍率ぶん拡大する。円の外は入らない', () => {
  const v = view(2, 0.1, 0);
  deq(Sim.toScreen(v, 0.1, 0, 600), { x: 0, y: 0 });
  const p = Sim.toScreen(v, 0.2, 0.05, 600);
  assert.ok(near(p.x, 120) && near(p.y, 60));
  assert.ok(Sim.inView(v, 0.1, 0.2, 0) && !Sim.inView(v, 0.1, 0.3, 0) && Sim.inView(v, 0.1, 0.3, 0.1));
});
test('isDrag: しきい値未満はクリック・以上はドラッグ', () => {
  assert.ok(!Sim.isDrag(0, 0) && !Sim.isDrag(3, 3) && !Sim.isDrag(NaN, undefined));
  assert.ok(Sim.isDrag(V.DRAG_PX, 0) && Sim.isDrag(5, 5));
});
test('wheelFactor: 上へ回すと拡大・下で縮小・対称・上限あり・不正値は等倍・ctrl は大きく効く', () => {
  assert.ok(Sim.wheelFactor(-100, 0, false) > 1 && Sim.wheelFactor(100, 0, false) < 1);
  assert.ok(near(Sim.wheelFactor(-100, 0) * Sim.wheelFactor(100, 0), 1));
  assert.equal(Sim.wheelFactor(NaN, 0), 1);
  assert.equal(Sim.wheelFactor(-1e6, 0), Sim.wheelFactor(-120, 0));
  assert.ok(Sim.wheelFactor(-3, 1) > Sim.wheelFactor(-3, 0));
  assert.ok(Sim.wheelFactor(-4, 0, true) > Sim.wheelFactor(-4, 0, false));
});
test('pinchFactor: 距離比・範囲制限・不正距離は等倍', () => {
  assert.equal(Sim.pinchFactor(100, 150), 1.5);
  assert.equal(Sim.pinchFactor(100, 1000), 2);
  assert.equal(Sim.pinchFactor(100, 1), 0.5);
  assert.equal(Sim.pinchFactor(0, 100), 1);
  assert.equal(Sim.pinchFactor(NaN, 100), 1);
});
test('blurAmount: ピントが合う位置で 0（最も鮮明）、離れるほど増え、上限あり', () => {
  const FO = CFG.FOCUS;
  for (const z of [1, 2, 4]) {
    assert.equal(Sim.blurAmount(0.5, 0.5, z), 0);
    let prev = 0;
    for (let d = 0; d <= 0.5; d += 0.05) {
      const b = Sim.blurAmount(0.5 + d, 0.5, z);
      assert.ok(b >= prev - 1e-12, 'monotonic z=' + z);
      assert.ok(b <= FO.BLUR_MAX);
      prev = b;
    }
    assert.ok(near(Sim.blurAmount(0.2, 0.7, z), Sim.blurAmount(0.7, 0.2, z)), '対称');
  }
  assert.ok(Sim.blurAmount(1, 0, 1) > 0);
});
test('blurAmount: 倍率が高いほど被写界深度が浅い（同じずれでも ×40 の方がぼける）', () => {
  assert.equal(Sim.blurAmount(0.5, 0.58, 1), 0);
  assert.ok(Sim.blurAmount(0.5, 0.58, 4) > 0);
  assert.ok(Sim.blurAmount(0.5, 0.7, 4) > Sim.blurAmount(0.5, 0.7, 1));
});
test('ピント: 各生物の depth が 0..1 で、ピントを合わせるとその生物が最も鮮明（他はぼける）', () => {
  C.forEach((c) => { assert.ok(c.depth >= 0 && c.depth <= 1, c.id); });
  new Set(C.map((c) => c.depth)).size === C.length || assert.fail('depth が全員同じ値だとピントの意味がない');
  C.forEach((c) => {
    const mine = Sim.blurAmount(c.depth, c.depth, V.ZOOM_MAX);
    assert.equal(mine, 0);
    C.filter((o) => o !== c).forEach((o) => assert.ok(Sim.blurAmount(c.depth, o.depth, V.ZOOM_MAX) >= mine));
  });
  // 初期ピントでは等倍で全員が鮮明（初期の見た目を変えない）
  C.forEach((c) => assert.equal(Sim.blurAmount(CFG.FOCUS.DEFAULT, c.depth, 1), 0, c.id));
});
test('particleDepth: 0..1。mote は z を使い、他は決定的', () => {
  const ps = Sim.makeParticles(() => 0.37, CFG.PARTICLE_COUNTS);
  ps.forEach((p) => { const d = Sim.particleDepth(p); assert.ok(d >= 0 && d <= 1); assert.equal(d, Sim.particleDepth(p)); });
  assert.equal(Sim.particleDepth({ k: 'mote', z: 0.8 }), 0.8);
  assert.equal(Sim.particleDepth({ k: 'dust' }), 0);
});
test('lightOverlay: 既定は何も重ねない・暗いと黒が濃く・明るいと白が出る・範囲外はクランプ', () => {
  assert.equal(Sim.lightOverlay(CFG.LIGHT.DEFAULT).alpha, 0);
  const dark = Sim.lightOverlay(0.2), mid = Sim.lightOverlay(0.6), bright = Sim.lightOverlay(1.2);
  assert.equal(dark.rgb, '0,0,0');
  assert.ok(dark.alpha > mid.alpha && mid.alpha > 0 && dark.alpha < 1);
  assert.notEqual(bright.rgb, '0,0,0');
  assert.ok(bright.alpha > 0 && bright.alpha < 1);
  deq(Sim.lightOverlay(-5), dark);
  deq(Sim.lightOverlay(9), bright);
  assert.equal(Sim.clampFocus(NaN), CFG.FOCUS.DEFAULT);
  assert.equal(Sim.clampFocus(3), 1);
  assert.equal(Sim.clampLight(NaN), 1);
});
test('keyAction: 矢印=移動・Q/E=ピント・+/-=倍率・[ ]=光量・0=リセット、他は null（大文字小文字不問）', () => {
  deq(Sim.keyAction('ArrowLeft').pan, [-V.KEY_PAN, 0]);
  deq(Sim.keyAction('ArrowDown').pan, [0, V.KEY_PAN]);
  assert.ok(Sim.keyAction('q').focus < 0 && Sim.keyAction('E').focus > 0);
  assert.ok(Sim.keyAction('+').zoom > 1 && Sim.keyAction('-').zoom < 1);
  assert.ok(near(Sim.keyAction('+').zoom * Sim.keyAction('-').zoom, 1));
  assert.ok(Sim.keyAction('[').light < 0 && Sim.keyAction(']').light > 0);
  assert.equal(Sim.keyAction('0').reset, true);
  ['a', 'Enter', ' ', 'Tab', undefined, 5].forEach((k) => assert.equal(Sim.keyAction(k), null, String(k)));
});
test('HTML と設定の整合: HTML の対物レンズボタンが CONFIG.VIEW.OBJECTIVES と一致', () => {
  const btns = [...html.matchAll(/<button[^>]*class="obj"[^>]*id="obj(\d+)"[^>]*data-mag="(\d+)"/g)].map((m) => [+m[1], +m[2]]);
  deq(btns, V.OBJECTIVES.map((m) => [m, m]));
});

// ---------- 観察の工夫（純粋関数） ----------
test('scaleBar: ×10 は 200 µm、×40 は 100 µm。どの倍率・視野サイズでも視野の1/4以下で、倍率が上がるほど短くなる', () => {
  assert.equal(JSON.stringify(Sim.scaleBar(1, 600)), JSON.stringify({ um: 200, px: 60, label: '200 µm' }));
  assert.equal(JSON.stringify(Sim.scaleBar(4, 600)), JSON.stringify({ um: 100, px: 120, label: '100 µm' }));
  // 上限ちょうどになる視野サイズ（804px など）でも浮動小数点の誤差で 1段短くならない
  for (let size = 300; size <= 1600; size++) assert.equal(Sim.scaleBar(4, size).um, 100, 'size=' + size);
  [300, 600, 900, 1400].forEach((size) => {
    let prev = Infinity;
    for (let z = 1; z <= 4; z += 0.05) {
      const b = Sim.scaleBar(z, size);
      assert.ok(b.px <= size * CFG.SCALE.MAX_FRAC + 1, 'z=' + z + ' size=' + size + ' px=' + b.px);
      assert.ok(b.px >= 1 && CFG.SCALE.STEPS.includes(b.um));
      assert.ok(b.um <= prev, '倍率が上がるのに長くなった');
      prev = b.um;
    }
  });
});
test('scaleBar: 不正な入力でも落ちず、有限の長さを返す', () => {
  [[NaN, 600], [1, 0], [1, NaN], [Infinity, 600], [-3, 600]].forEach(([z, s]) => {
    const b = Sim.scaleBar(z, s);
    assert.ok(Number.isFinite(b.px) && b.px >= 0 && typeof b.label === 'string', z + ',' + s);
  });
});
test('addNote: 同じ種は最初の記録のまま（同じ配列を返す）。入力は変更しない', () => {
  const a = [], n1 = Sim.addNote(a, { id: 'x', name: 'X', time: '10:00', mag: '×10' });
  assert.equal(a.length, 0);
  assert.equal(n1.length, 1);
  assert.equal(Sim.addNote(n1, { id: 'x', name: 'X', time: '11:11', mag: '×40' }), n1);
  const n2 = Sim.addNote(n1, { id: 'y', name: 'Y', time: '10:05', mag: '×20' });
  assert.deepEqual(n2.map((n) => n.id), ['x', 'y']);
  assert.equal(n2[0].time, '10:00');
});
test('clockLabel: 0埋めの HH:MM', () => {
  assert.equal(Sim.clockLabel(9, 5), '09:05');
  assert.equal(Sim.clockLabel(23, 59), '23:59');
  assert.equal(Sim.clockLabel(0, 0), '00:00');
});
test('noteProgress: 5種で完了。隠し微生物と未知の id は5種に数えない', () => {
  const mk = (ids) => ids.map((id) => ({ id }));
  const j = (x) => JSON.stringify(x);
  assert.equal(j(Sim.noteProgress([])), j({ found: 0, total: 5, complete: false, secret: false }));
  assert.equal(j(Sim.noteProgress(mk(['yeast']))), j({ found: 0, total: 5, complete: false, secret: true }));
  assert.equal(Sim.noteProgress(mk(['daphnia', 'copepod', 'volvox', 'euglena', 'yeast', 'zzz'])).complete, false);
  const all = Sim.noteProgress(mk(C.map((c) => c.id)));
  assert.equal(all.complete, true);
  assert.equal(all.secret, false);
});
test('secretState: 等倍では見えない。×40 で奥行きにピントが合えば見えて触れ、外れるほど薄れて消える', () => {
  const S = Data.SECRET;
  [0, 0.3, S.depth, 1].forEach((f) => assert.equal(Sim.secretState(1, f).opacity, 0, 'z=1 focus=' + f));
  assert.equal(Sim.secretState(2, S.depth).opacity, 0, '×20 でも見えない');
  const hit = Sim.secretState(4, S.depth);
  assert.equal(hit.opacity, 1);
  assert.equal(hit.clickable, true);
  assert.equal(hit.blur, 0);
  let prev = 1;
  for (let d = 0; d <= 0.3; d += 0.01) {
    const o = Sim.secretState(4, S.depth - d).opacity;
    assert.ok(o <= prev + 1e-9, '離れるほど薄い');
    prev = o;
  }
  assert.equal(Sim.secretState(4, S.depth - 0.2).opacity, 0);
  assert.equal(Sim.secretState(4, S.depth + 0.2).opacity, 0);
  assert.equal(Sim.secretState(4, S.depth - 0.2).clickable, false);
  assert.ok(Sim.secretState(3.4, S.depth).opacity > 0, '×34 では見え始める');
  assert.equal(Sim.secretState(3.3, S.depth).clickable, false, '見え始めでは触れない');
  const z40 = Sim.secretState(4, S.depth - CFG.FOCUS.DOF / 4 - 0.02);   // 被写界深度のすぐ外は薄い像
  assert.ok(z40.opacity > 0 && z40.opacity < 1);
  [NaN, undefined, Infinity].forEach((v) => assert.ok(Number.isFinite(Sim.secretState(v, v).opacity)));
});
test('trailPush: 上限 MAX を超えず、TTL を過ぎた点は捨て、入力を変更しない', () => {
  const T = CFG.TRAIL;
  let tr = [], frozen;
  for (let i = 0; i < 1000; i++) {
    frozen = JSON.stringify(tr);
    const next = Sim.trailPush(tr, i, 0, i * 0.4);
    assert.equal(JSON.stringify(tr), frozen);
    tr = next;
    assert.ok(tr.length <= T.MAX);
    assert.ok(tr.every((p) => i * 0.4 - p.t < T.TTL_S));
  }
  assert.equal(tr.length, T.MAX);
  assert.equal(tr[tr.length - 1].x, 999);
  const gap = Sim.trailPush(tr, 0, 0, 999 * 0.4 + 100);               // 長く間が空けば古い点は全部消える
  assert.equal(gap.length, 1);
  assert.equal(Sim.trailPush([{ x: 0, y: 0, t: 50 }], 1, 1, 10).length, 1, '未来の点（時計が戻った）は捨てる');
});
test('trailAlpha: 新しいほど濃く、TTL で 0、負の年齢は 0。ALPHA を超えない', () => {
  const T = CFG.TRAIL;
  assert.equal(Sim.trailAlpha(0), T.ALPHA);
  assert.equal(Sim.trailAlpha(T.TTL_S), 0);
  assert.equal(Sim.trailAlpha(T.TTL_S + 5), 0);
  assert.equal(Sim.trailAlpha(-1), 0);
  assert.equal(Sim.trailAlpha(NaN), 0);
  let prev = Infinity;
  for (let a = 0; a < T.TTL_S; a += 0.5) { const v = Sim.trailAlpha(a); assert.ok(v <= prev && v <= T.ALPHA); prev = v; }
});
test('trailShift: 視差がなければずれず、あれば 生物と粒子のレイヤー差と一致する', () => {
  const z0 = Sim.trailShift({ x: 0, y: 0 }, 600);
  assert.ok(z0.x === 0 && z0.y === 0);
  const par = { x: 1, y: -0.5 }, s = Sim.trailShift(par, 600);
  const c = Sim.layerOffset(par, 600, 'creatures'), p = Sim.layerOffset(par, 600, 'particles');
  assert.ok(Math.abs(s.x - (c.x - p.x)) < 1e-9 && Math.abs(s.y - (c.y - p.y)) < 1e-9);
});
test('軌跡の基準点: ソリ組の個体を指し、ずれは体の下（画面の下向き）', () => {
  assert.ok(C.some((c) => c.id === CFG.TRAIL.WHO));
  assert.ok(CFG.TRAIL.OFFSET.y > 0);
  assert.ok(CFG.TRAIL.MAX <= 100, '点の上限が大きすぎる');
});
test('標本・ノート・スケールバーの要素が HTML にあり、新しい画像ファイルや外部参照を増やしていない', () => {
  ['specimen', 'notebook', 'noteList', 'noteCount', 'noteStamp', 'scalebar', 'scaleText', 'scaleLine'].forEach((id) => assert.ok(new RegExp('(id|class)="' + id + '"').test(html), id));
  assert.ok(!('src' in Data.SECRET), '隠し微生物は画像ファイルを使わない（inline SVG）');
  assert.match(Data.SECRET.svg, /^<svg viewBox=/);
  assert.ok(!/https?:|xlink:href|<image|<script/i.test(Data.SECRET.svg));
});
