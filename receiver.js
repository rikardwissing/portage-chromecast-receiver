// Portage custom receiver.
//
// STOCK CAF playback UI (native controls — touch, remotes, and the default
// overlays all behave like any Cast app), with the app's branding on the
// idle and loading screens, plus:
//  - a diagnostics channel: the sender can ask what THIS device's MSE
//    actually decodes (the per-device answer to every "does it support X?"
//    question);
//  - the MSE engine: progressive MP4s flagged by the sender are demuxed
//    in-browser (mp4box.js) and fed to MediaSource per-track — audio
//    switches without the video reloading.
//
// ?preview=idle|loading|error|upnext renders those screens in a normal browser.
'use strict';

const NS = 'urn:x-cast:dev.rikard.portage';
const PREVIEW = new URLSearchParams(location.search).get('preview');

function mediaElement() {
  const host = document.querySelector('cast-media-player');
  const inShadow = host && host.shadowRoot && host.shadowRoot.querySelector('video');
  return inShadow || document.querySelector('video');
}

let diagnosticMediaSource = null;
const diagnosticBufferTypes = new WeakMap();
const diagnosticBufferOperations = new WeakMap();
if (window.MediaSource) {
  const originalAddSourceBuffer = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function (mime) {
    const buffer = originalAddSourceBuffer.call(this, mime);
    diagnosticMediaSource = this;
    diagnosticBufferTypes.set(buffer, mime);
    const operations = {appends: 0, bytes: 0, quota: 0, aborts: 0, recent: []};
    diagnosticBufferOperations.set(buffer, operations);
    function record(operation) {
      try {
        const element = mediaElement();
        const entry = Object.assign({at: element ? element.currentTime : null,
          ranges: diagnosticRanges(buffer.buffered)}, operation);
        operations.recent.push(entry);
        if (operations.recent.length > 12) operations.recent.shift();
      } catch (error) { /* A detached buffer must not affect playback. */ }
    }
    const append = buffer.appendBuffer.bind(buffer);
    buffer.appendBuffer = function (bytes) {
      try {
        const result = append(bytes);
        operations.appends++;operations.bytes += bytes.byteLength;
        return result;
      } catch (error) {
        if (error.name === 'QuotaExceededError') operations.quota++;
        record({operation: 'appendError', error: error.name, bytes: bytes.byteLength});
        throw error;
      }
    };
    const remove = buffer.remove.bind(buffer);
    buffer.remove = function (start, end) {
      record({operation: 'remove', start, end});
      return remove(start, end);
    };
    const abort = buffer.abort.bind(buffer);
    buffer.abort = function () {
      operations.aborts++;record({operation: 'abort'});
      return abort();
    };
    return buffer;
  };
}
function diagnosticRanges(ranges) {
  const result = [];
  for (let i = 0; i < ranges.length; i++) result.push([ranges.start(i), ranges.end(i)]);
  return result;
}

let context = null;
let playerManager = null;
if (!PREVIEW) {
  context = cast.framework.CastReceiverContext.getInstance();
  playerManager = context.getPlayerManager();
}

// ---------------------------------------------------------------- diagnostics

function mseSupport(type) {
  try { return !!window.MediaSource && (window.__realIsTypeSupported || MediaSource.isTypeSupported)(type); }
  catch (e) { return false; }
}

// CAF's platform-aware capability check, beside the raw-MSE one above. It
// consults the actual device pipeline and the HDMI sink, and CAF's engines
// route their decisions through it - so a Google TV that decodes Dolby
// natively (proven: direct MP4+E-AC-3 plays with Atmos) can answer yes here
// while vanilla MediaSource.isTypeSupported says no. Whether the two DISAGREE
// on this device is exactly the question "could a Shaka HLS stream play AC-3".
function canDisplay(mime, codec) {
  try { return !!context.canDisplayType(mime, codec); } catch (e) { return false; }
}

function canDisplaySize(codecs, width, height) {
  return codecs.some((codec) => {
    try { return !!context.canDisplayType('video/mp4', codec, width, height, 30); } catch (e) { return false; }
  });
}

const DISPLAY_SIZES = [
  { height: 2160, width: 3840, codecs: ['hvc1.1.6.L150.90', 'avc1.640033'] },
  { height: 1080, width: 1920, codecs: ['avc1.640028', 'hvc1.1.6.L120.90'] },
  { height: 720, width: 1280, codecs: ['avc1.64001F'] },
];

function canDisplayHeight(height) {
  const size = DISPLAY_SIZES.find((s) => s.height === height);
  return canDisplaySize(size.codecs, size.width, size.height);
}

function maxDisplayHeight() {
  const fit = DISPLAY_SIZES.find((s) => canDisplaySize(s.codecs, s.width, s.height));
  return fit ? fit.height : 480;
}

// Whether addSourceBuffer ACCEPTS the muxed Dolby type that isTypeSupported
// and canDisplayType both refuse (measured). The two layers can disagree, and
// which one is telling the truth decides whether a capability shim can walk
// the muxed variant past Shaka's filter - or whether the only road is
// demuxing into the two-buffer topology this platform provably accepts.
// addSourceBuffer needs an OPEN MediaSource, so the probe is async; the pong
// reports 'pending' until it lands (milliseconds after page load).
let sbMuxedEC3 = 'pending';
(function probeAddSourceBuffer() {
  try {
    const ms = new MediaSource();
    const probeVideo = document.createElement('video');
    ms.addEventListener('sourceopen', () => {
      try {
        ms.addSourceBuffer('video/mp4; codecs="avc1.42E01E,ec-3"');
        sbMuxedEC3 = true;
      } catch (e) { sbMuxedEC3 = String((e && e.name) || e); }
      try { URL.revokeObjectURL(probeVideo.src); } catch (e) {}
    });
    probeVideo.src = URL.createObjectURL(ms);
  } catch (e) { sbMuxedEC3 = 'setup failed: ' + e; }
})();

// MediaCapabilities has explicit colour-transfer questions; an absent API or
// unanswered probe never approves copying HDR. Refreshes in subsequent pongs.
const pictureHDR = {};
if (navigator.mediaCapabilities && navigator.mediaCapabilities.decodingInfo) {
  ['pq', 'hlg'].forEach((transfer) => DISPLAY_SIZES.forEach((size) => {
    const config = { type: 'media-source', video: {
      contentType: 'video/mp4; codecs="hvc1.2.4.L120.90"',
      width: size.width, height: size.height, bitrate: 20000000, framerate: 30,
      colorGamut: 'rec2020', transferFunction: transfer,
      hdrMetadataType: transfer === 'pq' ? 'smpteSt2086' : undefined,
    } };
    navigator.mediaCapabilities.decodingInfo(config).then((answer) => {
      pictureHDR['pictureHEVC10HDR' + transfer.toUpperCase() + size.height] = answer.supported === true;
    }).catch(() => {});
  }));
}

function capabilities() {
  const packaged = {};
  if (typeof Fmp4Muxer !== 'undefined') {
    Object.keys(Fmp4Muxer.packagedCodecs).forEach((id) => {
      packaged['mkv' + Fmp4Muxer.packagedCodecs[id].toUpperCase()] = true;
    });
  }
  // Exact picture size/depth answers for new senders. Older senders ignore these.
  const pictureCodecs = {
    H264: 'avc1.640028', H26410: 'avc1.6e0028',
    HEVC8: 'hvc1.1.6.L120.90', HEVC10: 'hvc1.2.4.L120.90',
    AV1: 'av01.0.08M.08', VP9: 'vp09.00.40.08',
  };
  Object.keys(pictureCodecs).forEach((name) => {
    const codec = pictureCodecs[name];
    packaged['video' + name] = mseSupport('video/mp4; codecs="' + codec + '"');
    DISPLAY_SIZES.forEach((size) => {
      const sizedCodec = name === 'H264' ? (size.height === 2160 ? 'avc1.640033' : codec)
        : name.indexOf('HEVC') === 0 && size.height === 2160 ? codec.replace('L120', 'L150') : codec;
      packaged['picture' + name + size.height] = canDisplaySize([sizedCodec], size.width, size.height);
      // CAF documents this HDR10 codec query for the actual HDMI sink.
      if (name === 'HEVC10') {
        packaged['pictureHEVC10HDRPQ' + size.height] = pictureHDR['pictureHEVC10HDRPQ' + size.height] === true
          || canDisplaySize(['hev1.2.6.L150'], size.width, size.height);
      }
    });
  });
  return Object.assign({}, pictureHDR, packaged, {
    mse: !!window.MediaSource,
    mp4box: typeof MP4Box !== 'undefined',
    videoH264: mseSupport('video/mp4; codecs="avc1.640028"'),
    videoHEVC: mseSupport('video/mp4; codecs="hvc1.2.4.L120.90"'),
    videoAV1: mseSupport('video/mp4; codecs="av01.0.08M.08"'),
    videoVP9: mseSupport('video/mp4; codecs="vp09.00.40.08"'),
    audioAAC: mseSupport('audio/mp4; codecs="mp4a.40.2"'),
    audioMP3: mseSupport('audio/mp4; codecs="mp4a.69"'),
    audioAC3: mseSupport('audio/mp4; codecs="ac-3"'),
    audioEC3: mseSupport('audio/mp4; codecs="ec-3"'),
    audioTrueHD: mseSupport('audio/mp4; codecs="mlpa"'),
    audioDTS: mseSupport('audio/mp4; codecs="dtsc"'),
    canDisplayAC3: canDisplay('audio/mp4', 'ac-3'),
    canDisplayEC3: canDisplay('audio/mp4', 'ec-3'),
    canDisplayTrueHD: canDisplay('audio/mp4', 'mlpa'),
    canDisplayDTS: canDisplay('audio/mp4', 'dtsc'),
    canDisplayHEVC: canDisplay('video/mp4', 'hvc1.2.4.L120.90'),
    videoDolbyVision: canDisplaySize(['dvhe.05.06'], 3840, 2160),
    containerTSH264: canDisplay('video/mp2t', 'avc1.640028'),
    containerTSHEVC: canDisplay('video/mp2t', 'hvc1.1.6.L120.90'),
    display720: canDisplayHeight(720),
    display1080: canDisplayHeight(1080),
    display2160: canDisplayHeight(2160),
    // The COMBINED muxed-variant question, which the separate answers above
    // cannot settle: an HLS stream is one muxed variant, so Shaka's support
    // filter asks about video/mp4 with BOTH codecs at once - and a platform
    // can accept ec-3 alone yet refuse it inside a combined video query
    // (suspected cause of Shaka 4032 with an honest CODECS attribute).
    muxedH264EC3: mseSupport('video/mp4; codecs="avc1.42E01E,ec-3"'),
    muxedH264AC3: mseSupport('video/mp4; codecs="avc1.42E01E,ac-3"'),
    canDisplayMuxedH264EC3: canDisplay('video/mp4', 'avc1.42E01E,ec-3'),
    sbMuxedH264EC3: sbMuxedEC3,
    // Beyond AAC and Dolby: the sender used to demand EVERY audio track be AAC
    // before it would enable the engine, so a file carrying one FLAC track lost
    // track switching entirely — for nothing, since FLAC has no passthrough to
    // protect. It asks per codec now, and these are the answers it needs.
    audioFLAC: mseSupport('audio/mp4; codecs="flac"'),
    audioOpus: mseSupport('audio/mp4; codecs="opus"'),
    audioMPEG: mseSupport('audio/mpeg'),
    // Can this device switch MUXED audio natively, with no engine at all?
    // If it can, the whole MseEngine here is unnecessary: its only reason to
    // exist is audio switching on multi-audio direct MP4s (the sender gates it
    // on audioTracks.count >= 2 and nothing else), and a one-line
    // `audioTracks[i].enabled = true` would replace ~410 lines of demuxing on
    // the weakest device we cast to.
    // Chrome has never shipped AudioTrackList by default, and this box reports
    // Chrome 92 — so the honest expectation is false. Measured beats expected:
    // it rides the pong into the sender's diagnostics log either way.
    audioTracks: !!document.createElement('video').audioTracks,
    userAgent: navigator.userAgent,
  });
}

