'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
global.MediaSource = function () {};
const {MkvDemuxer} = require('../mkv-engine.js');
const concat = (...parts) => Buffer.concat(parts.map(p => Buffer.from(p)));
const hex = s => Buffer.from(s, 'hex');
function size(n) {
  let width = 1;
  while (n >= 2 ** (7 * width) - 1) width++;
  const b = Buffer.alloc(width); b.writeUIntBE(n, 0, width); b[0] |= 1 << (8 - width); return b;
}
const el = (id, ...body) => {const b = concat(...body); return concat(hex(id), size(b.length), b);};
const uint = (id, n) => el(id, [n]);
const tracks = el('1654ae6b', el('ae', uint('d7', 1), uint('83', 1), el('86', Buffer.from('V_AV1')),
  el('e0', el('b0', hex('0780')), el('ba', hex('0438')))));
const fonts = el('1941a469', el('61a7', el('466e', Buffer.from('font.ttf')), el('465c', Buffer.alloc(3 * 1024 * 1024))));
const cluster = el('1f43b675', uint('e7', 0), el('ec', Buffer.alloc(32)));
const bytes = concat(el('1a45dfa3'), el('18538067', el('1549a966', el('2ad7b1', hex('0f4240'))), tracks, fonts, cluster));
const clusterAt = bytes.length - cluster.length;
const window_ = 256 * 1024;

test('attachments before the first cluster are skipped, not read', () => {
  const demux = new MkvDemuxer();
  assert.equal(demux.parseHeader(bytes.subarray(0, window_), 0), false);
  assert.equal(demux.headerNext, clusterAt);
  assert.equal(demux.parseHeader(bytes.subarray(clusterAt, clusterAt + window_), clusterAt), true);
  assert.equal(demux.firstClusterOffset, clusterAt);
  assert.deepEqual(demux.tracks.map(t => t.codecId), ['V_AV1']);
});

test('a wider window after a short one keeps one copy of each track', () => {
  const demux = new MkvDemuxer();
  const head = concat(el('1a45dfa3'), el('18538067', tracks, el('ec', Buffer.alloc(window_)), cluster));
  assert.equal(demux.parseHeader(head.subarray(0, 64), 0), false);
  assert.equal(demux.parseHeader(head.subarray(0, 128), 0), false);
  assert.equal(demux.parseHeader(head, 0), true);
  assert.equal(demux.tracks.length, 1);
});

test('a whole file in one window still parses', () => {
  const demux = new MkvDemuxer();
  assert.equal(demux.parseHeader(bytes), true);
  assert.equal(demux.firstClusterOffset, clusterAt);
});
