'use strict';
// Requires Chrome, ffmpeg and access to Google's CAF SDK (or CAF_SCRIPT).
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {spawnSync} = require('node:child_process');
const {chromium} = require('playwright-core');
const root = path.resolve(__dirname, '..');
const sdk = 'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';
const SHIFT = 2.833;

test('a copied picture opens, seeks and reports at film time', {timeout: 90000}, async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'portage-clock-'));
  let browser, server;
  try {
    const caf = process.env.CAF_SCRIPT ? fs.readFileSync(process.env.CAF_SCRIPT)
      : Buffer.from(await (await fetch(sdk, {signal: AbortSignal.timeout(15000)})).arrayBuffer());
    const made = spawnSync(process.env.FFMPEG || 'ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '90',
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '100', '-bf', '3', '-c:a', 'aac',
      '-output_ts_offset', String(SHIFT), '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod',
      '-hls_segment_type', 'fmp4', '-hls_segment_filename', path.join(fixture, 'segment-%d.m4s'),
      path.join(fixture, 'media.m3u8')], {encoding: 'utf8', timeout: 30000});
    assert.equal(made.status, 0, String(made.error || made.stderr));
    const init = fs.readFileSync(path.join(fixture, 'init.mp4'));
    const avcC = init.indexOf(Buffer.from('avcC'));
    const codecs = 'avc1.' + init.subarray(avcC + 5, avcC + 8).toString('hex') + ',mp4a.40.2';
    server = http.createServer((req, res) => {
      const name = new URL(req.url, 'http://local').pathname;
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (name === '/caf.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(caf); return; }
      if (name === '/master.m3u8') {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="' + codecs + '",RESOLUTION=320x180\nmedia.m3u8\n'); return;
      }
      const file = path.join(/^\/(media\.m3u8|init\.mp4|segment-\d+\.m4s)$/.test(name) ? fixture : root, name === '/' ? 'index.html' : name);
      if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      let body = fs.readFileSync(file);
      if (name === '/') body = body.toString().replace(sdk, '/caf.js');
      res.setHeader('Content-Type', file.endsWith('.js') ? 'application/javascript' : file.endsWith('.html') ? 'text/html'
        : file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4');
      res.end(body);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({...(process.env.CHROME ? {executablePath: process.env.CHROME} : {channel: 'chrome'}),
      headless: true, args: ['--autoplay-policy=no-user-gesture-required']});
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.sent = [];
      window.WebSocket = class {
        constructor() {
          setTimeout(() => {
            this.readyState = 1;
            if (this.onopen) this.onopen({});
            this.receive('urn:x-cast:com.google.cast.system', 'SystemSender', {type: 'ready', applicationId: 'TEST',
              applicationName: 'Portage', sessionId: 'session', version: '1.56', launchedFrom: 'cast', activeInputState: 'yes',
              visibilityState: 'visible', deviceCapabilities: {}, messagesVersion: '1.0', supportedNamespaces: []});
            this.receive('urn:x-cast:com.google.cast.system', 'SystemSender', {type: 'senderconnected', senderId: 'phone', userAgent: 'test'});
          }, 50);
          window.platform = this;
        }
        receive(namespace, senderId, data) {
          if (this.onmessage) this.onmessage({data: JSON.stringify({namespace, senderId, data: JSON.stringify(data)})});
        }
        send(text) { window.sent.push(text); }
        close() {}
      };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'domcontentloaded'});
    await page.waitForTimeout(1500);
    const reaches = async (label, at) => {
      await page.waitForFunction(({at, shift}) => {
        const video = document.querySelector('cast-media-player').shadowRoot.querySelector('video');
        return video && !video.seeking && video.readyState >= 3 && Math.abs(video.currentTime - shift - at) < 0.1;
      }, {at, shift: SHIFT}, {timeout: 12000}).catch(() => assert.fail(label + ' ' + at + ' shows another moment of the film'));
      await page.evaluate(() => {
        window.sent.length = 0;
        window.platform.receive('urn:x-cast:com.google.cast.media', 'phone', {type: 'GET_STATUS', requestId: 900});
      });
      await page.waitForFunction(() => window.sent.some(text => text.includes('"MEDIA_STATUS')  || text.includes('MEDIA_STATUS\\"')));
      const told = await page.evaluate(() => window.sent.map(text => JSON.parse(text))
        .filter(message => message.namespace === 'urn:x-cast:com.google.cast.media')
        .map(message => JSON.parse(message.data)).filter(message => message.type === 'MEDIA_STATUS').pop().status[0].currentTime);
      assert.ok(Math.abs(told - at) < 0.1, label + ' ' + at + ' was reported as ' + told);
    };
    for (const start of [0, 21.5]) {
      await page.evaluate(({start, codecs, SHIFT}) => {
        cast.framework.CastReceiverContext.getInstance().getPlayerManager().load({type: 'LOAD', requestId: Math.round(start) + 1,
          autoplay: false, currentTime: start, media: {contentId: location.origin + '/master.m3u8',
            contentType: 'application/vnd.apple.mpegurl', streamType: 'BUFFERED', customData: {frameRate: 25, madeStream: true,
              copiedPicture: true, timelineShift: SHIFT, streamCodecs: codecs, streamContainer: 'mp4'}}});
      }, {start, codecs, SHIFT});
      await reaches('opening at', start);
    }
    for (const at of [61.2, 9.9, 43.99]) {
      await page.evaluate(at => window.platform.receive('urn:x-cast:com.google.cast.media', 'phone',
        {type: 'SEEK', requestId: 800, mediaSessionId: 2, currentTime: at}), at);
      await reaches('seeking to', at);
    }
  } finally {
    if (browser) await browser.close();
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    fs.rmSync(fixture, {recursive: true, force: true});
  }
});