function canPlayType(config) {
  const mime = config.mime || (config.kind === 'audio' ? 'audio/mp4' : 'video/mp4');
  return config.codecs && mime !== 'audio/mpeg' ? mime + '; codecs="' + config.codecs + '"' : mime;
}

function canPlayExtendedType(config) {
  let type = canPlayType(config);
  ['width', 'height', 'framerate', 'bitrate'].forEach((key) => {
    if (config[key]) type += '; ' + key + '=' + config[key];
  });
  if (config.hdr === 'pq') type += '; eotf=smpte2084';
  if (config.hdr === 'hlg') type += '; eotf=arib-std-b67';
  return type;
}

function canPlayDisplay(config) {
  const mime = config.mime || (config.kind === 'audio' ? 'audio/mp4' : 'video/mp4');
  try {
    return !!context.canDisplayType(mime, config.codecs, config.width, config.height, config.framerate);
  } catch (e) { return false; }
}

function deviceCapabilities() {
  let caps = null;
  try { caps = context.getDeviceCapabilities(); } catch (e) {}
  const keys = (cast.framework.system && cast.framework.system.DeviceCapabilities) || {};
  return Object.assign({}, caps, {
    IS_HDR_SUPPORTED: caps && keys.IS_HDR_SUPPORTED ? caps[keys.IS_HDR_SUPPORTED] : null,
    IS_DV_SUPPORTED: caps && keys.IS_DV_SUPPORTED ? caps[keys.IS_DV_SUPPORTED] : null,
  });
}

function withOpenMediaSource(done) {
  let settled = false;
  const video = document.createElement('video');
  const finish = (source) => {
    if (settled) return;
    settled = true;
    done(source);
    try { URL.revokeObjectURL(video.src); } catch (e) {}
  };
  try {
    const source = new MediaSource();
    source.addEventListener('sourceopen', () => finish(source));
    video.src = URL.createObjectURL(source);
  } catch (e) { finish(null); }
  setTimeout(() => finish(null), 3000);
}

function packerTakes(codec) {
  return typeof Fmp4Muxer !== 'undefined' && typeof Fmp4Muxer.carries === 'function' && Fmp4Muxer.carries(codec);
}

function answerContainer(container) {
  const codecs = String(container.codecs || '').split(',').map((c) => c.trim()).filter(Boolean);
  const type = codecs.length ? container.mime + '; codecs="' + codecs.join(',') + '"' : container.mime;
  let canPlayType = '';
  try { canPlayType = document.createElement('video').canPlayType(type) || ''; } catch (e) {}
  let display = false;
  try { display = !!context.canDisplayType(container.mime, codecs.join(',') || undefined); } catch (e) {}
  const packs = container.mime === 'video/x-matroska' && codecs.length > 0 && codecs.every(packerTakes);
  slog('canPlay container ' + type + ': canPlayType="' + canPlayType + '" display=' + display + ' packs=' + packs);
  return { canPlayType, display, packs };
}

function answerCanPlay(msg, senderId) {
  const configs = Array.isArray(msg.configs) ? msg.configs : [];
  const answers = configs.map((config) => {
    const answer = { display: canPlayDisplay(config), mse: mseSupport(canPlayType(config)) };
    if (msg.probe) answer.extended = mseSupport(canPlayExtendedType(config));
    return answer;
  });
  const containers = (Array.isArray(msg.containers) ? msg.containers : []).map(answerContainer);
  const reply = () => context.sendCustomMessage(NS, senderId,
    { type: 'canPlayAnswer', id: msg.id, answers, containers, device: deviceCapabilities() });
  if (!msg.probe) return reply();
  withOpenMediaSource((source) => {
    configs.forEach((config, i) => {
      if (!source) { answers[i].addSourceBuffer = 'no MediaSource'; return; }
      try {
        source.removeSourceBuffer(source.addSourceBuffer(canPlayType(config)));
        answers[i].addSourceBuffer = true;
      } catch (e) { answers[i].addSourceBuffer = String((e && e.name) || e); }
    });
    reply();
  });
}

// Receiver-side logging lands in the sender's diagnostics file (CASTLOG
// receiver message) — the only eyes we have on this code in the field.
function slog(msg) {
  if (PREVIEW) { console.log(msg); return; }
  try { context.sendCustomMessage(NS, undefined, { type: 'log', msg: String(msg) }); }
  catch (e) { /* no sender connected */ }
}

