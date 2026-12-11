/* A Cast media LOAD needs a playable URL. Canvas's WebP encoder supplies VP8
 * keyframes, so one turn of the shared renderer becomes a local WebM. CAF owns
 * the media element, transport controls and display wakefulness as usual. */
'use strict';
const FireplaceMovie = (() => {
  function bytes(number, width) {
    const out = new Uint8Array(width);
    for (let i = width - 1; i >= 0; i--) {
      out[i] = number % 256;
      number = Math.floor(number / 256);
    }
    return out;
  }

  function uint(value) {
    let width = 1;
    while (value >= Math.pow(256, width)) width++;
    return bytes(value, width);
  }

  function element(id, ...parts) {
    const body = new Blob(parts);
    let width = 1;
    while (body.size >= Math.pow(128, width) - 1) width++;
    const size = bytes(body.size, width);
    size[0] |= 1 << (8 - width);
    return new Blob([uint(id), size, body]);
  }

  function number(id, value) { return element(id, uint(value)); }

  function vp8(canvas) {
    const uri = canvas.toDataURL('image/webp', 0.98);
    if (!uri.startsWith('data:image/webp;base64,')) return null;
    const riff = atob(uri.substring(uri.indexOf(',') + 1));
    for (let at = 12; at + 8 <= riff.length;) {
      const size = riff.charCodeAt(at + 4) + riff.charCodeAt(at + 5) * 256
        + riff.charCodeAt(at + 6) * 65536 + riff.charCodeAt(at + 7) * 16777216;
      const end = at + 8 + size;
      if (end > riff.length) break;
      if (riff.substr(at, 4) === 'VP8 ') {
        const payload = new Uint8Array(size);
        for (let i = 0; i < size; i++) payload[i] = riff.charCodeAt(at + 8 + i);
        return payload;
      }
      at = end + size % 2;
    }
    return null;
  }

  async function create(art, scene, current) {
    if (!art || !document.createElement('video').canPlayType('video/webm; codecs="vp8"')) return null;
    const renderer = art.create(scene);
    if (!renderer) return null;
    const canvas = document.createElement('canvas');
    canvas.width = art.width;
    canvas.height = art.height;
    const ctx = canvas.getContext('2d', {alpha: false});
    if (!ctx) return null;
    const image = ctx.createImageData(art.width, art.height);
    const pixels = new Uint32Array(image.data.buffer);
    const blocks = [];
    let began = performance.now();
    for (let i = 0; i < art.period; i++) {
      if (!current()) return null;
      pixels.set(renderer.draw(i));
      ctx.putImageData(image, 0, 0);
      const frame = vp8(canvas);
      if (!frame) return null;
      const time = Math.round(i * 1000 / art.fps);
      blocks.push(element(0xa3, new Uint8Array([0x81, time >> 8, time & 255, 0x80]), frame));
      // Leave the Cast message loop responsive to a stop or a new scene.
      if (performance.now() - began > 20) {
        await new Promise(resolve => setTimeout(resolve, 0));
        began = performance.now();
      }
    }
    const header = element(0x1a45dfa3, number(0x4286, 1), number(0x42f7, 1),
      number(0x42f2, 4), number(0x42f3, 8), element(0x4282, 'webm'), number(0x4287, 2), number(0x4285, 2));
    const duration = new ArrayBuffer(8);
    new DataView(duration).setFloat64(0, art.period * 1000 / art.fps);
    const info = element(0x1549a966, number(0x2ad7b1, 1000000), element(0x4489, duration),
      element(0x4d80, 'Portage'), element(0x5741, 'Portage'));
    const track = element(0xae, number(0xd7, 1), number(0x73c5, 1), number(0x83, 1),
      number(0x23e383, 1000000000 / art.fps), element(0x86, 'V_VP8'),
      element(0xe0, number(0xb0, art.width), number(0xba, art.height)));
    const cluster = element(0x1f43b675, number(0xe7, 0), ...blocks);
    return new Blob([header, element(0x18538067, info, element(0x1654ae6b, track), cluster)], {type: 'video/webm'});
  }
  return {create};
})();
