'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function world(options) {
  const made = [], reads = {layout: 0, rect: 0};
  function node(tag) {
    const n = {
      tag, style: {}, children: [], parentNode: null, animations: [],
      get offsetHeight() { reads.layout++; return 0; },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = null; return child; },
      set textContent(text) { this.children = []; this.text = text; },
      get textContent() { return this.text != null ? this.text : this.children.map((c) => c.textContent).join(''); }
    };
    if (options.animate) n.animate = function (keyframes, timing) { const a = {keyframes, timing, cancelled: false, cancel() { this.cancelled = true; }}; n.animations.push(a); return a; };
    if (tag === 'style') {
      n.sheet = {cssRules: [], insertRule(rule, at) { this.cssRules.splice(at, 0, {name: /keyframes ([^{\s]+)\{/.exec(rule)[1], text: rule}); }, deleteRule(at) { this.cssRules.splice(at, 1); }};
    }
    made.push(n);
    return n;
  }
  const sandbox = {
    document: {createElement: node, createTextNode: (text) => ({textContent: text}), body: node('body'), head: node('head')},
    setTimeout: () => ({}), clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext('Math.random = (function (values) { return function () { return values.length ? values.shift() : 0.5; }; })(' + JSON.stringify(options.randoms || []) + ');', sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'watch-lines.js'), 'utf8'), sandbox);
  const video = {videoWidth: 1920, videoHeight: 1080, readyState: 4, getBoundingClientRect: () => { reads.rect++; return {left: 0, top: 0, width: 1920, height: 1080}; }};
  const layer = new sandbox.PortageWatchLines.Layer({video: () => video, emoji: 'emoji/'});
  return {layer, lines: sandbox.PortageWatchLines, made, reads, sheet: () => made.filter((n) => n.tag === 'style').map((n) => n.sheet)[0]};
}

const EM = 1080 * 0.029, RISE = 778;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('each reaction is one linear transform and opacity animation sampled from the shared motion', function () {
  const w = world({animate: true, randoms: [0, 0, 0.5, 0.5]});
  w.layer.react({id: 'a', name: 'Jonas', emoji: '😂'});
  w.layer.react({id: 'b', name: 'Sara', emoji: '❤️'});
  const [a, b] = w.layer.rising.children;
  assert.strictEqual(a.animations.length, 1);
  assert.deepStrictEqual(plain(a.animations[0].timing), {duration: 2720, easing: 'linear', fill: 'forwards'});
  assert.strictEqual(b.animations[0].timing.duration, 3200);
  assert.deepStrictEqual(plain(a.animations[0].keyframes), plain(w.lines.frames(2.72, 0, EM, RISE)));
  const frames = a.animations[0].keyframes;
  assert.strictEqual(frames[0].transform, 'translate(' + ((-2.85 - 0.25) * EM).toFixed(2) + 'px,0.00px) scale(1.45)');
  assert.ok(/px,-778\.00px\) scale\(1\)$/.test(frames[frames.length - 1].transform));
  assert.strictEqual(frames[frames.length - 1].opacity, '0.000');
  frames.forEach((f) => assert.deepStrictEqual(plain(Object.keys(f).sort()), ['offset', 'opacity', 'transform']));
  assert.ok(frames.every((f, i) => !i || f.offset > frames[i - 1].offset));
  assert.deepStrictEqual(plain(a.children.map((c) => c.tag)), ['div', 'span'], 'face and label, no nested animated wrappers');
});

test('the motion fans out linearly from one point while the rise eases out', function () {
  const lines = world({animate: true}).lines;
  assert.ok(Math.abs(lines.motion(0.375, 2.72, 0).shiftEm - (-2.85 + (-7.85 + 2.85) * (0.375 / 2.72))) < 1e-9);
  assert.strictEqual(lines.motion(0, 2.72, 0.618).shiftEm, -2.54 - 0.25);
  assert.strictEqual(lines.motion(1.36, 2.72, 0).rise, lines.motion(1.6, 3.2, 1).rise);
  assert.strictEqual(lines.motion(0.45, 3.2, 0).scale, 1);
  assert.strictEqual(lines.motion(0, 3.2, 0).scale, 1.45);
  assert.strictEqual(lines.motion(3.2 - 0.9, 3.2, 0).alpha, 1);
  assert.ok(lines.motion(3.2, 3.2, 0).alpha < 1e-9);
});

test('a new reaction neither forces a reflow nor reads the picture rectangle again', function () {
  const w = world({animate: true});
  w.layer.react({id: 'first', name: 'J', emoji: '🔥'});
  const rect = w.reads.rect;
  for (let i = 0; i < 20; i++) w.layer.react({id: 'r' + i, name: 'J', emoji: '🔥'});
  assert.strictEqual(w.reads.layout, 0);
  assert.strictEqual(w.reads.rect, rect);
});

test('each reaction takes a direction well apart from the one before', function () {
  const randoms = [];
  for (let i = 0; i < 8; i++) randoms.push((i * 0.37) % 1, 0.5);
  const w = world({animate: true, randoms});
  const spreads = [];
  for (let i = 0; i < 8; i++) { w.layer.react({id: 'r' + i, name: 'J', emoji: '🔥'}); spreads.push(w.layer.spread); }
  spreads.forEach((s, i) => { if (i) assert.ok(Math.abs(s - spreads[i - 1]) >= 0.32, spreads.join()); });
  const sorted = spreads.slice().sort((x, y) => x - y);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] < 0.25, 'no wide hole in the fan: ' + sorted);
});

test('up to thirty-two reactions rise at once and a dropped one stops its animation', function () {
  const w = world({animate: true});
  for (let i = 0; i < 40; i++) w.layer.react({id: 'c' + i, name: 'J', emoji: '🔥'});
  assert.strictEqual(w.layer.rising.children.length, 32);
  assert.strictEqual(w.layer.reactions.length, 32);
  const dropped = w.made.filter((n) => n.animations.length && !n.parentNode);
  assert.strictEqual(dropped.length, 8);
  assert.ok(dropped.every((n) => n.animations[0].cancelled));
});

test('without Web Animations a reaction gets its own keyframes rule, removed when it leaves', function () {
  const w = world({animate: false, randoms: [0, 0]});
  w.layer.react({id: 'a', name: 'J', emoji: '🔥'});
  const sheet = w.sheet(), node = w.layer.rising.children[0];
  assert.deepStrictEqual(plain(sheet.cssRules.map((r) => r.name)), ['pwl-r1', 'pwl-r1']);
  assert.strictEqual(node.style.animation, 'pwl-r1 2.72s linear both');
  assert.ok(sheet.cssRules[0].text.indexOf('0.000%{-webkit-transform:translate(') > 0);
  w.layer.clear();
  assert.strictEqual(sheet.cssRules.length, 0);
});

test('preload loads the rail emoji once each and later reactions reuse them', function () {
  const w = world({animate: true});
  w.layer.handle({type: 'together', op: 'preload', emoji: ['😂', '🔥', 'text', '😂', 42, '❤️']});
  w.layer.handle({type: 'together', op: 'preload', emoji: 'not a list'});
  const loaded = () => w.made.filter((n) => n.tag === 'img' && !n.parentNode).map((n) => n.src);
  assert.deepStrictEqual(plain(loaded()), ['emoji/emoji_u1f602.png', 'emoji/emoji_u1f525.png', 'emoji/emoji_u2764.png']);
  w.layer.react({id: 'x', name: 'J', emoji: '😂'});
  assert.strictEqual(loaded().length, 3, 'a preloaded emoji is not fetched again');
});