function pictureHost(url) {
  if (String(url).indexOf('data:') === 0) return 'inline';
  const match = /^[a-z]+:\/\/([^/?#]+)/i.exec(String(url));
  return match ? match[1] : 'unknown';
}

// Shaka caches isTypeSupported per type string, and a Dolby load answers "unsupported" for its lone video type.
const DOLBY_FREE_VIDEO = { 'avc1.42E01E': 'avc1.640028', 'hvc1.1.6.L120.90': 'hvc1.1.6.L123.90' };
function dolbyFreeCodecs(codecs) {
  if (!codecs) return codecs;
  return codecs.split(',').map((c) => DOLBY_FREE_VIDEO[c.trim()] || c.trim()).join(',');
}

// Shaka hands CODECS to MediaSource as written, and a muxed "Opus" fails its append with error 3014.
const MSE_AUDIO_NAMES = { Opus: 'opus', fLaC: 'flac' };
function mseCodecs(codecs) {
  if (!codecs) return codecs;
  return codecs.split(',').map((c) => MSE_AUDIO_NAMES[c.trim()] || c.trim()).join(',');
}

function reportLoadFailed(reason, detail) {
  tellSenders(Object.assign({ type: 'loadFailed', reason: String(reason) }, detail || {}));
}

function tellSenders(message) {
  if (PREVIEW) return;
  try { context.sendCustomMessage(NS, undefined, message); } catch (e) {}
}

const CODEC_NAMES = { 'ec-3': 'Dolby Digital Plus', 'ac-3': 'Dolby Digital', 'A_DTS': 'DTS', 'dtsc': 'DTS', 'mlpa': 'Dolby TrueHD',
                      'A_TRUEHD': 'Dolby TrueHD', 'A_EAC3': 'Dolby Digital Plus', 'A_AC3': 'Dolby Digital' };
function codecLabel(codec) {
  const c = String(codec || '');
  if (CODEC_NAMES[c]) return CODEC_NAMES[c];
  if (/^(hvc1|hev1)/.test(c)) return 'HEVC';
  if (/^(avc1|avc3)/.test(c)) return 'H.264';
  if (/^vp09/.test(c)) return 'VP9';
  if (/^av01/.test(c)) return 'AV1';
  return c.replace(/^[AV]_/, '');
}

// ------------------------------------------------------------ brand screens
// Idle and loading only — playback is entirely the stock player's.

const Screens = {
  els: {},
  errorTimer: null,
  boot() {
    this.els = {
      idle: document.querySelector('#idle'),
      loading: document.querySelector('#loading'),
      poster: document.querySelector('#loading .poster'),
      title: document.querySelector('#loading .title'),
      error: document.querySelector('#error'),
      errorHeadline: document.querySelector('#error .headline'),
      errorDetail: document.querySelector('#error .detail'),
    };
    const poster = this.els.poster;
    poster.addEventListener('error', () => {
      if (!poster.getAttribute('src')) return;
      slog('poster failed: ' + pictureHost(poster.src));
      poster.classList.add('empty');
    });
    const upNextImg = document.getElementById('un-img');
    upNextImg.addEventListener('error', () => {
      if (!upNextImg.getAttribute('src')) return;
      slog('up next picture failed: ' + pictureHost(upNextImg.src));
      upNextImg.parentNode.className = 'un-art noart';
    });
  },
  show(name) {
    clearTimeout(this.errorTimer);
    const subs = document.getElementById('subs');
    if (subs) subs.style.visibility = name === 'playback' ? '' : 'hidden';
    this.els.idle.style.display = name === 'idle' ? 'flex' : 'none';
    this.els.loading.style.display = name === 'loading' ? 'flex' : 'none';
    this.els.error.style.display = name === 'error' ? 'flex' : 'none';
  },
  // The failure screen names the likely cause, then falls back to idle —
  // unless a recovery load (the sender's convert-and-cast flow) replaces it
  // first via the LOAD interceptor.
  error(headline, detail) {
    this.els.errorHeadline.textContent = headline;
    this.els.errorDetail.textContent = detail || '';
    this.show('error');
    this.errorTimer = setTimeout(() => this.show('idle'), 12000);
  },
  loading(title, posterUrl) {
    this.els.title.textContent = title || '';
    if (posterUrl) {
      this.els.poster.src = posterUrl;
      this.els.poster.classList.remove('empty');
    } else {
      this.els.poster.removeAttribute('src');
      this.els.poster.classList.add('empty');
    }
    this.show('loading');
  },
};

const UpNext = {
  show(m) {
    document.getElementById('un-label').textContent = m.label || 'Up next';
    document.getElementById('un-title').textContent = m.title || '';
    const sub = document.getElementById('un-sub');
    sub.textContent = m.subtitle || '';
    sub.style.display = m.subtitle ? '' : 'none';
    const img = document.getElementById('un-img');
    if (m.art) img.src = m.art; else img.removeAttribute('src');
    img.parentNode.className = m.art ? 'un-art' : 'un-art noart';
    document.getElementById('upnext').classList.add('show');
    this.ring(m.endsIn, m.total);
  },
  ring(endsIn, total) {
    const ring = document.getElementById('un-ring');
    if (endsIn == null || !total) { ring.style.display = 'none'; return; }
    ring.style.display = '';
    const length = ring.getTotalLength();
    ring.style.transition = 'none';
    ring.style.strokeDasharray = length + ' ' + length;
    ring.style.strokeDashoffset = String(length * Math.max(0, Math.min(1, endsIn / total)));
    ring.getBoundingClientRect();
    ring.style.transition = 'stroke-dashoffset ' + endsIn + 's linear';
    ring.style.strokeDashoffset = '0';
  },
  hide() {
    const box = document.getElementById('upnext');
    if (box) box.classList.remove('show');
  },
};

function broadcast(msg) {
  if (PREVIEW) return;
  try { context.sendCustomMessage(NS, undefined, msg); } catch (e) {}
}

function fillTemplate(text, values) {
  return String(text).replace(/\{(state|ms|ticks|paused)\}/g, (_, key) => String(values[key]));
}

function fireRequest(request, values, what) {
  if (!request || !request.url) return;
  const init = { method: request.method || 'GET', credentials: 'omit', keepalive: true };
  if (request.body) {
    init.body = fillTemplate(request.body, values);
    init.headers = { 'Content-Type': 'application/json' };
  }
  fetch(fillTemplate(request.url, values), init)
    .then((r) => { if (!r.ok) slog('report ' + what + ' answered ' + r.status); })
    .catch((e) => slog('report ' + what + ' failed: ' + e));
}

const Report = {
  info: null,
  position: 0,
  state: null,
  sentAt: 0,
  timer: null,
  begin(info) {
    if (info && this.info && info.key === this.info.key) return;
    this.end();
    if (!info) return;
    this.info = info;
    this.position = 0;
    this.state = null;
    this.sentAt = 0;
    this.timer = setInterval(() => this.tick(), 1000);
  },
  tick() {
    if (!this.info || PREVIEW) return;
    let state = null;
    try { state = playerManager.getPlayerState(); } catch (e) {}
    const states = cast.framework.messages.PlayerState;
    if (state !== states.PLAYING && state !== states.PAUSED) return;
    this.position = playerManager.getCurrentTimeSec() || this.position;
    const next = state === states.PLAYING ? 'playing' : 'paused';
    if (next !== this.state || Date.now() - this.sentAt >= 10000) this.send(next);
  },
  values(state) {
    const ms = Math.max(0, Math.round(this.position * 1000));
    return { state, ms, ticks: ms * 10000, paused: state === 'paused' };
  },
  send(state) {
    if (!this.info) return;
    this.state = state;
    this.sentAt = Date.now();
    fireRequest(this.info.progress, this.values(state), state);
  },
  end() {
    const info = this.info;
    if (!info) return;
    clearInterval(this.timer);
    this.timer = null;
    this.info = null;
    const values = this.values('stopped');
    fireRequest(info.stopped || info.progress, values, 'stopped');
    const watched = info.durationMs > 0 && values.ms >= info.durationMs * 0.9;
    if (watched) fireRequest(info.watched, values, 'watched');
    fireRequest(info.stop, values, 'session stop');
    slog('report end ' + info.key + ' at ' + Math.round(values.ms / 1000) + 's' + (watched ? ' (watched)' : ''));
  },
};

const Playing = { contentId: null, title: null };

const Queue = {
  items: [],
  countdownSeconds: 10,
  countdown: null,
  advancing: null,
  asking: null,
  get active() { return this.items.length > 0 || !!this.countdown || !!this.asking; },
  set(msg) {
    this.items = Array.isArray(msg.items) ? msg.items : [];
    if (typeof msg.countdown === 'number') this.countdownSeconds = msg.countdown;
    if (msg.current && msg.current.report) Report.begin(msg.current.report);
    slog('queue: ' + this.items.length + ' ahead');
  },
  clear() {
    this.items = [];
    this.advancing = null;
    this.asking = null;
    if (this.countdown) { clearTimeout(this.countdown); this.countdown = null; }
  },
  ended() {
    Report.end();
    const next = this.items[0];
    if (!next) return false;
    if (next.autoplay === false) {
      this.load(this.items.shift());
      return true;
    }
    const card = next.card || {};
    UpNext.show({ label: card.label, title: card.title, subtitle: card.subtitle, art: card.art,
                  endsIn: this.countdownSeconds, total: this.countdownSeconds });
    this.countdown = setTimeout(() => {
      this.countdown = null;
      const item = this.items.shift();
      if (item) this.load(item);
    }, this.countdownSeconds * 1000);
    return true;
  },
  load(item) {
    this.advancing = item.key;
    this.asking = item.autoplay === false ? (item.card || {}) : null;
    const request = new cast.framework.messages.LoadRequestData();
    const art = item.card && item.card.art;
    if (typeof art === 'string' && art.indexOf('data:') === 0 && item.media) {
      item.media.metadata = Object.assign({}, item.media.metadata, { images: [{ url: art }] });
    }
    request.media = item.media;
    request.autoplay = item.autoplay !== false;
    request.currentTime = item.startAt || 0;
    slog('queue advance: ' + item.key + (this.asking ? ' (asks first)' : ''));
    broadcast({ type: 'queueAdvanced', key: item.key, asks: !!this.asking });
    playerManager.load(request);
  },
  loaded() {
    if (!this.asking) return;
    UpNext.show({ label: 'Still watching?', title: this.asking.title,
                  subtitle: this.asking.subtitle, art: this.asking.art });
  },
  playing() {
    if (!this.asking) return;
    this.asking = null;
    UpNext.hide();
    broadcast({ type: 'stillWatchingAnswered' });
  },
};

function vttSeconds(stamp) {
  const parts = stamp.replace(',', '.').split(':').map(Number);
  return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
}

function parseVtt(text) {
  return window.PortageSubtitleText.parse(text);
}

const Subs = {
  key: null,
  tracks: {},
  engineToType: {},
  active: -1,
  shown: '',
  timer: null,
  pictureOverlay: null,
  textOverlay: null,
  timelineShift: NaN,
  load(url, custom) {
    if (url !== this.key) { this.key = url; this.tracks = {}; }
    this.timelineShift = Number(custom.timelineShift);
    this.engineToType = {};
    const list = (Array.isArray(custom.subtitles) ? custom.subtitles : []).concat(custom.pictureSubtitles || []);
    if (!this.textOverlay) this.textOverlay = new window.PortageSubtitleText.Layer({
      video: () => {
        const host = document.querySelector('cast-media-player');
        const candidates = host && host.shadowRoot ? Array.from(host.shadowRoot.querySelectorAll('video')) : [];
        return candidates.concat(Array.from(document.querySelectorAll('video'))).find(v => v.readyState >= 1 && v.videoWidth > 0) || null;
      }
    });
    if (!this.pictureOverlay && window.PortageSubtitlePictures) {
      this.pictureOverlay = new window.PortageSubtitlePictures({
        video: () => {
          const host = document.querySelector('cast-media-player');
          const candidates = host && host.shadowRoot ? Array.from(host.shadowRoot.querySelectorAll('video')) : [];
          return candidates.concat(Array.from(document.querySelectorAll('video'))).find(v => v.readyState >= 1 && v.videoWidth > 0) || null;
        },
        read: (url, kind) => fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return kind === 'json' ? r.json() : r.blob(); }),
        offset: () => this.pictureClock(),
        error: reason => tellSenders({ type: 'notice', reason })
      });
    }
    const selected = typeof custom.pictureTypeIndex === 'number' ? custom.pictureTypeIndex :
      (typeof custom.subtitleTypeIndex === 'number' ? custom.subtitleTypeIndex : -1);
    if (this.pictureOverlay) this.pictureOverlay.load(list, selected);
    for (const sub of list) {
      const track = this.tracks[sub.typeIndex] ||
        (this.tracks[sub.typeIndex] = { cues: [], seen: {}, url: null, fetched: false });
      if (typeof sub.engineIndex === 'number') this.engineToType[sub.engineIndex] = sub.typeIndex;
      if (sub.url) track.url = sub.url;
      if (sub.pictureBase) { track.pictureBase = sub.pictureBase; track.url = null; }
    }
    this.select(selected);
  },
  pictureClock() {
    if (!isFinite(this.timelineShift)) return 0;
    const videos = (window.__sourceBuffers || []).filter((entry) => entry.kind === 'video');
    let applied = 0;
    try { if (videos.length) applied = videos[videos.length - 1].buffer.timestampOffset || 0; } catch (e) {}
    return -(applied + this.timelineShift);
  },
  clear() {
    if (this.pictureOverlay) this.pictureOverlay.clear();
    this.key = null;
    this.tracks = {};
    this.engineToType = {};
    this.select(-1);
  },
  engineCue(engineIndex, startMs, endMs, text) {
    const track = this.tracks[this.engineToType[engineIndex]];
    if (!track) return;
    const seenKey = Math.round(startMs) + '|' + text;
    if (track.seen[seenKey]) return;
    track.seen[seenKey] = 1;
    const body = String(text);
    if (body) track.cues.push({ s: startMs / 1000, e: endMs / 1000, text: body });
  },
  select(typeIndex) {
    this.active = typeIndex;
    if (this.pictureOverlay) this.pictureOverlay.select(typeIndex);
    if (lastLoad && lastLoad.url === this.key && lastLoad.custom) {
      lastLoad.custom.subtitleTypeIndex = typeIndex;
      delete lastLoad.custom.pictureTypeIndex;
    }
    const track = this.tracks[typeIndex];
    if (track && !track.pictureBase && track.url && !track.fetched) {
      track.fetched = true;
      fetch(track.url)
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
        .then((vtt) => {
          track.cues = track.cues.concat(parseVtt(vtt));
          slog('subtitles: ' + track.cues.length + ' cues from sidecar #' + typeIndex);
        })
        .catch((e) => { track.fetched = false; slog('subtitle sidecar #' + typeIndex + ' failed: ' + e); });
    }
    clearInterval(this.timer);
    this.timer = null;
    if (typeIndex >= 0 && playerManager) this.timer = setInterval(() => this.tick(), 200);
    this.paint('');
  },
  tick() {
    const track = this.tracks[this.active];
    if (!track || track.pictureBase) { this.paint(''); return; }
    const now = playerManager.getCurrentTimeSec() || 0;
    if (this.textOverlay) this.textOverlay.set(track.cues.filter(cue => cue.s <= now && now < cue.e));
  },
  paint(text) {
    if (this.textOverlay) this.textOverlay.set(text ? [{text}] : null);
    if (text === this.shown) return;
    this.shown = text;
    const box = document.getElementById('subs');
    if (!box) return;
    box.textContent = '';
    if (!text) return;
    const line = document.createElement('span');
    line.textContent = text;
    box.appendChild(line);
  },
  clean(text) {
    return String(text).replace(/<[^>]+>/g, '').replace(/\\N/g, '\n').trim();
  },
};

