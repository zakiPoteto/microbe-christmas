'use strict';
// 実行: node --test tests/
// 疑似DOMで render / input / main を実際に起動し、処理集中・リスナー増殖がないことを実測する
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const block = (n) => html.match(new RegExp('<script data-module="' + n + '">([\\s\\S]*?)</script>'))[1];

function fakeEl(name) {
  const el = {
    name, style: {}, dataset: {}, children: [], parentNode: null, className: '', width: 0, height: 0,
    listeners: {}, classes: new Set(), textContent: '', reads: 0,
    classList: { add(c) { el.classes.add(c); }, contains(c) { return el.classes.has(c) || el.className.split(' ').includes(c); } },
    addEventListener(t, f) { (el.listeners[t] = el.listeners[t] || []).push(f); },
    removeEventListener(t, f) { el.listeners[t] = (el.listeners[t] || []).filter((x) => x !== f); },
    setAttribute() {},
    appendChild(c) { c.parentNode = el; el.children.push(c); return c; },
    remove() { if (el.parentNode) el.parentNode.children = el.parentNode.children.filter((x) => x !== el); el.parentNode = null; },
    closest(sel) { let n = el; while (n) { if (n.className.split(' ').includes(sel.slice(1))) return n; n = n.parentNode; } return null; },
    contains(c) { while (c) { if (c === el) return true; c = c.parentNode; } return false; },
    getBoundingClientRect() { el.reads++; return { left: 0, top: 0, width: 600, height: 600 }; }
  };
  Object.defineProperty(el, 'clientWidth', { get() { el.reads++; return 600; } });
  return el;
}

function boot(opts) {
  opts = opts || {};
  const byId = {};
  ['field', 'water', 'particleLayer', 'creatures', 'particles', 'card', 'cardName', 'cardText'].forEach((id) => { byId[id] = fakeEl(id); });
  const draws = { arc: 0, clear: 0 };
  byId.particles.getContext = () => ({
    setTransform() {}, clearRect() { draws.clear++; }, beginPath() {}, arc() { draws.arc++; }, fill() {}, stroke() {}
  });
  const doc = { getElementById: (id) => byId[id], createElement: (t) => fakeEl(t) };
  const win = { listeners: {}, raf: null, rafCalls: 0, devicePixelRatio: 1 };
  win.addEventListener = (t, f) => { (win.listeners[t] = win.listeners[t] || []).push(f); };
  win.removeEventListener = (t, f) => { win.listeners[t] = (win.listeners[t] || []).filter((x) => x !== f); };
  win.requestAnimationFrame = (f) => { win.rafCalls++; win.raf = f; return win.rafCalls; };
  win.cancelAnimationFrame = () => { win.raf = null; };
  win.performance = { now: () => win.nowMs || 0 };
  const mq = { matches: !!opts.reduce, addEventListener() {} };
  win.matchMedia = () => mq;
  win.document = doc;
  win.Math = Math;
  win.window = win;
  const ctx = vm.createContext(win);
  ['data', 'sim', 'render', 'input', 'main'].forEach((n) => vm.runInContext(block(n), ctx, { filename: n + '.js' }));
  const step = (ms) => { const f = win.raf; win.raf = null; win.nowMs = ms; f(ms); };
  const count = () => Object.keys(win.listeners).concat(Object.keys(byId.field.listeners), Object.keys(byId.creatures.listeners))
    .length + [win, byId.field, byId.creatures].reduce((n, o) => n + Object.values(o.listeners).reduce((a, l) => a + l.length, 0), 0);
  return { byId, win, draws, step, count };
}

test('起動: リスナーは固定5本（window 2 / field 2 / creatures 1）', () => {
  const a = boot();
  assert.equal(a.win.listeners.pointermove.length + a.win.listeners.resize.length, 2);
  assert.equal(a.byId.field.listeners.pointerdown.length + a.byId.field.listeners.animationend.length, 2);
  assert.equal(a.byId.creatures.listeners.click.length, 1);
});

test('波紋を100回出してもリスナーは増えず、同時存在は RIPPLE_MAX 以下', () => {
  const a = boot();
  const before = a.count();
  for (let i = 0; i < 100; i++) a.byId.field.listeners.pointerdown.forEach((f) => f({ clientX: i, clientY: i }));
  assert.equal(a.count(), before);
  const ripples = a.byId.field.children.filter((c) => c.className === 'ripple');
  assert.equal(ripples.length, 6);
  // animationend の委譲で個別に消える
  a.byId.field.listeners.animationend.forEach((f) => f({ target: ripples[0] }));
  assert.equal(a.byId.field.children.filter((c) => c.className === 'ripple').length, 5);
});

test('生物のクリックは creatures への委譲1本で処理され、カードが出る', () => {
  const a = boot();
  const bug = a.byId.creatures.children[1];
  a.byId.creatures.listeners.click.forEach((f) => f({ target: bug }));
  assert.ok(a.byId.card.classes.has('show'));
  assert.equal(a.byId.cardName.textContent, 'カイアシ類');
});

