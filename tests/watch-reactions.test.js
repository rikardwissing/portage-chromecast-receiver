'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function node(tag) {
  const writes = [];
  const style = new Proxy({}, {set(target, key, value) { writes.push([key, value]); target[key] = value; return true; }});
  return {
    tag, style, writes, children: [], parentNode: null, offsetHeight: 0,
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = null; return child; },
    set textContent(text) { this.children = []; this.text = text; },
    get textContent() { return this.text != null ? this.text : this.children.map((c) => c.textContent).join(''); }
  };
}

function layer(randoms) {
  const sandbox = {
    document: {createElement: node, createTextNode: (text) => ({textContent: text}), body: node('body')},
    setTimeout: () => ({}), clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext('Math.random = (function (values) { return function () { return values.length ? values.shift() : 0.5; }; })(' + JSON.stringify(randoms) + ');', sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'watch-lines.js'), 'utf8'), sandbox);
  const video = {videoWidth: 1920, videoHeight: 1080, readyState: 4, getBoundingClientRect: () => ({left: 0, top: 0, width: 1920, height: 1080})};
  return new sandbox.PortageWatchLines.Layer({video: () => video, emoji: 'emoji/'});
}

function drift(reaction) {
  const moves = reaction.children[0].writes.filter((w) => w[0] === 'transform').map((w) => +/translateX\((-?[\d.]+)em\)/.exec(w[1])[1]);
  return {from: moves[0], to: moves[moves.length - 1], style: reaction.children[0].style};
}

test('reactions leave one point and fan out linearly over their own rise', function () {
  const l = layer([0, 0, 0.5, 0.5]);
  l.react({id: 'a', name: 'Jonas', emoji: '😂'});
  l.react({id: 'b', name: 'Sara', emoji: '❤️'});
  const a = drift(l.rising.children[0]), b = drift(l.rising.children[1]);
  assert.deepStrictEqual([a.from, a.to], [-2.85, -7.85]);
  assert.deepStrictEqual([b.from, b.to], [-2.54, -1.36]);
  assert.strictEqual(a.style.transition, '-webkit-transform 2.72s linear,transform 2.72s linear');
  assert.strictEqual(b.style.transition, '-webkit-transform 3.2s linear,transform 3.2s linear');
  assert.strictEqual(l.rising.children[0].style.transform, 'translateY(-778px)');
});

test('each reaction takes a direction well apart from the one before', function () {
  const randoms = [];
  for (let i = 0; i < 8; i++) randoms.push((i * 0.37) % 1, 0.5);
  const l = layer(randoms);
  for (let i = 0; i < 8; i++) l.react({id: 'r' + i, name: 'J', emoji: '🔥'});
  const ends = l.rising.children.map((r) => drift(r).to);
  ends.forEach((to, i) => {
    assert.ok(to >= -7.85 && to <= 2.65, String(to));
    if (i) assert.ok(Math.abs(to - ends[i - 1]) >= 3.3, ends[i - 1] + ' then ' + to);
  });
  const sorted = ends.slice().sort((x, y) => x - y);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] < 2.6, 'no wide hole in the fan: ' + sorted);
  l.rising.children.forEach((r) => assert.ok(Math.abs(drift(r).from + 2.6) <= 0.25));
});

test('up to thirty-two reactions rise at once', function () {
  const l = layer([]);
  for (let i = 0; i < 40; i++) l.react({id: 'c' + i, name: 'J', emoji: '🔥'});
  assert.strictEqual(l.rising.children.length, 32);
  assert.strictEqual(l.reactions.length, 32);
});