document.addEventListener('DOMContentLoaded', () => {
  Screens.boot();
  Screens.show('idle');
  if (PREVIEW === 'loading') {
    Screens.loading('Bluey — S03E01 — Perfect',
                    'https://placehold.co/400x400/0b0d22/19d8e6?text=B');
  } else if (PREVIEW === 'error') {
    Screens.error("Couldn't play this video",
                  "This TV can't play the video or audio format.");
  } else if (PREVIEW === 'subtitles') {
    Screens.show('playback');
    Subs.paint("We'll need to see the receipts.\nAll of them.");
  } else if (PREVIEW === 'upnext') {
    Screens.show('playback');
    UpNext.show({ label: 'We suggest', title: 'S01E02 · The Big Actor', subtitle: 'Dragnet (1951)',
                  art: null, endsIn: 7, total: 10 });
  }
});

// What to tell the room, per DetailedErrorCode family. 1xx are the media
// element's own failures (decode/format), 3xx segment/network, 4xx manifest.
function errorMessage(code) {
  if (code === 102 || code === 104 || code === 110) {
    return "This TV can't play the video or audio format.";
  }
  if (code === 103 || (code >= 300 && code < 400)) {
    return "Couldn't fetch the stream from the app.";
  }
  if (code >= 400 && code < 500) {
    return "Couldn't read the stream's playlist.";
  }
  return 'Something went wrong during playback.';
}

// ---------------------------------------------------------------- MSE engine
//
// The engine is tv-mse.js, shared verbatim with the WebRTC and LAN receivers.
// There used to be a second implementation here — ~410 lines, its own bugs, its
// own fixes — and keeping two meant every engine improvement had to be reasoned
// about twice and usually reached only one of them. It is also LIGHTER on this
// device: it extracts video plus the SELECTED audio track, where the old one
// fragmented all of them up front (eight tracks on a 7-audio file) to make an
// in-place switch possible.
//
// The trade that buys: switching audio reloads at the live position instead of
// refilling in place. The in-place refill was tried on the shared engine and
// abandoned, and on this hardware its advantage was theoretical anyway — a
// field log showed an in-place switch followed by ~75 s of buffering and then a
// full reload regardless.
//
// tv-mse.js wants three things from its host, so give them to it before any
// engine exists: somewhere to trace, a codec/error surface, and a media element.
// It asks remarkably little of that element — currentTime and error — because
// every buffered range it reasons about comes from the SourceBuffers, so
// playerManager stands in for it faithfully.
window.tvReport = slog;
window.tvHelpers = {
  canPlay: (kind, codec) => mseSupport(kind + '/mp4; codecs="' + codec + '"'),
  codecName: (c) => String(c || ''),
  playbackError: (msg) => Screens.error("Couldn't play this video", msg),
  // Survivable trouble. NOT Screens.error, which replaces playback with an error
  // card: the point is that the viewer keeps watching and can still pick a track
  // that works. It rides slog into the sender's diagnostics instead.
  playbackNotice: (msg) => {
    slog('notice: ' + msg);
    tellSenders({ type: 'notice', reason: String(msg || '') });
  },
};
window.tvSetMediaElement({
  get currentTime() { return playerManager.getCurrentTimeSec() || 0; },
  error: null,
});

let engine = null;
// The load as the SENDER sent it — the interceptor rewrites contentUrl to a blob,
// so the original has to be kept to re-issue it.
let lastLoad = null;
let reissuing = false;

function teardownEngine() {
  if (!engine) return null;
  try { engine.destroy(); } catch (e) {}
  engine = null;
  const element = mediaElement();
  if (!element) return null;
  const started = performance.now();
  const released = new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      element.removeEventListener('emptied', done);
      slog('engine teardown: element emptied after ' + Math.round(performance.now() - started) + ' ms');
      resolve();
    };
    const timer = setTimeout(done, 1000);
    element.addEventListener('emptied', done);
  });
  try { element.pause(); element.removeAttribute('src'); element.load(); } catch (e) {}
  slog('engine teardown: element released');
  return released;
}

// Re-issue the current media at the live position. Used for an audio switch
// (the shared engine reloads rather than refilling in place) and as the escape
// hatch when the engine fails — dropping `mseEngine` falls back to CAF's own
// pipeline instead of leaving a dead screen, which the old engine had no answer
// for.
function reissue({ audioTypeIndex, withEngine = true }) {
  if (!lastLoad) return;
  const at = playerManager.getCurrentTimeSec() || 0;
  const custom = Object.assign({}, lastLoad.custom);
  if (typeof audioTypeIndex === 'number') custom.audioTypeIndex = audioTypeIndex;
  if (!withEngine) delete custom.mseEngine;
  const media = Object.assign({}, lastLoad.media, {
    contentUrl: lastLoad.url, contentId: lastLoad.url, customData: custom,
  });
  const request = new cast.framework.messages.LoadRequestData();
  request.media = media;
  request.currentTime = at;
  try {
    const activeText = playerManager.getTextTracksManager().getActiveIds();
    if (activeText && activeText.length) request.activeTrackIds = activeText;
  } catch (e) {}
  slog('reissue at ' + Math.round(at) + 's audio#' +
       (custom.audioTypeIndex || 0) + (withEngine ? '' : ' (no engine)'));
  reissuing = true;
  playerManager.load(request);
}

if (window.MediaSource && MediaSource.prototype.addSourceBuffer && !MediaSource.prototype.__portageWatched) {
  const addSourceBuffer = MediaSource.prototype.addSourceBuffer;
  MediaSource.prototype.addSourceBuffer = function (type) {
    const buffer = addSourceBuffer.apply(this, arguments);
    window.__sourceBuffers = (window.__sourceBuffers || []).filter((entry) => {
      try { return entry.source.readyState !== 'closed'; } catch (err) { return false; }
    });
    window.__sourceBuffers.push({ kind: /^video/i.test(String(type)) ? 'video' : 'audio', buffer, source: this });
    return buffer;
  };
  MediaSource.prototype.__portageWatched = true;
}

let watchLines = null;
function watchLayer() {
  if (!watchLines && window.PortageWatchLines) {
    watchLines = new window.PortageWatchLines.Layer({
      blur: false,
      video: () => {
        const host = document.querySelector('cast-media-player');
        const candidates = host && host.shadowRoot ? Array.from(host.shadowRoot.querySelectorAll('video')) : [];
        return candidates.concat(Array.from(document.querySelectorAll('video'))).find(v => v.readyState >= 1 && v.videoWidth > 0) || null;
      }
    });
  }
  return watchLines;
}

// ---------------------------------------------------------------- CAF wiring