test('矩形の読み取りはキャッシュされ、pointermove/pointerdown を何度撃っても1回', () => {
  const a = boot();
  a.step(0);
  const base = a.byId.field.reads;
  for (let i = 0; i < 200; i++) {
    a.win.listeners.pointermove.forEach((f) => f({ clientX: i, clientY: 10 }));
    a.byId.field.listeners.pointerdown.forEach((f) => f({ clientX: i, clientY: 10 }));
  }
  assert.equal(a.byId.field.reads - base, 1);
  a.win.listeners.resize.forEach((f) => f());       // resize で無効化 → 次の入力で再読み取り
  a.win.listeners.pointermove.forEach((f) => f({ clientX: 1, clientY: 1 }));
  assert.equal(a.byId.field.reads - base, 2);
});

test('粒子canvasは約30fpsに間引かれ、60フレームで描画は約30回', () => {
  const a = boot();
  a.step(0);                                  // 初回
  const c0 = a.draws.clear;
  for (let i = 1; i <= 60; i++) a.step(i * (1000 / 60));
  const runs = a.draws.clear - c0;
  assert.ok(runs >= 28 && runs <= 32, 'runs=' + runs);
});

test('レイアウト読み取り(clientWidth)は resize 後の1フレームだけ。毎フレームでは読まない', () => {
  const a = boot();
  a.step(0);
  const r0 = a.byId.field.reads;
  for (let i = 1; i <= 120; i++) a.step(i * 16.7);
  assert.equal(a.byId.field.reads, r0);
  a.win.listeners.resize.forEach((f) => f());
  a.win.listeners.resize.forEach((f) => f());   // 連続 resize は1回に合流
  a.step(3000);
  assert.equal(a.byId.field.reads - r0, 1);
});

test('パララックスが静止したらレイヤーの計算も書き込みもしない（生物だけが動く）', () => {
  const a = boot();
  a.step(0);
  const Sim = a.win.Microbe.Sim;
  const orig = Sim.layerOffset;
  let calls = 0;
  Sim.layerOffset = function () { calls++; return orig.apply(this, arguments); };
  for (let i = 1; i <= 120; i++) a.step(i * 16.7);
  assert.equal(calls, 0);
  // 動かした後は追従中だけ計算し、収束後に止まる
  a.win.listeners.pointermove.forEach((f) => f({ clientX: 600, clientY: 0 }));
  for (let i = 121; i <= 200; i++) a.step(i * 16.7);
  assert.ok(calls > 0);
  const moving = calls;
  for (let i = 201; i <= 700; i++) a.step(i * 16.7);
  assert.ok(calls - moving < 3 * 120, 'settled 後に計算し続けていない calls=' + (calls - moving));
});

test('rAF は常に最大1本', () => {
  const a = boot();
  const before = a.win.rafCalls;
  for (let i = 1; i <= 50; i++) a.step(i * 16.7);
  assert.equal(a.win.rafCalls - before, 50);   // 1フレームにつき次の1本だけ
});

test('reduce-motion: ループを回さず、resize の時だけ1フレーム描く', () => {
  const a = boot({ reduce: true });
  a.step(0);
  assert.equal(a.win.raf, null);               // 次の rAF を予約しない
  const calls = a.win.rafCalls;
  a.win.listeners.resize.forEach((f) => f());
  assert.equal(a.win.rafCalls, calls + 1);
  a.step(10);
  assert.equal(a.win.raf, null);
});

// ---------- 生きている動き（起動したアプリでの確認） ----------
test('motion: 通常時は時間とともに transform が変わるが、書き込みは生物5体のみ（要素・リスナーは増えない）', () => {
  const a = boot();
  a.step(0);
  const bugs = a.byId.creatures.children;
  const t0 = bugs.map((b) => b.style.transform);
  const before = a.count(), n = bugs.length;
  for (let i = 1; i <= 120; i++) a.step(i * 16.7);
  const t1 = bugs.map((b) => b.style.transform);
  t0.forEach((v, i) => assert.notEqual(v, t1[i], bugs[i].dataset.id + ' が動いていない'));
  assert.equal(a.count(), before);
  assert.equal(a.byId.creatures.children.length, n);
});
test('motion: reduce-motion では全員静止（時刻が進んでも transform が変わらない）', () => {
  const a = boot({ reduce: true });
  a.step(0);
  const t0 = a.byId.creatures.children.map((b) => b.style.transform);
  assert.ok(t0.every((v) => /translate/.test(v)));
  a.win.listeners.resize.forEach((f) => f());
  a.step(5000);
  a.win.listeners.resize.forEach((f) => f());
  a.step(99999);
  assert.deepEqual(a.byId.creatures.children.map((b) => b.style.transform), t0);
});
