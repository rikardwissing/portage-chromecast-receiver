'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright-core');
const root = path.resolve(__dirname, '..');
const sdk = 'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';

test('CAF renders sender-defined scenes, loops locally and falls back to video', {timeout: 95000}, async () => {
  const caf = process.env.CAF_SCRIPT ? fs.readFileSync(process.env.CAF_SCRIPT) : Buffer.from(
    await (await fetch(sdk, {signal: AbortSignal.timeout(15000)})).arrayBuffer());
  const runs = [];
  for (let n = 256 * 144; n > 0; n -= 255) runs.push(Math.min(n, 255), 0);
  const scene = {id: 'sender-only', title: 'Sender test scene', version: 1, seed: 54,
    backdrop: {colors: [0xff112244], runs: Buffer.from(runs).toString('base64')},
    flame: {x: 124, base: 110, glow: [7, 2, 0], sway: 3, spacing: 5, colors: Array(8).fill(0xff35aaff)},
    lights: {kind: 'none'}, hearth: {kind: 'none'}};
  const fromSender = process.env.FIREPLACE_CATALOG ? JSON.parse(fs.readFileSync(process.env.FIREPLACE_CATALOG)) : [];
  let senderRequests = 0, sceneRequests = 0;
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname;
    if (name === '/scene.json') {
      sceneRequests++; res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify(scene)); return;
    }
    if (name === '/sender.m3u8') { senderRequests++; res.writeHead(404); res.end(); return; }
    const file = path.join(root, name === '/' ? 'index.html' : name);
    if (name !== '/caf.js' && !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', name === '/' ? 'text/html' : name.endsWith('.mp4') ? 'video/mp4' : 'application/javascript');
    const data = name === '/caf.js' ? caf : fs.readFileSync(file);
    res.end(name === '/' ? data.toString().replace(sdk, '/caf.js') : data);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required']});
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.evaluate(() => {
      const context = cast.framework.CastReceiverContext.getInstance();
      context.sendCustomMessage = () => {};
      const setOnDisconnect = context.setLastSenderDisconnectedHandler.bind(context);
      context.setLastSenderDisconnectedHandler = handler => {
        window.lastSenderDisconnected = handler;
        setOnDisconnect(handler);
      };
      window.manager = context.getPlayerManager();
      window.video = document.querySelector('cast-media-player').shadowRoot.querySelector('video');
      window.startScene = (scene, requestId) => {
        const url = location.origin + '/sender.m3u8';
        manager.load({type: 'LOAD', requestId, autoplay: true, media: {contentId: url, contentUrl: url,
          contentType: 'application/vnd.apple.mpegurl', streamType: 'LIVE', customData: {fireplaceScene: scene}}});
      };
    });
    const preflight = await page.evaluate(() => {
      const canvas = document.createElement('canvas'), plate = new Uint32Array(16*16).fill(0xff443322);
      const player = PortageFireplaceCanvas(canvas, PortageFireplace);
      player.start({width:16, height:16, fps:24, plate, draw(frame, stride) {
        const deadline = performance.now() + (stride < 4 ? 25 : 0);
        while (performance.now() < deadline) {} // simulate a receiver over its drawing budget
        return plate.subarray(0, plate.length/(stride*stride));
      }}, 2, true);
      const stats = [player.stride(), player.frames(), player.missedFrames(), player.position()];
      player.stop();
      return stats;
    });
    assert.deepEqual(preflight, [4, 1, 0, 2]);
    let last = '';
    for (const [index, definition] of [...fromSender, scene, {resource: 'scene.json'}].entries()) {
      await page.evaluate(([scene, index]) => startScene(scene, index + 1), [definition, index]);
      await page.waitForFunction(old => video.currentSrc.startsWith('blob:') && video.currentSrc !== old
        && video.videoWidth === 256 && !video.paused && video.currentTime > 0.3 && video.loop, last, {timeout: 15000});
      last = await page.evaluate(() => video.currentSrc);
      assert.equal(await page.evaluate(() => Math.round(video.duration)), 16);
      if (index === 0) {
        await page.evaluate(() => { window.framesAtStart = video.getVideoPlaybackQuality().totalVideoFrames; });
        await page.waitForFunction(() => video.getVideoPlaybackQuality().totalVideoFrames - framesAtStart > 256 && !video.paused,
          null, {timeout: 25000});
      }
      assert.equal(senderRequests, 0);
    }
    assert.equal(sceneRequests, 1);
    // A display without VP8 can keep its own canvas running with a local CAF clock.
    await page.evaluate(() => {
      const probe = HTMLMediaElement.prototype.canPlayType;
      HTMLMediaElement.prototype.canPlayType = function (mime) {
        return /vp8/i.test(mime) ? '' : probe.call(this, mime);
      };
    });
    await page.evaluate(scene => startScene(scene, 90), scene);
    await page.waitForFunction(() => video.currentSrc.endsWith('/fireplace-clock.mp4')
      && !video.paused && video.currentTime > 0.3 && !document.getElementById('fireplace').hidden);
    const frame = () => document.getElementById('fireplace').toDataURL();
    await page.evaluate(() => window.lastSenderDisconnected());
    const first = await page.evaluate(frame);
    await page.waitForFunction(old => document.getElementById('fireplace').toDataURL() !== old, first);
    await page.evaluate(() => manager.pause());
    await page.waitForFunction(() => video.paused);
    const paused = await page.evaluate(frame);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(await page.evaluate(frame), paused);
    await page.evaluate(() => manager.play());
    await page.waitForFunction(old => document.getElementById('fireplace').toDataURL() !== old, paused);
    const score = {version: 1, seed: 77, hearth: .5, wind: .1, water: 0, sparks: .4,
      parts: [{voice: 'felt', pan: 0, notes: [[0, 57, 3, .4]]}]};
    await page.evaluate(() => {
      window.audioElements = [];
      const create = document.createElement.bind(document);
      document.createElement = function (name, ...args) {
        const element = create(name, ...args);
        if (name === 'audio') audioElements.push(element);
        return element;
      };
    });
    await page.evaluate(scene => startScene(scene, 91), {...scene, score});
    await page.waitForFunction(() => video.currentSrc.startsWith('blob:') && !video.paused
      && video.currentTime > .3 && !document.getElementById('fireplace').hidden);
    assert.equal(await page.evaluate(async () => (await fetch(video.currentSrc)).headers.get('Content-Type')), 'audio/wav');
    assert.equal(await page.evaluate(() => video.duration), 16);
    assert.equal(await page.evaluate(() => manager.getMediaInformation().mediaCategory), 'VIDEO');
    // Simulate the full-screen audio artwork on a TV. Inspect the composited
    // viewport so a canvas updating behind the artwork cannot pass this test.
    const artwork = await page.addStyleTag({content:
      'cast-media-player { position:fixed; inset:0; z-index:9999; background:magenta; }'});
    await page.evaluate(() => manager.pause());
    await page.waitForFunction(() => video.paused);
    await page.setViewportSize({width:512,height:288});
    const shot = (await page.screenshot()).toString('base64');
    const error = await page.evaluate(async png => {
      const screenshot = new Image();
      screenshot.src = 'data:image/png;base64,' + png;
      await screenshot.decode();
      const scene = document.getElementById('fireplace'), sample = document.createElement('canvas');
      sample.width = scene.width;
      sample.height = scene.height;
      const ctx = sample.getContext('2d');
      ctx.drawImage(screenshot,0,0,sample.width,sample.height);
      const screen = ctx.getImageData(0,0,sample.width,sample.height).data;
      const expected = scene.getContext('2d').getImageData(0,0,scene.width,scene.height).data;
      let sum = 0;
      for (let i=0;i<screen.length;i++) sum += Math.abs(screen[i]-expected[i]);
      return sum/screen.length;
    }, shot);
    assert.ok(error < 2, 'visible screenshot differs from the fireplace by ' + error);
    await artwork.evaluate(node => node.remove());
    await page.evaluate(() => manager.play());
    await page.waitForFunction(() => !video.paused);
    const scoredFrame = await page.evaluate(frame);
    await page.evaluate(() => { window.lastSenderDisconnected(); video.currentTime = video.duration - .5; });
    await page.waitForFunction(old => video.currentTime < 3 && !video.paused
      && document.getElementById('fireplace').toDataURL() !== old, scoredFrame);
    assert.equal(await page.evaluate(() => audioElements.filter(el => el.src.startsWith('blob:')).length), 0);
    assert.equal(senderRequests, 0);
    const fallback = page.waitForResponse(response => response.url().endsWith('/sender.m3u8'), {timeout: 15000});
    await page.evaluate(() => startScene({version: 999}, 100));
    await fallback;
    assert.ok(senderRequests > 0);
    assert.equal(await page.evaluate(() => document.getElementById('fireplace').hidden), true);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('cast-media-player')).visibility), 'visible');
    assert.equal(await page.evaluate(() => video.loop), false);
    assert.equal(await page.evaluate(() => window.lastSenderDisconnected), null);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