if (!PREVIEW) {
  const messages = cast.framework.messages;
  const events = cast.framework.events;

  // Diagnostic eyes for the silent-load mystery: between LOAD and the first
  // PLAYING, report every CORE and DEBUG player event (deduped, capped) into
  // the sender's diagnostics. MPL - CAF's default HLS stack - failed a Dolby
  // stream with no ERROR on our listeners; this is how we learn what, if
  // anything, it says instead.
  const loadEyes = { active: false, count: 0, last: '' };
  function slogEvent(e) {
    if (!loadEyes.active || loadEyes.count >= 40) return;
    let line = 'ev ' + (e && e.type);
    try {
      if (e && e.detailedErrorCode != null) line += ' code=' + e.detailedErrorCode;
      if (e && e.error) line += ' err=' + JSON.stringify(e.error).slice(0, 140);
      if (e && e.mediaStatus && e.mediaStatus.playerState) {
        line += ' state=' + e.mediaStatus.playerState;
        if (e.mediaStatus.idleReason) line += ' idle=' + e.mediaStatus.idleReason;
      }
      if (e && e.reason) line += ' reason=' + e.reason;
    } catch (err) {}
    if (line === loadEyes.last) return;
    loadEyes.last = line;
    loadEyes.count++;
    slog(line);
  }
  function rangesText(ranges) {
    const parts = [];
    for (let i = 0; ranges && i < ranges.length && i < 4; i++) parts.push(ranges.start(i).toFixed(2) + '-' + ranges.end(i).toFixed(2));
    return parts.join(',') || 'none';
  }
  function bufferedText() {
    const element = mediaElement();
    let text = 'at ' + (element ? element.currentTime.toFixed(3) : '?');
    (window.__sourceBuffers || []).forEach((entry) => {
      try {
        text += ' ' + entry.kind + ' ' + entry.buffer.mode + ' [' + rangesText(entry.buffer.buffered) + '] offset ' + entry.buffer.timestampOffset.toFixed(3);
      } catch (err) {}
    });
    return text;
  }
  [events.EventType.SEEKING, events.EventType.SEEKED, events.EventType.WAITING].filter(Boolean).forEach((type) => {
    playerManager.addEventListener(type, () => slog('sync: ' + type + ' ' + bufferedText()));
  });
  playerManager.addEventListener(events.category.CORE, slogEvent);
  playerManager.addEventListener(events.category.DEBUG, slogEvent);
  playerManager.addEventListener(events.EventType.PLAYING, () => {
    loadEyes.active = false;
  });
  [events.EventType.REQUEST_PAUSE, events.EventType.REQUEST_PLAY, events.EventType.REQUEST_STOP,
   events.EventType.PAUSE, events.EventType.MEDIA_FINISHED].filter(Boolean).forEach((type) => {
    playerManager.addEventListener(type, (e) => {
      if (loadEyes.active) return;
      slog('life: ' + type + (e && e.endedReason ? ' ended=' + e.endedReason : ''));
    });
  });
  const systemEvents = cast.framework.system.EventType;
  try {
    context.addEventListener(systemEvents.STANDBY_CHANGED, (e) => slog('life: standby ' + (e && e.isStandby)));
    context.addEventListener(systemEvents.VISIBILITY_CHANGED, (e) => slog('life: visible ' + (e && e.isVisible)));
    context.addEventListener(systemEvents.SENDER_DISCONNECTED, (e) => slog('life: sender gone ' + (e && e.reason)));
    context.addEventListener(systemEvents.SHUTDOWN, () => slog('life: shutdown'));
  } catch (e) { slog('life: system events unavailable ' + e); }
  document.addEventListener('visibilitychange', () => slog('life: page ' + document.visibilityState));
  window.addEventListener('keydown', (e) => slog('life: key ' + (e.key || '?') + ' ' + (e.keyCode || 0)), true);

  // A load that never finishes gets a verdict, not an eternal spinner. CAF
  // errors loudly on a package it can't play (Shaka gates the manifest), but a
  // default HLS load whose audio can't open — field case: an original-quality
  // stream carrying AC-3, which no Cast receiver plays in HLS — just sits in
  // "loading" forever with no ERROR event. The budget is generous because a
  // still-converting server can honestly take a while to produce first bytes.
  let steppingDown = null;
  function clearSteppingDown() { if (steppingDown) { clearTimeout(steppingDown); steppingDown = null; } }
  let loadHeight = 0;
  let loadAuto = false;
  let loadAudioRetry = false;
  let loadFallback = false;
  let qaFailTimer = null;
  let loadAudioCodec = null;
  let audioCheck = null;
  function clearAudioCheck() { if (audioCheck) { clearTimeout(audioCheck); audioCheck = null; } }
  let loadPlayer = 'native player';
  let statsLogged = false;
  let lastDecoded = null;
  let segmentBytes = 0;
  let segmentBytesSeen = false;
  function downloadedBytes() {
    if (engine && typeof engine.bytesFetched === 'number') return engine.bytesFetched;
    return segmentBytesSeen ? segmentBytes : null;
  }
  function playingElement() {
    const host = document.querySelector('cast-media-player');
    const candidates = [];
    if (host && host.shadowRoot) candidates.push.apply(candidates, host.shadowRoot.querySelectorAll('video'));
    candidates.push.apply(candidates, document.querySelectorAll('video'));
    return candidates.find((v) => v.readyState >= 1 && v.videoWidth > 0) || null;
  }
  function receiverVersion() {
    const script = document.querySelector('script[src*="receiver.js"]');
    const match = script && /[?&]v=([^&]+)/.exec(script.getAttribute('src'));
    return match ? match[1] : null;
  }
  function playbackStats() {
    const stats = { type: 'stats', engine: loadPlayer, version: receiverVersion(),
                    maxDisplayHeight: maxDisplayHeight(), hevc: canDisplay('video/mp4', 'hvc1.2.4.L120.90') };
    if (Subs.pictureOverlay) {
      const overlay = Subs.pictureOverlay;
      stats.subtitlePictures = { track: overlay.active, visible: overlay.box.style.display !== 'none',
        images: overlay.box.querySelectorAll('img').length, text: overlay.box.querySelectorAll('span').length,
        cached: Object.keys(overlay.images).length, bytes: overlay.bytes, failures: overlay.failures };
    }
    if (Subs.textOverlay) {
      const box = Subs.textOverlay.box;
      stats.subtitleText = { visible: box.style.display !== 'none',
        cues: Array.from(box.children).map(cue => ({ left: cue.style.left, top: cue.style.top,
          italic: !!cue.querySelector('i'), bold: !!cue.querySelector('b'), underline: !!cue.querySelector('u') })) };
    }
    let caf = null;
    try { caf = typeof playerManager.getStats === 'function' ? playerManager.getStats() : null; } catch (e) {}
    if (caf) {
      if (caf.width) { stats.width = caf.width; stats.height = caf.height; }
      if (typeof caf.droppedFrames === 'number') stats.droppedFrames = caf.droppedFrames;
      if (typeof caf.decodedFrames === 'number') stats.totalFrames = caf.decodedFrames;
      if (caf.estimatedBandwidth > 0) stats.estimatedBandwidth = caf.estimatedBandwidth;
    }
    if (engine && engine.throughputBps > 0) stats.estimatedBandwidth = engine.throughputBps;
    if (caf) {
      if (caf.streamBandwidth > 0) stats.streamBandwidth = caf.streamBandwidth;
    }
    stats.viewportWidth = Math.round(window.innerWidth || 0);
    stats.viewportHeight = Math.round(window.innerHeight || 0);
    stats.pixelRatio = window.devicePixelRatio || 1;
    if (playbackHealth.presented !== null) stats.presentedFrames = playbackHealth.presented;
    const element = playingElement();
    const anyElement = element || mediaElement();
    if (!element && anyElement && typeof anyElement.getVideoPlaybackQuality === 'function') {
      const quality = anyElement.getVideoPlaybackQuality();
      stats.droppedFrames = quality.droppedVideoFrames;
      stats.totalFrames = quality.totalVideoFrames;
    }
    if (element) {
      stats.width = element.videoWidth;
      stats.height = element.videoHeight;
      if (typeof element.getVideoPlaybackQuality === 'function') {
        const quality = element.getVideoPlaybackQuality();
        stats.droppedFrames = quality.droppedVideoFrames;
        stats.totalFrames = quality.totalVideoFrames;
      }
      stats.playhead = element.currentTime;
      stats.paused = element.paused;
      stats.seeking = element.seeking;
      stats.readyState = element.readyState;
      stats.playbackRate = element.playbackRate;
      stats.mediaRanges = diagnosticRanges(element.buffered);
      stats.audioBytes = element.webkitAudioDecodedByteCount;
      try {
        stats.sourceBuffers = [];
        const buffers = diagnosticMediaSource && diagnosticMediaSource.sourceBuffers;
        for (let i = 0; buffers && i < buffers.length; i++) {
          stats.sourceBuffers.push({mime: diagnosticBufferTypes.get(buffers[i]),
            ranges: diagnosticRanges(buffers[i].buffered), updating: buffers[i].updating, mode: buffers[i].mode,
            timestampOffset: buffers[i].timestampOffset,
            operations: diagnosticBufferOperations.get(buffers[i])});
        }
      } catch (e) {}
      const now = element.currentTime;
      for (let i = 0; i < element.buffered.length; i++) {
        if (element.buffered.start(i) <= now + 0.5 && element.buffered.end(i) >= now) {
          stats.bufferAhead = element.buffered.end(i) - now;
          break;
        }
      }
      const video = element.webkitVideoDecodedByteCount;
      const audio = element.webkitAudioDecodedByteCount;
      if (typeof video === 'number') {
        const sample = { bytes: video + (typeof audio === 'number' ? audio : 0), at: Date.now() };
        if (lastDecoded && sample.at > lastDecoded.at && sample.bytes >= lastDecoded.bytes) {
          stats.bitrate = (sample.bytes - lastDecoded.bytes) * 8000 / (sample.at - lastDecoded.at);
        }
        lastDecoded = sample;
      }
    }
    if (fireplace && fireplace.renderer) {
      stats.width = hearth.width;
      stats.height = hearth.height;
      stats.totalFrames = firePlayer.frames();
      stats.fireplaceMissedFrames = firePlayer.missedFrames();
      stats.fireplaceElapsed = firePlayer.position();
      stats.fireplaceStride = firePlayer.stride();
      stats.fireplaceCanvas = true;
    }
    const downloaded = downloadedBytes();
    if (downloaded !== null) stats.bytesTransferred = downloaded;
    let state = '';
    try { state = playerManager.getPlayerState(); } catch (e) {}
    if (!statsLogged && state === messages.PlayerState.PLAYING) {
      statsLogged = true;
      slog('stats: element=' + !!element + ' decoded=' + (lastDecoded ? lastDecoded.bytes : 'none') +
           ' downloaded=' + downloaded + ' (engine=' + !!engine + ' segments=' + segmentBytesSeen +
           ') caf=' + (caf ? JSON.stringify(caf) : 'none'));
    }
    const memory = window.performance && performance.memory;
    if (memory && memory.usedJSHeapSize > 0) {
      stats.jsHeapUsed = memory.usedJSHeapSize;
      stats.jsHeapLimit = memory.jsHeapSizeLimit;
    }
    if (navigator.deviceMemory) stats.deviceMemory = navigator.deviceMemory;
    return stats;
  }
  function checkAudioPlays() {
    audioCheck = null;
    const codec = loadAudioCodec;
    if (!codec) return;
    const element = mediaElement();
    const decoded = element && typeof element.webkitAudioDecodedByteCount === 'number'
      ? element.webkitAudioDecodedByteCount : null;
    const deviceDecodes = canDisplay('audio/mp4', codec);
    slog('audio check: ' + codec + ' device=' + deviceDecodes + ' decodedBytes=' + decoded);
    if (deviceDecodes || (decoded !== null && decoded > 0)) return;
    tellSenders({ type: 'audioUnplayable', codec });
  }
  let loadTitle = '';
  let loadPoster = null;
  function tooTallForDevice() { return loadHeight > 0 && loadHeight > maxDisplayHeight(); }
  function audioLikelyUnplayable() {
    if (!loadAudioRetry || !loadAudioCodec) return false;
    return !canDisplay('audio/mp4', loadAudioCodec) && !mseSupport('audio/mp4; codecs="' + loadAudioCodec + '"');
  }
  let displayReported = false;
  let errorHandled = false;
  function refuseTooTall() {
    if (displayReported) return;
    displayReported = true;
    const maxHeight = maxDisplayHeight();
    const verdict = 'This TV plays video up to ' + maxHeight + 'p.';
    slog('the device refused ' + loadHeight + 'p video, it plays up to ' + maxHeight + 'p' +
         (loadAuto ? ' - waiting for the sender to step down' : ''));
    clearLoadWatch();
    clearSteppingDown();
    Subs.clear();
    if (loadAuto) awaitSenderRetry(verdict);
    else Screens.error("Couldn't play this video", verdict);
    reportLoadFailed('display', { track: 'video', maxHeight });
  }
  function awaitSenderRetry(verdict) {
    clearSteppingDown();
    Screens.loading(loadTitle, loadPoster);
    steppingDown = setTimeout(() => {
      steppingDown = null;
      Screens.error("Couldn't play this video", verdict);
    }, 20000);
  }
  function failOrAwaitAudioRetry(verdict) {
    if (loadFallback) {
      loadFallback = false;
      loadAudioRetry = false;
      slog('the load failed - waiting for the sender to load a locally transcoded version');
      Subs.clear();
      awaitSenderRetry(verdict);
      return;
    }
    if (!loadAudioRetry) {
      Screens.error("Couldn't play this video", verdict);
      return;
    }
    loadAudioRetry = false;
    slog('the stream failed - waiting for the sender to retry with AAC audio');
    Subs.clear();
    awaitSenderRetry(verdict);
  }
  function networkFailure(e) {
    const err = (e && e.error) || {};
    const shaka = err.shakaErrorCode || (err.category === 1 ? err.code : 0) || 0;
    return shaka >= 1000 && shaka < 2000;
  }
  function unsupportedContent(e) {
    const code = (e && e.detailedErrorCode) || 0;
    const err = (e && e.error) || {};
    const shaka = err.shakaErrorCode || (err.category === 4 ? err.code : 0);
    return shaka === 4032 || code === 102 || code === 104 || code === 110;
  }
  let healthFrameRate = null;
  const bufferedStart = new PortagePlaybackHealth.BufferedStart();
  const playbackHealth = new PortagePlaybackHealth.Observer({
    video: mediaElement,
    state: () => playerManager.getPlayerState(),
    expectedFPS: () => {
      if (healthFrameRate) return healthFrameRate;
      try {
        const stats = playerManager.getStats && playerManager.getStats();
        return stats && stats.frameRate;
      } catch (error) { return null; }
    },
    notify: reason => {
      if (bufferedStart.offered) return;
      slog('playback trouble: ' + reason + '; offering settings without changing playback');
      tellSenders({type: 'notice', code: 'playbackTrouble',
        reason: 'Video or audio not playing smoothly? Try adjusting quality settings.'});
    },
  });
  setInterval(() => {
    if (bufferedStart.id) {
      const update = bufferedStart.sample(mediaElement(), playerManager.getPlayerState(), performance.now() / 1000, document.hidden);
      if (update) {
        if (update.state === 'stalled') clearLoadWatch();
        tellSenders(Object.assign({type: 'videoStart'}, update));
      }
    }
    playbackHealth.tick();
    heldByPressure();
  }, 1000);
  let bufferFullReported = false;
  let pressureSince = null;
  let loadWatch = null;
  function clearLoadWatch() { if (loadWatch) { clearTimeout(loadWatch); loadWatch = null; } }
  function bufferPressure() {
    if (pressureSince == null) pressureSince = Date.now();
    clearLoadWatch();
    if (bufferedStart.offered) tellSenders({type: 'videoStart', load: bufferedStart.id, state: 'cleared'});
    bufferedStart.reset();
  }
  window.tvHelpers.bufferPressure = bufferPressure;
  // Buffer pressure is not a decode refusal. Do not let the startup watchdog
  // ask the sender to replace the selected stream while the append is pending.
  document.addEventListener('portagebufferpressure', (event) => {
    const path = event.composedPath ? event.composedPath() : [event.target];
    if (path.indexOf(mediaElement()) >= 0) bufferPressure();
  });
  document.addEventListener('portagebufferfull', (event) => {
    const path = event.composedPath ? event.composedPath() : [event.target];
    if (path.indexOf(mediaElement()) < 0) return;
    bufferPressure();
    reportBufferFull('media buffer stayed full: retaining the stream and play/pause intent');
  });
  const reportBufferFull = function (why) {
    if (bufferFullReported) return;
    bufferFullReported = true;
    slog(why);
    tellSenders({ type: 'notice', code: 'bufferFull',
      reason: 'This receiver’s playback buffer is full. A lower video bitrate may help.' });
  };
  const heldByPressure = function () {
    const element = mediaElement();
    if (pressureSince == null || bufferFullReported || !element || !element.paused) return;
    const now = element.currentTime;
    let ahead = 0;
    for (let i = 0; element.buffered && i < element.buffered.length; i++) {
      if (element.buffered.start(i) <= now + 0.5 && element.buffered.end(i) > now) ahead = element.buffered.end(i) - now;
    }
    if (ahead > 0.5) { pressureSince = null; return; }
    if (Date.now() - pressureSince >= 15000) {
      reportBufferFull('media buffer stayed full while paused at ' + now.toFixed(1) + ': retaining the stream and play/pause intent');
    }
  };
  function armLoadWatch() {
    clearLoadWatch();
    loadWatch = setTimeout(() => {
      loadWatch = null;
      let state = 'unknown';
      try { state = playerManager.getPlayerState(); } catch (e) {}
      if (state === messages.PlayerState.PLAYING ||
          state === messages.PlayerState.PAUSED) return;
      if (tooTallForDevice() && !audioLikelyUnplayable()) {
        slog('load watchdog: still ' + state + ' after 45s - too tall for this display');
        refuseTooTall();
        try { playerManager.stop(); } catch (e) {}
        return;
      }
      slog('load watchdog: still ' + state + ' after 45s - still waiting');
      tellSenders({ type: 'slowStart', state: String(state) });
    }, 45000);
  }

  // LOAD: brand loading screen while the stream spins up, and route flagged
  // media through the MSE engine — CAF just sees a blob URL and drives
  // play/pause/time as usual. Everything else (packages, Dolby direct files)
  // keeps default playback.
  const interceptLoad = (request) => {
    teardownEngine();
    bufferFullReported = false;
    pressureSince = null;
    playbackHealth.reset();
    clearSteppingDown();
    const media = request.media || {};
    const custom = media.customData || {};
    if (bufferedStart.offered) tellSenders({type: 'videoStart', load: bufferedStart.id, state: 'cleared'});
    bufferedStart.reset(typeof custom.videoStartID === 'string' ? custom.videoStartID : null, request.currentTime || 0);
    healthFrameRate = Number(custom.frameRate) || null;
    const isReissue = reissuing;
    reissuing = false;
    loadHeight = Number(custom.videoHeight) || 0;
    loadAuto = custom.autoResolution === true;
    loadAudioRetry = custom.audioRetry === true;
    loadFallback = custom.fallback === true;
    if (qaFailTimer) { clearTimeout(qaFailTimer); qaFailTimer = null; }
    if (custom.qaFail === true) {
      qaFailTimer = setTimeout(() => {
        qaFailTimer = null;
        slog('qa: faking a load error');
        clearLoadWatch();
        errorHandled = true;
        reportLoadFailed('qa: faked load error', { track: 'stream' });
        failOrAwaitAudioRetry('The QA hook faked a load error.');
        try { playerManager.stop(); } catch (e) {}
      }, 4000);
    }
    displayReported = false;
    errorHandled = false;
    statsLogged = false;
    lastDecoded = null;
    segmentBytes = 0;
    segmentBytesSeen = false;
    clearAudioCheck();
    loadAudioCodec = !custom.mseEngine && !custom.mkvEngine && typeof custom.audioCodec === 'string'
      ? custom.audioCodec : null;
    loadTitle = (media.metadata && media.metadata.title) || '';
    loadPoster = (media.metadata && media.metadata.images && media.metadata.images[0] &&
                  media.metadata.images[0].url) || null;
    const ownAdvance = !!custom.queueKey && custom.queueKey === Queue.advancing;
    const sameItem = !!custom.report && !!Report.info && custom.report.key === Report.info.key;
    if (!ownAdvance && !sameItem && !isReissue) Queue.clear();
    Queue.advancing = null;
    if (!Queue.asking) UpNext.hide();
    if (!isReissue) {
      Report.begin(custom.report);
      Playing.contentId = media.contentId || media.contentUrl || null;
      Playing.title = (media.metadata && media.metadata.title) || null;
    }
    if (!Array.isArray(custom.subtitles) && !Array.isArray(custom.pictureSubtitles)) Subs.clear();
    Subs.load(media.contentUrl || media.contentId || '', custom);
    // A Plex HLS stream's segments are fMP4 (measured: ftyp iso5/dby1 brands,
    // sidx-opening) but NAMED ".ts", and the manifest declares no CODECS - so
    // Shaka guesses MPEG-TS from the extension and pushes fMP4 bytes through
    // the TS transmuxer (Shaka error 3018). Rename the segments in the
    // MANIFEST Shaka reads, and rename them back on each request so Plex
    // (which serves strictly by name - measured 404 on .m4s) still answers.
    // Per-load config: package manifests name their segments honestly and
    // must pass through untouched.
    const playbackConfig = new cast.framework.PlaybackConfig();
    const url = media.contentUrl || media.contentId || '';
    const isUniversal = url.indexOf('/transcode/universal/') >= 0;
    const isMadeStream = custom.madeStream === true;
    const usesStreamPlayer = isUniversal || isMadeStream;
    window.__dolbySplitActive = false;   // set again below for Dolby streams
    const streamCodecs = (typeof custom.streamCodecs === 'string' && custom.streamCodecs)
      ? custom.streamCodecs : null;
    // A stream session built WITH a subtitle carries it as the manifest's one
    // rendition — but it never surfaces into GCK media status (measured:
    // tracks text=[] on every stream load), so the sender cannot activate it,
    // and CAF never self-activates text. Remember the wish; the LOAD_COMPLETE
    // handler flips it on through CAF's own TextTracksManager.
    wantStreamSubtitle = custom.subtitleActive === true;
    wantStreamSubtitleLanguage = typeof custom.subtitleLanguage === 'string' ? custom.subtitleLanguage : null;
    const dolbyStream = usesStreamPlayer && streamCodecs &&
      /(^|,)\s*(ec-3|ac-3)\s*($|,)/.test(streamCodecs);
    const container = (typeof custom.streamContainer === 'string')
      ? custom.streamContainer : null;
    if (usesStreamPlayer) {
      // ONE path for every stream: Shaka. Dolby streams ride the
      // Fmp4SplitTransmuxer (fmp4-split.js) registered through Shaka's own
      // plugin API — it extracts each track from the muxed segments with
      // mp4box, which is the only demux this platform accepts for Dolby
      // (single-buffer muxed refused at every API layer, measured). Shaka
      // then owns the timeline, buffering, seeks — and the subtitle rendition
      // flows through CAF's native renderer. forceTransmux is what routes
      // even the MSE-supported avc1 video stream through the splitter (its
      // muxed payload needs extraction too); only these loads set it.
      // The rename and CODECS are the same measured requirements as always:
      // Plex names fMP4 ".ts" and declares no codecs.
      const dolby = streamCodecs && /(^|,)\s*(ec-3|ac-3)\s*($|,)/.test(streamCodecs);
      window.__fmp4SplitLog = slog;
      if (window.__fmp4SplitRegister) window.__fmp4SplitRegister();
      // Shaka 4.16 splits muxed content NATIVELY (needSplitMuxedContent_,
      // read from its source): the variant's unsupported combined type
      // recurses into per-codec buffers — but the recursed VIDEO type is
      // MSE-supported on its own, so Shaka appends the muxed bytes raw
      // (measured: audio split by our plugin, video 3014). forceTransmux was
      // set and provably did not land through CAF. The lever we DO control is
      // the CODECS attribute: a ".pdl" marker on the video codec makes
      // isTypeSupported reject it, which walks the video buffer into the
      // transmuxer path naturally; the plugin's convertCodecs strips the
      // marker so the real codec reaches addSourceBuffer.
      // Honest codecs only — the split is routed by the isTypeSupported gate
      // in index.html instead (the marker approach died in Shaka's codec
      // normalizer, measured: avc1.42E01E.pdl -> avc1.2a0NaN).
      const codecsAttr = mseCodecs(dolby ? streamCodecs : dolbyFreeCodecs(streamCodecs));
      window.__dolbySplitActive = !!dolby;
      // Plex writes NO token into playlist URIs, and relative resolution
      // drops the master's query — so the media playlist, the fMP4
      // EXT-X-MAP init ("base/header") and every segment go out tokenless.
      // PMS answers tokenless requests with Access-Control-Allow-Origin
      // pinned to app.plex.tv instead of reflecting this origin (measured
      // 2026-08-27), which Shaka surfaces as error 1002 on the first init
      // fetch. Auth never needed the token — CORS does. Re-attach it to
      // everything under the transcode session.
      const tokenMatch = /[?&]X-Plex-Token=([^&]+)/.exec(url);
      const plexToken = tokenMatch ? tokenMatch[1] : '';
      const withToken = (u) => {
        if (!plexToken || u.indexOf('/transcode/universal/') < 0 ||
            u.indexOf('X-Plex-Token=') >= 0) return u;
        return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'X-Plex-Token=' + plexToken;
      };
      playbackConfig.manifestHandler = (manifest) => {
        let out = isUniversal ? manifest.replace(/^(.+\.ts)(\s*)$/gm, '$1.m4s$2') : manifest;
        if (codecsAttr && out.indexOf('#EXT-X-STREAM-INF') >= 0 &&
            out.indexOf('CODECS=') < 0) {
          out = out.replace(/^#EXT-X-STREAM-INF:(.*)$/gm,
            '#EXT-X-STREAM-INF:$1,CODECS="' + codecsAttr + '"');
        }
        return out.replace(/CODECS="([^"]*)"/g, (whole, list) => 'CODECS="' + mseCodecs(list) + '"');
      };
      playbackConfig.manifestRequestHandler = (request2) => {
        request2.url = withToken(request2.url);
      };
      playbackConfig.segmentRequestHandler = (request2) => {
        request2.url = withToken(isUniversal ? request2.url.replace('.ts.m4s', '.ts') : request2.url);
      };
      playbackConfig.segmentHandler = (data) => {
        if (data && data.byteLength) { segmentBytes += data.byteLength; segmentBytesSeen = true; }
        return data;
      };
      playbackConfig.shakaConfig = {
        mediaSource: { forceTransmux: !!dolby },
        manifest: { hls: { disableCodecGuessing: !streamCodecs } },
        streaming: {
          ignoreTextStreamFailures: true,
          retryParameters: { maxAttempts: 8, baseDelay: 1000, backoffFactor: 1.3, fuzzFactor: 0.5, timeout: 30000 },
        },
      };
      if (isMadeStream) {
        // Copied media already carries its continuous decode/presentation
        // timeline. Do not retime each segment to rounded playlist durations:
        // the repeated offset resets can introduce A/V gaps with B-frames.
        if (custom.copiedPicture === true) {
          playbackConfig.shakaConfig.manifest.hls.sequenceMode = false;
          playbackConfig.shakaConfig.manifest.hls.ignoreManifestTimestampsInSegmentsMode = true;
        }
        playbackConfig.autoResumeDuration = 1;
        playbackConfig.shakaConfig.streaming.rebufferingGoal = 1;
        // A short working set avoids filling native buffers with future
        // high-bitrate media. This changes buffering only, never encoding.
        playbackConfig.shakaConfig.streaming.bufferingGoal = 4;
        playbackConfig.shakaConfig.streaming.bufferBehind = 4;
      }
      playbackConfig.segmentRequestRetryLimit = 8;
      slog('plex stream load: shaka' + (dolby ? ' + fmp4-split' : '') +
           (codecsAttr ? (', CODECS="' + codecsAttr + '"') : ', codecs from init'));
    }
    playerManager.setPlaybackConfig(playbackConfig);
    loadPlayer = usesStreamPlayer ? (window.__dolbySplitActive ? 'Shaka, Dolby split' : 'Shaka')
      : (/\.m3u8($|\?)/i.test(url) ? 'Shaka' : 'native player');
    const meta = media.metadata || {};
    const poster = (meta.images && meta.images[0] && meta.images[0].url) || null;
    Screens.loading(meta.title || '', poster);
    armLoadWatch();
    loadEyes.active = true; loadEyes.count = 0; loadEyes.last = '';
    if (custom.mseEngine && window.MediaSource && typeof MP4Box !== 'undefined') {
      const url = media.contentUrl || media.contentId;
      lastLoad = { url, media: Object.assign({}, media), custom };
      // null fetcher = plain HTTP Range, which is what this receiver has always
      // used; the WebRTC receiver injects a data-channel source instead.
      engine = new window.MseEngine(url, custom.audioTypeIndex || 0, null);
      if (typeof custom.videoCodec === 'string') engine.videoCodec = custom.videoCodec;
      loadPlayer = 'MSE engine';
      engine.onAudioSwitch = (index) => reissue({ audioTypeIndex: index });
      engine.onEngineFailed = (reason) => {
        slog('engine failed, falling back to default playback: ' + reason);
        teardownEngine();
        tellSenders({ type: 'audioFallback', typeIndex: null, wanted: custom.audioTypeIndex || 0,
                      reason: String(reason) });
        reissue({ withEngine: false });
      };
      media.contentUrl = engine.objectUrl;
      media.contentId = engine.objectUrl;
      media.contentType = 'video/mp4';
      slog('engine load: ' + url + ' audio#' + (custom.audioTypeIndex || 0));
    } else if (custom.mkvEngine && window.MediaSource && typeof MkvEngine !== 'undefined') {
      // A Matroska direct file: demuxed in page JS (mkv-engine.js) into the
      // split per-track buffers every measured platform accepts — Dolby
      // included on this device. CAF drives the blob exactly like the MSE
      // engine's; subtitles arrive as the sender's sidecar tracks and render
      // natively. Seeks ride the SEEK interceptor into engine.reposition.
      const mkvUrl = media.contentUrl || media.contentId;
      lastLoad = { url: mkvUrl, media: Object.assign({}, media), custom };
      loadPlayer = 'MKV engine';
      engine = new MkvEngine(mkvUrl, custom.audioTypeIndex || 0, {
        getTime: () => playerManager.getCurrentTimeSec() || 0,
        // CAF ignores a seek within 1 s of the playhead, and gap hops are usually smaller.
        seekTo: (s) => {
          const el = mediaElement();
          if (el && Math.abs(el.currentTime - s) < 1) { try { el.currentTime = s; } catch (e) {} return; }
          try { playerManager.seek(s); } catch (e) {}
        },
        log: slog,
        videoCodec: custom.videoCodec,
        startAt: request.currentTime || 0,
        audioStrict: custom.audioStrict === true,
        onAudioFallback: (index, wanted, codec) => {
          if (lastLoad && lastLoad.custom) lastLoad.custom.audioTypeIndex = index;
          tellSenders({ type: 'audioFallback', typeIndex: index, wanted, codec });
        },
        onAudioRefused: (index, current, codec) => {
          tellSenders({ type: 'audioRefused', typeIndex: index, current, codec });
        },
        onAudioUnplayable: (codecs, wanted) => {
          tellSenders({ type: 'audioUnplayable', codec: codecs[0], typeIndex: wanted });
        },
        onSubtitleTracks: (list) => slog('mkv engine: ' + list.length + ' embedded text subtitle tracks'),
        onCue: (index, startMs, endMs, text) => Subs.engineCue(index, startMs, endMs, text),
      });
      engine.onEngineFailed = (reason, detail) => {
        slog('mkv engine failed: ' + reason);
        clearLoadWatch();
        teardownEngine();
        Subs.clear();
        const names = detail && detail.codecs ? detail.codecs.map(codecLabel).join(', ') : '';
        Screens.error("Couldn't play this video", detail && names
          ? 'This TV can\'t play ' + names + ' ' + detail.track + '.'
          : String(reason));
        reportLoadFailed(reason, detail);
        try { playerManager.stop(); } catch (e) {}
      };
      media.contentUrl = engine.objectUrl;
      media.contentId = engine.objectUrl;
      media.contentType = 'video/mp4';
      slog('mkv engine load: audio#' + (custom.audioTypeIndex || 0));
    }
    return request;
  };
  const hearth = document.getElementById('fireplace');
  const firePlayer = window.PortageFireplaceCanvas && window.PortageFireplaceCanvas(hearth, window.PortageFireplace, mediaElement);
  let fireplaceGeneration = 0;
  let fireplace = null;
  function releaseFireplace() {
    fireplaceGeneration++;
    if (!fireplace) return;
    if (context.setLastSenderDisconnectedHandler) context.setLastSenderDisconnectedHandler(null);
    const element = mediaElement();
    if (element) {
      element.loop = false;
      element.style.imageRendering = '';
    }
    if (firePlayer) firePlayer.stop();
    document.body.classList.remove('fireplace-canvas-active');
    hearth.hidden = true;
    if (fireplace.url.startsWith('blob:')) URL.revokeObjectURL(fireplace.url);
    fireplace = null;
  }
  async function prepareFireplace(request, definition, generation) {
    const media = request.media;
    Screens.loading((media.metadata || {}).title || '', null);
    let movie;
    let scene = definition;
    try {
      if (definition.resource === 'scene.json') {
        const response = await fetch(new URL('scene.json', media.contentUrl || media.contentId));
        if (!response.ok) throw new Error('scene request failed');
        const text = await response.text();
        if (text.length > 128 * 1024) throw new Error('scene too large');
        scene = JSON.parse(text);
      }
      if (generation !== fireplaceGeneration) return null;
      if (!scene.score && !media.customData.fireplaceCanvas) movie = await FireplaceMovie.create(window.PortageFireplace, scene, () => generation === fireplaceGeneration);
    } catch (error) { slog('fireplace: ' + error.message); }
    if (generation !== fireplaceGeneration) return null;
    const renderer = !movie && firePlayer && window.PortageFireplace.create(scene);
    if (!movie && !renderer) return interceptLoad(request);
    // Let CAF own the soundtrack. Starting a second media element can interrupt
    // the Cast session on TVs that only support one active player.
    const wave = renderer && renderer.score && PortageFireplaceScore.wave(renderer.score);
    const item = movie || (wave && new Blob([wave], {type: 'audio/wav'}));
    const url = item ? URL.createObjectURL(item) : new URL('fireplace-clock.mp4', document.baseURI).href;
    const fallbackMedia = Object.assign({}, media, {
      customData: Object.assign({}, media.customData, {fireplaceScene: movie ? scene : null, fireplaceCanvas: !!movie})
    });
    fireplace = {url, renderer, fallback: Object.assign({}, request, {media: fallbackMedia})};
    request.media = Object.assign({}, media, {contentUrl: url, contentType: item ? item.type : 'video/mp4',
      mediaCategory: messages.MediaCategory.VIDEO, streamType: 'BUFFERED',
      customData: Object.assign({}, media.customData, {fireplaceScene: null})});
    delete request.media.hlsSegmentFormat;
    delete request.media.hlsVideoSegmentFormat;
    const loaded = interceptLoad(request);
    if (renderer) {
      firePlayer.start(Object.assign({}, renderer, {score: null}), 0, true);
      hearth.hidden = false;
      document.body.classList.add('fireplace-canvas-active');
    }
    // CAF otherwise ends the application on the last sender's channel CLOSE.
    // An explicit media STOP still releases the scene through the STOP interceptor.
    if (context.setLastSenderDisconnectedHandler) {
      context.setLastSenderDisconnectedHandler(() => slog('fireplace: continuing without a sender'));
    }
    loadPlayer = 'Fireplace renderer';
    const element = mediaElement();
    if (element) { element.loop = true; element.style.imageRendering = 'pixelated'; }
    slog('fireplace: rendered ' + scene.id + (renderer ? ' on the receiver canvas' : ' on the receiver'));
    return loaded;
  }
  window.addEventListener('pagehide', releaseFireplace);
  playerManager.setMessageInterceptor(messages.MessageType.LOAD, (request) => {
    releaseFireplace();
    const generation = fireplaceGeneration;
    const scene = request.media && request.media.customData && request.media.customData.fireplaceScene;
    const load = () => generation !== fireplaceGeneration ? null
      : scene && typeof FireplaceMovie !== 'undefined' ? prepareFireplace(request, scene, generation) : interceptLoad(request);
    const released = teardownEngine();
    return released ? released.then(load) : load();
  });

  // STOP: the engine used to survive this and idle on the platform's Dolby
  // decoder until the next LOAD - and a dead receiver instance still holding
  // the decoder is exactly what a freshly launched one trips over (the
  // demux-error-on-immediate-recast pattern). Release at the moment playback
  // actually ends.
  playerManager.setMessageInterceptor(messages.MessageType.STOP, (request) => {
    releaseFireplace();
    playbackHealth.reset();
    bufferedStart.reset();
    clearAudioCheck();
    loadAudioCodec = null;
    UpNext.hide();
    Queue.clear();
    Report.end();
    teardownEngine();
    Subs.clear();
    if (watchLines) watchLines.clear();
    return request;
  });

  // SEEK: CAF moves the media element; the engine must move the demux too.
  playerManager.setMessageInterceptor(messages.MessageType.SEEK, (request) => {
    playbackHealth.seek();
    const update = bufferedStart.seek(request.currentTime);
    if (update) tellSenders(Object.assign({type: 'videoStart'}, update));
    if (engine && typeof request.currentTime === 'number') {
      engine.reposition(request.currentTime);
    }
    return request;
  });

  // No teardown on MEDIA_FINISHED: casting into a live session fires the OLD
  // media's finish while the new engine is loading (that killed the first
  // engine cast in the field). The LOAD interceptor is the teardown point.

  let wantStreamSubtitle = false;
  let wantStreamSubtitleLanguage = null;
  let health = null;
  setInterval(() => {
    let state = '';
    try { state = playerManager.getPlayerState(); } catch (e) {}
    if (state !== messages.PlayerState.PLAYING && state !== messages.PlayerState.BUFFERING) { health = null; return; }
    const stats = playbackStats();
    const now = { at: Date.now(), bytes: stats.bytesTransferred };
    let rate = '?';
    if (health && typeof now.bytes === 'number' && typeof health.bytes === 'number' && now.bytes >= health.bytes) {
      rate = ((now.bytes - health.bytes) / 1048576 / ((now.at - health.at) / 1000)).toFixed(2) + ' MB/s';
    }
    health = now;
    slog('health: ' + state + ' ' + loadPlayer + ' buffer=' +
         (typeof stats.bufferAhead === 'number' ? stats.bufferAhead.toFixed(1) + 's' : '?') +
         ' download=' + rate + ' bitrate=' +
         (typeof stats.bitrate === 'number' ? (stats.bitrate / 1e6).toFixed(1) + 'Mbps' : '?') +
         ' dropped=' + (stats.droppedFrames != null ? stats.droppedFrames : '?') + bufferSummary() + elementSummary());
  }, 15000);
  const elementSummary = function () {
    const element = mediaElement();
    if (!element) return '';
    let text = ' element at=' + element.currentTime.toFixed(3) + ' ready=' + element.readyState + ' net=' + element.networkState +
      ' paused=' + element.paused + ' rate=' + element.playbackRate + ' seeking=' + element.seeking +
      ' buffered=[' + rangesText(element.buffered) + ']';
    try {
      const quality = element.getVideoPlaybackQuality && element.getVideoPlaybackQuality();
      if (quality) text += ' frames=' + quality.totalVideoFrames + '/' + quality.droppedVideoFrames + '/' + (quality.corruptedVideoFrames || 0);
    } catch (e) {}
    if (typeof element.webkitDecodedFrameCount === 'number') text += ' decoded=' + element.webkitDecodedFrameCount;
    if (element.error) text += ' error=' + element.error.code + ':' + (element.error.message || '').slice(0, 80);
    return text;
  };
  const bufferSummary = function () {
    const parts = [];
    try {
      const buffers = diagnosticMediaSource && diagnosticMediaSource.sourceBuffers;
      for (let i = 0; buffers && i < buffers.length; i++) {
        const mime = String(diagnosticBufferTypes.get(buffers[i]) || '');
        const ops = diagnosticBufferOperations.get(buffers[i]) || {};
        const errors = (ops.recent || []).filter((entry) => entry.operation === 'appendError');
        const last = errors.length ? errors[errors.length - 1] : null;
        parts.push((/^video/i.test(mime) ? 'video' : 'audio') + ' [' + rangesText(buffers[i].buffered) + '] appends=' +
          (ops.appends || 0) + ' ' + ((ops.bytes || 0) / 1048576).toFixed(1) + 'MB quota=' + (ops.quota || 0) +
          (last ? ' last=' + last.error + '@' + last.bytes : ''));
      }
    } catch (e) {}
    return parts.length ? ' ' + parts.join(' ') : '';
  };
  playerManager.addEventListener(events.EventType.PLAYING, () => {
    if (fireplace && fireplace.renderer) firePlayer.play();
    Queue.playing();
    if (loadAudioCodec && !audioCheck) audioCheck = setTimeout(checkAudioPlays, 4000);
  });
  playerManager.addEventListener(events.EventType.PAUSE, () => {
    if (fireplace && fireplace.renderer) firePlayer.pause();
  });
  playerManager.addEventListener(events.EventType.PLAYER_LOAD_COMPLETE, () => {
    if (fireplace && mediaElement()) mediaElement().loop = true;
    clearLoadWatch();
    Screens.show('playback');
    Queue.loaded();
    if (wantStreamSubtitle) {
      try {
        const ttMgr = playerManager.getTextTracksManager();
        const tracks = ttMgr.getTracks() || [];
        if (tracks.length) {
          const want = (wantStreamSubtitleLanguage || '').toLowerCase().split('-')[0];
          const speaks = (t) => want && String(t.language || '').toLowerCase().split('-')[0] === want;
          const chosen = tracks.length > 1 ? (tracks.find(speaks) || tracks[0]) : tracks[0];
          ttMgr.setActiveByIds([chosen.trackId]);
          slog('stream subtitle activated: track ' + chosen.trackId + ' of ' + tracks.length);
        } else {
          slog('stream subtitle wanted but no text tracks visible');
        }
      } catch (e) { slog('stream subtitle activation failed: ' + e); }
    }
  });
  playerManager.addEventListener(events.EventType.MEDIA_FINISHED, (e) => {
    const reason = e && e.endedReason;
    if (reason === events.EndedReason.END_OF_STREAM && (bufferedStart.offered || Queue.ended())) return;
    if (reason !== events.EndedReason.INTERRUPTED) Report.end();
    if (!steppingDown) Screens.show('idle');
  });
  playerManager.addEventListener(events.EventType.ERROR, (e) => {
    clearLoadWatch();
    const code = (e && e.detailedErrorCode) || 0;
    slog('player error: detailedErrorCode=' + code +
         (e && e.error ? ' ' + JSON.stringify(e.error) : ''));
    if (fireplace) {
      const fallback = fireplace.fallback;
      releaseFireplace();
      slog('fireplace: retrying with ' + (fallback.media.customData.fireplaceScene ? 'the receiver canvas' : 'the sender stream'));
      playerManager.load(fallback);
      return;
    }
    if (errorHandled) return;
    errorHandled = true;
    if (unsupportedContent(e) && tooTallForDevice() && !audioLikelyUnplayable()) {
      refuseTooTall();
      return;
    }
    if (networkFailure(e)) {
      loadAudioRetry = false;
      clearSteppingDown();
      Screens.error("Couldn't play this video", 'The server stopped sending the stream.');
      reportLoadFailed('network', { track: 'stream' });
      return;
    }
    failOrAwaitAudioRetry(errorMessage(code));
  });

  context.addCustomMessageListener(NS, (event) => {
    const msg = event.data || {};
    if (msg.type === 'ping') {
      context.sendCustomMessage(NS, event.senderId,
                                { type: 'pong', capabilities: capabilities() });
    } else if (msg.type === 'scope0Overlay' && window.PortageSubtitleBenchmark) {
      window.PortageSubtitleBenchmark(context, event);
    } else if (msg.type === 'canPlay') {
      answerCanPlay(msg, event.senderId);
    } else if (msg.type === 'stats') {
      context.sendCustomMessage(NS, event.senderId, playbackStats());
    } else if (msg.type === 'upNext') {
      if (Queue.active) return;
      if (msg.hide) UpNext.hide(); else UpNext.show(msg);
    } else if (msg.type === 'queue') {
      Queue.set(msg);
    } else if (msg.type === 'queueState') {
      let position = 0;
      try { position = playerManager.getCurrentTimeSec() || 0; } catch (e) {}
      context.sendCustomMessage(NS, event.senderId, {
        type: 'queueState', current: Report.info ? Report.info.key : null,
        contentId: Report.info ? Playing.contentId : null, title: Report.info ? Playing.title : null,
        position, items: Queue.items.map((item) => item.key), asking: !!Queue.asking,
      });
    } else if (msg.type === 'together') {
      const layer = watchLayer();
      if (layer) layer.handle(msg);
    } else if (msg.type === 'setSubtitle') {
      Subs.select(typeof msg.typeIndex === 'number' ? msg.typeIndex : -1);
    } else if (msg.type === 'setAudioTrack' && engine) {
      if (typeof engine.setAudioTrack === 'function') {
        if (engine.setAudioTrack(msg.audioTypeIndex || 0) === false && lastLoad) {
          reissue({ audioTypeIndex: msg.audioTypeIndex || 0 });
        }
      } else if (lastLoad) {
        // The MkvEngine switches audio the reissue way: reload the same media
        // at the live position with the new track in customData - the LOAD
        // interceptor builds a fresh engine around it.
        reissue({ audioTypeIndex: msg.audioTypeIndex || 0 });
      }
    }
  });

  // Shaka for HLS instead of MPL, CAF's legacy default. Measured 2026-08-21
  // on the Google TV: MPL stalled a Dolby fMP4 stream in BUFFERING forever
  // (events stop after DURATION_CHANGE, no error) and 411'd a Dolby package
  // at the master manifest - while BOTH capability APIs (raw MSE and
  // canDisplayType) answered yes to ac-3/ec-3, and the same device plays
  // MP4+E-AC-3 direct files with Atmos. Shaka handles fMP4 HLS properly and
  // consults the platform-aware canDisplayType, so both cases have a real
  // chance of simply playing. Revert this option if package casts regress.
  const startOptions = new cast.framework.CastReceiverOptions();
  startOptions.useShakaForHls = true;
  // Let CAF load the pinned build and complete its player-ready promise.
  // skipShakaLoad leaves that promise pending even if window.shaka exists.
  // Keep bounded appends for HLS and DASH. See vendor/shaka/README.md.
  startOptions.shakaUrl = new URL('vendor/shaka/shaka-player.portage.js?v=2026-11-20.9', document.baseURI).href;
  startOptions.shakaVersion = '4.16.45';
  context.start(startOptions);
}
