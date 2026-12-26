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
  ['field', 'water', 'slide', 'particleLayer', 'creatures', 'particles', 'lamp', 'card', 'cardName', 'cardText', 'scope', 'magText', 'focus', 'light', 'obj10', 'obj20', 'obj40', 'scaleText', 'scaleLine', 'noteList', 'noteCount', 'noteStamp'].forEach((id) => { byId[id] = fakeEl(id); });
  const draws = { arc: 0, clear: 0, trail: 0, trailNow: 0, trailMax: 0 };      // trail: サンタの軌跡の点（描画ごとの最大も記録）
  byId.particles.getContext = () => ({
    setTransform() {}, clearRect() { draws.clear++; draws.trailNow = 0; }, beginPath() {}, stroke() {}, arc() { draws.arc++; },
    fill() {                                                           // 色は fill の時点のもので決まる（arc は経路を作るだけ）
      if (this.fillStyle === win.Microbe.Data.CONFIG.TRAIL.COLOR) { draws.trail++; draws.trailMax = Math.max(draws.trailMax, ++draws.trailNow); }
    }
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
  const count = () => Object.keys(win.listeners).concat(Object.keys(byId.field.listeners), Object.keys(byId.creatures.listeners), Object.keys(byId.scope.listeners))
    .length + [win, byId.field, byId.creatures, byId.scope].reduce((n, o) => n + Object.values(o.listeners).reduce((a, l) => a + l.length, 0), 0);
  const fire = (o, type, e) => (o.listeners[type] || []).forEach((f) => f(e));
  return { byId, win, draws, step, count, fire };
}

test('起動: リスナーは固定11本（window 5 / field 3 / creatures 1 / 操作盤 2）', () => {
  const a = boot();
  const n = (o) => Object.values(o.listeners).reduce((x, l) => x + l.length, 0);
  assert.deepEqual(Object.keys(a.win.listeners).sort(), ['keydown', 'pointercancel', 'pointermove', 'pointerup', 'resize']);
  assert.deepEqual([n(a.win), n(a.byId.field), n(a.byId.creatures), n(a.byId.scope)], [5, 3, 1, 2]);
  assert.equal(a.count() - Object.keys(a.win.listeners).length - Object.keys(a.byId.field.listeners).length - Object.keys(a.byId.creatures.listeners).length - Object.keys(a.byId.scope.listeners).length, 11);
});

test('波紋を100回出してもリスナーは増えず、同時存在は RIPPLE_MAX 以下', () => {
  const a = boot();
  const before = a.count();
  for (let i = 0; i < 100; i++) {          // 動かさずに押して離す = クリック。波紋は離した時に出る
    a.fire(a.byId.field, 'pointerdown', { pointerId: 1, clientX: i, clientY: i });
    a.fire(a.win, 'pointerup', { pointerId: 1, type: 'pointerup' });
  }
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

// ---------- 顕微鏡操作（起動したアプリでの確認） ----------
const bugImg = (a, i) => a.byId.creatures.children[i].children[0];
const ripples = (a) => a.byId.field.children.filter((c) => c.className === 'ripple').length;
const frames = (a, n, from) => { for (let i = 1; i <= n; i++) a.step((from || 0) + i * 16.7); return (from || 0) + n * 16.7; };
const press = (a, id, x, y) => a.fire(a.byId.field, 'pointerdown', { pointerId: id, clientX: x, clientY: y });
const move = (a, id, x, y) => a.fire(a.win, 'pointermove', { pointerId: id, pointerType: 'touch', clientX: x, clientY: y });
const lift = (a, id) => a.fire(a.win, 'pointerup', { pointerId: id, type: 'pointerup' });
const clickBug = (a, i) => a.fire(a.byId.creatures, 'click', { target: a.byId.creatures.children[i] });

test('ドラッグ: 視野が動き、波紋・名前カード・パララックスは出ない（クリックと区別）', () => {
  const a = boot();
  a.step(0);
  const w0 = a.byId.water.style.transform, par0 = a.byId.creatures.style.transform;
  press(a, 1, 300, 300);
  for (let x = 310; x <= 380; x += 10) move(a, 1, x, 300);
  lift(a, 1);
  clickBug(a, 0);                                   // ドラッグ直後に届く click は無視される
  frames(a, 3);
  assert.equal(ripples(a), 0);
  assert.ok(!a.byId.card.classes.has('show'));
  assert.notEqual(a.byId.water.style.transform, w0);
  assert.equal(a.byId.creatures.style.transform, par0, 'ドラッグ中にパララックスが動いている');
  // 右へ引くと内容が指に付いてくる＝視野中心は左へ（cx<0）。水面は translate(-cx*size) で右へ寄る
  const m = /scale\([\d.]+\) translate\((-?[\d.]+)px/.exec(a.byId.water.style.transform);
  assert.ok(Number(m[1]) > 0, 'translate=' + m[1]);
});
test('ドラッグ後の次のクリックは通常どおり反応する（抑制が残らない）', () => {
  const a = boot();
  a.step(0);
  press(a, 1, 100, 100); move(a, 1, 200, 100); lift(a, 1);
  press(a, 2, 300, 300); lift(a, 2);
  clickBug(a, 2);
  assert.equal(ripples(a), 1);
  assert.ok(a.byId.card.classes.has('show'));
  assert.equal(a.byId.cardName.textContent, 'ボルボックス');
});
test('クリック: しきい値未満の揺れはクリック扱いで、波紋は離した位置に出る', () => {
  const a = boot();
  a.step(0);
  press(a, 1, 300, 300); move(a, 1, 303, 302);
  assert.equal(ripples(a), 0);                      // 押した時点ではまだ出さない（ドラッグかもしれない）
  lift(a, 1);
  assert.equal(ripples(a), 1);
  const r = a.byId.field.children.find((c) => c.className === 'ripple');
  assert.equal(r.style.left, '300px');
  a.fire(a.win, 'pointercancel', { pointerId: 9, type: 'pointercancel' });
  press(a, 3, 10, 10); a.fire(a.win, 'pointercancel', { pointerId: 3, type: 'pointercancel' });
  assert.equal(ripples(a), 1, 'cancel では波紋を出さない');
});
test('ドラッグ中に矩形を読み直さない（レイアウト読み取りは増えない）', () => {
  const a = boot();
  a.step(0);
  press(a, 1, 300, 300);
  const base = a.byId.field.reads;
  for (let i = 0; i < 300; i++) move(a, 1, 300 + i % 40, 300);
  lift(a, 1);
  frames(a, 5);
  assert.equal(a.byId.field.reads - base, 0);
});
test('マウスのボタンがウィンドウ外で離されたら、次の移動でドラッグを終える', () => {
  const a = boot();
  a.step(0);
  press(a, 1, 300, 300); move(a, 1, 360, 300);
  frames(a, 3);
  const viewPart = () => a.byId.water.style.transform.replace(/^translate\([^)]*\) /, '');   // パララックス(先頭の translate)を除く
  const w = viewPart();
  assert.notEqual(w, 'scale(1.0000) translate(0.00px,0.00px)');
  a.fire(a.win, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 400, clientY: 300 });
  a.fire(a.win, 'pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX: 500, clientY: 300 });
  frames(a, 3, 100);
  assert.equal(viewPart(), w, '離した後に視野が動いている');
});

test('ホイール: 既定のスクロールを止めて拡大し、倍率表示と生物の実寸が変わる', () => {
  const a = boot();
  a.step(0);
  assert.equal(a.byId.magText.textContent, '×10');
  const w0 = a.byId.creatures.children[0].style.width;
  let prevented = 0;
  a.fire(a.byId.field, 'wheel', { clientX: 300, clientY: 300, deltaY: -120, deltaMode: 0, preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  frames(a, 120);
  const mag = Number(a.byId.magText.textContent.slice(1));
  assert.ok(mag > 10 && mag <= 40, 'mag=' + mag);
  assert.ok(parseInt(a.byId.creatures.children[0].style.width, 10) > parseInt(w0, 10));
  for (let i = 0; i < 40; i++) a.fire(a.byId.field, 'wheel', { clientX: 300, clientY: 300, deltaY: -120, deltaMode: 0, preventDefault() {} });
  frames(a, 200, 2000);
  assert.equal(a.byId.magText.textContent, '×40');
  assert.equal(a.byId.obj40.className, 'obj on');
  assert.equal(a.byId.obj10.className, 'obj');
});
test('ピンチ: 2本指を広げると拡大し、波紋・名前カードは出ない', () => {
  const a = boot();
  a.step(0);
  press(a, 1, 250, 300); press(a, 2, 350, 300);
  move(a, 1, 200, 300); move(a, 2, 400, 300);
  lift(a, 1); lift(a, 2);
  clickBug(a, 0);
  frames(a, 120);
  assert.ok(Number(a.byId.magText.textContent.slice(1)) > 10);
  assert.equal(ripples(a), 0);
  assert.ok(!a.byId.card.classes.has('show'));
  // ピンチが終わった後の1本指のタップは通常どおり
  press(a, 5, 300, 300); lift(a, 5); clickBug(a, 1);
  assert.equal(ripples(a), 1);
  assert.ok(a.byId.card.classes.has('show'));
});
test('対物レンズボタン: ×40 で倍率が合い、リセットで ×10・ピント・光量が初期値に戻る', () => {
  const a = boot();
  a.step(0);
  const obj = Object.assign(fakeEl('b'), { className: 'obj', dataset: { mag: '40' } });
  a.fire(a.byId.scope, 'click', { target: obj });
  frames(a, 150);
  assert.equal(a.byId.magText.textContent, '×40');
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.9' } });
  a.fire(a.byId.scope, 'input', { target: { id: 'light', value: '0.4' } });
  frames(a, 3, 3000);
  const reset = Object.assign(fakeEl('r'), { className: 'reset' });
  a.fire(a.byId.scope, 'click', { target: reset });
  frames(a, 150, 4000);
  assert.equal(a.byId.magText.textContent, '×10');
  assert.equal(a.byId.focus.value, '0.5');
  assert.equal(a.byId.light.value, '1');
  assert.equal(Number(a.byId.lamp.style.opacity), 0);
});
test('キー: 矢印で視野が動き、スライダー上の矢印は無視・Ctrl 付きも無視・0 で戻る', () => {
  const a = boot();
  a.step(0);
  const key = (k, extra) => { const e = Object.assign({ key: k, target: { tagName: 'BODY' }, preventDefault() { e.prevented = true; } }, extra); a.fire(a.win, 'keydown', e); return e; };
  const w0 = a.byId.water.style.transform;
  assert.ok(key('ArrowRight').prevented);
  frames(a, 60);
  const w1 = a.byId.water.style.transform;
  assert.notEqual(w1, w0);
  key('ArrowLeft', { target: { tagName: 'INPUT' } });
  key('ArrowLeft', { ctrlKey: true });
  frames(a, 60, 2000);
  assert.equal(a.byId.water.style.transform, w1, '無視されるべき入力で動いた');
  assert.ok(!key('x').prevented);
  key('0');
  frames(a, 150, 4000);
  assert.match(a.byId.water.style.transform, /translate\(-?0\.00px,-?0\.00px\) scale\(1\.0000\) translate\(-?0\.00px,-?0\.00px\)/);
});
test('ピント: Q/E とスライダーで変わり、合った生物だけ鮮明・他はぼける（×40）', () => {
  const a = boot();
  a.step(0);
  assert.ok([0, 1, 2, 3, 4].every((i) => !/blur/.test(bugImg(a, i).style.filter)), '初期は全員鮮明');
  const obj = Object.assign(fakeEl('b'), { className: 'obj', dataset: { mag: '40' } });
  a.fire(a.byId.scope, 'click', { target: obj });
  frames(a, 150);
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.42' } });       // カイアシ類の奥行き
  frames(a, 3, 3000);
  assert.ok(!/blur/.test(bugImg(a, 1).style.filter), 'ピントの合った生物がぼけている');
  assert.ok(/blur\(/.test(bugImg(a, 2).style.filter), '遠い生物がぼけていない');
  assert.ok(/drop-shadow/.test(bugImg(a, 2).style.filter), '影が消えている');
  a.fire(a.win, 'keydown', { key: 'e', target: { tagName: 'BODY' }, preventDefault() {} });
  frames(a, 3, 4000);
  assert.equal(a.byId.focus.value, '0.46');                                          // スライダー表示も追従
  assert.ok(!/blur/.test(bugImg(a, 3).style.filter));
});
test('光量: スライダーで暗く/明るくなり、既定では何も重ならない', () => {
  const a = boot();
  a.step(0);
  assert.equal(Number(a.byId.lamp.style.opacity), 0);
  a.fire(a.byId.scope, 'input', { target: { id: 'light', value: '0.4' } });
  frames(a, 2, 100);
  assert.equal(a.byId.lamp.style.backgroundColor, 'rgb(0,0,0)');
  assert.ok(Number(a.byId.lamp.style.opacity) > 0.4);
  a.fire(a.byId.scope, 'input', { target: { id: 'light', value: '1.2' } });
  frames(a, 2, 200);
  assert.notEqual(a.byId.lamp.style.backgroundColor, 'rgb(0,0,0)');
  assert.ok(Number(a.byId.lamp.style.opacity) > 0);
  a.fire(a.byId.scope, 'input', { target: { id: 'light', value: 'abc' } });          // 不正な値は既定へ
  frames(a, 2, 300);
  assert.equal(Number(a.byId.lamp.style.opacity), 0);
});

test('処理集中: 操作が止まれば、表示・フォーカス・水面の書き込みも止まる', () => {
  const a = boot();
  a.step(0);
  const Sim = a.win.Microbe.Sim, calls = { hud: 0, view: 0, layer: 0 };
  ['magLabel', 'viewStep', 'layerOffset'].forEach((n, i) => {
    const o = Sim[n], k = ['hud', 'view', 'layer'][i];
    Sim[n] = function () { calls[k]++; return o.apply(this, arguments); };
  });
  frames(a, 120);
  assert.deepEqual(calls, { hud: 0, view: 0, layer: 0 });
  a.fire(a.byId.field, 'wheel', { clientX: 300, clientY: 300, deltaY: -200, deltaMode: 0, preventDefault() {} });
  const t = frames(a, 100, 2000);
  assert.ok(calls.view > 0 && calls.hud > 0 && calls.layer > 0);
  const settledAt = { ...calls };
  frames(a, 200, t);
  assert.deepEqual(calls, settledAt);
});
test('処理集中: 操作を何百回しても rAF は1フレームにつき1本、リスナーと要素は増えない', () => {
  const a = boot();
  a.step(0);
  const before = a.count(), kids = a.byId.creatures.children.length, fieldKids = a.byId.field.children.length;
  const raf0 = a.win.rafCalls;
  for (let i = 0; i < 200; i++) {
    a.fire(a.byId.field, 'wheel', { clientX: 300, clientY: 300, deltaY: i % 2 ? -50 : 50, deltaMode: 0, preventDefault() {} });
    a.fire(a.win, 'keydown', { key: 'ArrowUp', target: { tagName: 'BODY' }, preventDefault() {} });
    a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: String((i % 100) / 100) } });
    press(a, 1, 300, 300); move(a, 1, 320 + i % 10, 300); lift(a, 1);
  }
  frames(a, 30);
  assert.equal(a.win.rafCalls - raf0, 30);
  assert.equal(a.count(), before);
  assert.equal(a.byId.creatures.children.length, kids);
  assert.ok(a.byId.field.children.length <= fieldKids + 6);   // 波紋は RIPPLE_MAX まで
});
test('処理集中: 拡大すると粒子の描画は視野内だけに絞られる（×40 は ×10 より少ない）', () => {
  const run = (zoomed) => {
    const a = boot();
    a.step(0);
    if (zoomed) {
      a.fire(a.byId.scope, 'click', { target: Object.assign(fakeEl('b'), { className: 'obj', dataset: { mag: '40' } }) });
      frames(a, 200);
    }
    const n0 = a.draws.arc;
    for (let i = 0; i < 30; i++) a.step(5000 + i * 33.4);
    return a.draws.arc - n0;
  };
  const wide = run(false), zoomed = run(true);
  assert.ok(wide > 0 && zoomed > 0);
  assert.ok(zoomed < wide * 0.5, 'wide=' + wide + ' zoomed=' + zoomed);
});
test('reduce-motion: 操作は即時反映（イージングなし）で、操作のたびに1フレームだけ描きループは回さない', () => {
  const a = boot({ reduce: true });
  a.step(0);
  assert.equal(a.win.raf, null);
  a.fire(a.byId.field, 'wheel', { clientX: 300, clientY: 300, deltaY: -400, deltaMode: 0, preventDefault() {} });
  assert.ok(a.win.raf, '操作で1フレーム予約される');
  a.step(10);
  assert.equal(a.win.raf, null);
  const mag = Number(a.byId.magText.textContent.slice(1));
  assert.ok(mag > 10, 'mag=' + mag);
  const w = a.byId.creatures.children[0].style.transform;
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.95' } });
  a.step(20);
  assert.equal(a.win.raf, null);
  assert.equal(a.byId.focus.value, '0.95');
  assert.equal(a.byId.creatures.children[0].style.transform, w, '生物は静止したまま');
});
test('操作盤: 倍率・対物レンズ・ピント・光量・リセットが HTML にあり、右下に固定される', () => {
  ['magText', 'obj10', 'obj20', 'obj40', 'focus', 'light', 'reset'].forEach((id) => assert.ok(new RegExp('id="' + id + '"').test(html), id));
  assert.match(html, /\.scope \{[^}]*position: fixed;[^}]*right:[^}]*bottom:/);
  assert.match(html, /@media \(pointer: coarse\)/);                // タッチ向けに大きく
  assert.match(html, /touch-action: none/);                        // ドラッグ/ピンチを自前で処理
});

// ---------- 観察の工夫（スケールバー・観察ノート・隠し微生物・標本ラベル・サンタの軌跡） ----------
const keyDown = (a, k) => a.fire(a.win, 'keydown', { key: k, target: { tagName: 'BODY' }, preventDefault() {} });
const objective = (a, mag) => a.fire(a.byId.scope, 'click', { target: Object.assign(fakeEl('b'), { className: 'obj', dataset: { mag: String(mag) } }) });
const clickId = (a, id) => a.fire(a.byId.creatures, 'click', { target: a.byId.creatures.children.find((b) => b.dataset.id === id) });
const rows = (a) => a.byId.noteList.children;
function bootPure() {                                                 // data/sim だけを DOM なしで読む
  const c = vm.createContext({});
  ['data', 'sim'].forEach((n) => vm.runInContext(block(n), c, { filename: n + '.js' }));
  return c.Microbe;
}
// ×40 にして酵母の近くへ寄せる（×40 では矢印1回 0.03 だけ動く。酵母は (-0.20,0.17) 付近）。ピントは呼び出し側で合わせる
function toYeast(a) {
  objective(a, 40);
  frames(a, 150);
  for (let i = 0; i < 3; i++) { keyDown(a, 'ArrowLeft'); keyDown(a, 'ArrowDown'); }
  return frames(a, 150, 3000);
}
const yeastEl = (a) => a.byId.creatures.children.find((b) => b.dataset.id === 'yeast');

test('スケールバー: ×10 は 200 µm、×40 は 100 µm。倍率に応じて長さと表記が変わり、視野の1/4を超えない', () => {
  const a = boot();
  a.step(0);
  assert.equal(a.byId.scaleText.textContent, '200 µm');
  assert.equal(a.byId.scaleLine.style.width, '60px');                // 視野600px・2000µm → 3.33µm/px
  objective(a, 40);
  frames(a, 150);
  assert.equal(a.byId.scaleText.textContent, '100 µm');
  assert.ok(parseInt(a.byId.scaleLine.style.width, 10) <= 150);
  assert.equal(a.byId.scaleLine.style.width, '120px');
});
test('スケールバー: 操作が止まれば計算も書き込みも止まる', () => {
  const a = boot();
  a.step(0);
  const Sim = a.win.Microbe.Sim, orig = Sim.scaleBar;
  let calls = 0;
  Sim.scaleBar = function () { calls++; return orig.apply(this, arguments); };
  frames(a, 120);
  assert.equal(calls, 0);
  objective(a, 20);
  const t = frames(a, 100, 2000);
  assert.ok(calls > 0);
  const n = calls;
  frames(a, 200, t);
  assert.equal(calls, n);
});

test('観察ノート: 初期は5種＋隠し1行が「？？？」。クリックで 種名・時刻(HH:MM)・倍率 が記録され、同じ種は増えない', () => {
  const a = boot();
  assert.equal(rows(a).length, 6);
  assert.ok(rows(a).every((r) => r.children[0].textContent === '？？？'));
  assert.match(html, /id="noteCount"[^>]*>0\/5</);                    // 初期表示は HTML 側
  a.step(0);
  objective(a, 20);
  frames(a, 150);
  clickId(a, 'diatom');
  const r = rows(a)[4];                                               // 珪藻は5番目
  assert.equal(r.children[0].textContent, '珪藻');
  assert.match(r.children[1].textContent, /^×20 \d\d:\d\d$/);
  assert.equal(a.byId.noteCount.textContent, '1/5');
  const t1 = r.children[1].textContent;
  objective(a, 40);
  frames(a, 150, 3000);
  clickId(a, 'diatom');                                               // 2回目は最初の記録のまま
  assert.equal(r.children[1].textContent, t1);
  assert.equal(a.byId.noteCount.textContent, '1/5');
});
test('観察ノート: 5種そろうと「観察完了」が出て、最後のカードにも添えられる。それまでは出ない', () => {
  const a = boot();
  a.step(0);
  ['daphnia', 'copepod', 'volvox', 'euglena'].forEach((id) => clickId(a, id));
  assert.equal(a.byId.noteCount.textContent, '4/5');
  assert.ok(!/ on/.test(' ' + a.byId.noteStamp.className));
  assert.ok(!/観察完了/.test(a.byId.cardText.textContent));
  clickId(a, 'diatom');
  assert.equal(a.byId.noteCount.textContent, '5/5');
  assert.equal(a.byId.noteStamp.className, 'nb-stamp on');
  assert.equal(a.byId.noteStamp.textContent, '観察完了');
  assert.match(a.byId.cardText.textContent, /観察完了/);
  clickId(a, 'daphnia');                                              // 再クリックで完了表示は繰り返さない
  assert.ok(!/観察完了/.test(a.byId.cardText.textContent));
});

test('隠し微生物: 既定の視野では要素も作られず、100フレーム回しても生物は5体・リスナーも増えない', () => {
  const a = boot();
  a.step(0);
  const before = a.count();
  frames(a, 100);
  objective(a, 20);                                                   // ×20 でも見えない
  frames(a, 150, 3000);
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.78' } });
  frames(a, 20, 6000);
  assert.equal(a.byId.creatures.children.length, 5);
  assert.equal(yeastEl(a), undefined);
  assert.equal(a.count(), before);
});
test('隠し微生物: ×40 でピントが合うと現れて触れる。ピントを外すと消えて触れない。発見は5種に数えない', () => {
  const a = boot();
  a.step(0);
  toYeast(a);
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.2' } });    // ピント外れ
  frames(a, 5, 6000);
  assert.equal(yeastEl(a), undefined, 'ピントが外れている間は現れない');
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.78' } });
  frames(a, 5, 6100);
  const y = yeastEl(a);
  assert.ok(y, '現れていない');
  assert.equal(a.byId.creatures.children.length, 6);
  assert.match(y.className, /\blive\b/);
  assert.equal(y.style.opacity, '1.000');
  clickId(a, 'yeast');
  assert.equal(rows(a)[5].children[0].textContent, '★ 酵母（雪だるま）');
  assert.match(rows(a)[5].children[1].textContent, /^×40 \d\d:\d\d$/);
  assert.equal(a.byId.noteCount.textContent, '0/5', '隠しは5種に数えない');
  assert.equal(a.byId.cardName.textContent, '酵母（雪だるま）');
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.2' } });
  frames(a, 5, 6200);
  assert.ok(!/\blive\b/.test(y.className));
  assert.equal(y.style.opacity, '0');
  assert.equal(y.tabIndex, -1);
});
test('隠し微生物: 見えていない間は触れない（クリックが届いても記録しない）。見えない間は transform を書かない', () => {
  const a = boot();
  a.step(0);
  toYeast(a);
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.78' } });
  frames(a, 5, 6000);
  const y = yeastEl(a);
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.2' } });
  frames(a, 3, 6100);
  const t0 = y.style.transform;
  clickId(a, 'yeast');
  assert.equal(rows(a)[5].children[0].textContent, '？？？');
  frames(a, 60, 6200);
  assert.equal(y.style.transform, t0, '見えない間も書き込んでいる');
});
test('隠し微生物: 酵母は5種に含まれず、全員と重ならず視野内。奥行きは他と ×40 の被写界深度以上離れている', () => {
  const { Data, Sim } = bootPure();
  const S = Data.SECRET, dof40 = Data.CONFIG.FOCUS.DOF / 4;
  assert.ok(!Data.CREATURES.some((c) => c.id === S.id));
  Data.CREATURES.forEach((c) => {
    assert.ok(Math.abs(c.depth - S.depth) > dof40 * 2, c.id + ' と奥行きが近い');
    for (let t = 0; t < 1800; t += 0.25) assert.ok(Sim.pairGap(S, c, t, 0.85) >= 0, c.id + ' と重なる t=' + t);   // sim.test.js の配置テストと同じ指標
  });
  for (let t = 0; t < 1800; t += 0.25) assert.ok(Sim.edgeGap(S, t, 0.85) >= 0);
});

test('サンタの軌跡: 時間とともに点が増えるが、1回の描画で TRAIL.MAX 点を超えない（長時間でも）', () => {
  const a = boot();
  a.step(0);
  const MAX = a.win.Microbe.Data.CONFIG.TRAIL.MAX;
  frames(a, 60 * 60);                                                 // 約60秒
  assert.ok(a.draws.trail > 0, '軌跡が描かれていない');
  assert.ok(a.draws.trailMax > 5 && a.draws.trailMax <= MAX, 'max=' + a.draws.trailMax);
});
test('サンタの軌跡: reduce-motion では記録も描画もしない', () => {
  const a = boot({ reduce: true });
  a.step(0);
  a.win.listeners.resize.forEach((f) => f());
  for (let i = 1; i <= 30; i++) { a.win.listeners.resize.forEach((f) => f()); a.step(i * 500); }
  assert.ok(a.draws.clear > 0);
  assert.equal(a.draws.trail, 0);
});
test('軌跡の描画は粒子と同じ30fpsの間引きの中だけ（追加の rAF・canvas クリアは増えない）', () => {
  const a = boot();
  a.step(0);
  const c0 = a.draws.clear, r0 = a.win.rafCalls;
  for (let i = 1; i <= 60; i++) a.step(i * (1000 / 60));
  assert.ok(a.draws.clear - c0 >= 28 && a.draws.clear - c0 <= 32);
  assert.equal(a.win.rafCalls - r0, 60);
});

test('標本ラベル: 左上に「クリスマスの池」と採取日があり、操作を邪魔しない', () => {
  assert.match(html, /<div class="specimen"[^>]*>[\s\S]*クリスマスの池[\s\S]*12月24日/);
  assert.match(html, /\.specimen \{[^}]*position: fixed;[^}]*top:[^}]*left:/);
  assert.match(html, /\.specimen \{[^}]*pointer-events: none/);
  assert.match(html, /\.notebook \{[^}]*pointer-events: none/);
  assert.match(html, /\.scalebar \{[^}]*pointer-events: none/);
});
test('工夫を使い倒しても、リスナー11本・要素数・rAF 1本/フレームは変わらない', () => {
  const a = boot();
  a.step(0);
  const before = a.count();
  toYeast(a);
  a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: '0.78' } });
  frames(a, 5, 6000);
  const kids = a.byId.creatures.children.length, fieldKids = a.byId.field.children.length, items = rows(a).length;
  const raf0 = a.win.rafCalls;
  for (let i = 0; i < 300; i++) {
    ['daphnia', 'copepod', 'volvox', 'euglena', 'diatom', 'yeast'].forEach((id) => clickId(a, id));
    a.fire(a.byId.scope, 'input', { target: { id: 'focus', value: String(0.7 + (i % 10) / 100) } });
    keyDown(a, i % 2 ? '+' : '-');
  }
  frames(a, 30, 8000);
  assert.equal(a.win.rafCalls - raf0, 30);
  assert.equal(a.count(), before);
  assert.equal(a.byId.creatures.children.length, kids);
  assert.equal(rows(a).length, items);
  assert.ok(a.byId.field.children.length <= fieldKids + 6);
});
