/* Canvas playback shared by the LAN and code-paired browser receivers. */
function PortageFireplaceCanvas(canvas, art, volumeElement) {
  var ctx;
  try { ctx = canvas && art && canvas.getContext('2d'); } catch (e) {}
  if (!ctx) return null;

  var renderer = null, frame, pixels, timer = null, wake = null;
  var elapsed = 0, began = 0, frames = 0;
  var audio = null, audioURL = null, volumeControl = null, enable = null;
  function volumeChanged() {
    if (audio && volumeControl) {
      audio.volume = volumeControl.volume;
      audio.muted = volumeControl.muted;
    }
  }
  function hideEnable() {
    if (enable && enable.parentNode) enable.parentNode.removeChild(enable);
    enable = null;
  }
  function playSound() {
    if (!audio || timer === null) return;
    var current = audio;
    function rejected(error) {
      if (current !== audio || timer === null || enable || !error || error.name !== 'NotAllowedError') return;
      enable = document.createElement('button');
      enable.textContent = 'Enable sound';
      enable.style.cssText = 'position:fixed;bottom:5%;left:5%;z-index:1000;padding:.6em 1em;color:white;background:#202025;border:0;border-radius:.5em;font:inherit';
      enable.onclick = playSound;
      document.body.appendChild(enable);
      enable.focus();
    }
    var attempt = current.play();
    if (attempt && attempt.then) attempt.then(function () { if (current === audio) hideEnable(); }, rejected);
  }
  function prepareSound(score) {
    if (!score || typeof PortageFireplaceScore === 'undefined') return;
    var wave = PortageFireplaceScore.wave(score);
    if (!wave) return;
    audioURL = URL.createObjectURL(new Blob([wave], {type:'audio/wav'}));
    audio = document.createElement('audio');
    audio.loop = true;
    audio.src = audioURL;
    var current = audio;
    audio.onloadedmetadata = function () {
      if (audio === current && audio.duration > 0) audio.currentTime = position() % audio.duration;
    };
    volumeControl = volumeElement && volumeElement();
    if (volumeControl) {
      volumeControl.addEventListener('volumechange', volumeChanged);
      volumeChanged();
    }
  }
  function position() {
    return elapsed + (timer === null ? 0 : Math.max(0, Date.now() - began) / 1000);
  }
  function paint() {
    pixels.set(renderer.draw(Math.floor(position() * (renderer.fps || art.fps))));
    ctx.putImageData(frame, 0, 0);
    frames++;
  }
  function keepAwake() {
    if (!renderer || document.hidden || !navigator.wakeLock || wake) return;
    navigator.wakeLock.request('screen').then(function (lock) {
      if (!renderer || wake) { lock.release(); return; }
      wake = lock;
      lock.addEventListener('release', function () { if (wake === lock) wake = null; });
    }, function () {});
  }
  function pause() {
    if (timer === null) return;
    elapsed = position();
    if (audio) audio.pause();
    hideEnable();
    clearInterval(timer);
    timer = null;
  }
  function play() {
    if (!renderer || timer !== null) return;
    began = Date.now();
    timer = setInterval(paint, 1000 / (renderer.fps || art.fps));
    playSound();
  }
  function stop() {
    pause();
    if (volumeControl) volumeControl.removeEventListener('volumechange', volumeChanged);
    volumeControl = null;
    if (audio) {
      audio.onloadedmetadata = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audio = null;
      URL.revokeObjectURL(audioURL);
      audioURL = null;
    }
    renderer = null;
    if (wake) { wake.release(); wake = null; }
  }
  function start(next, startTime, paused) {
    stop();
    canvas.width = next.width || art.width;
    canvas.height = next.height || art.height;
    if (canvas.style) canvas.style.imageRendering = canvas.width > 256 ? 'auto' : 'pixelated';
    frame = ctx.createImageData(canvas.width, canvas.height);
    pixels = new Uint32Array(frame.data.buffer);
    renderer = next;
    frames = 0;
    elapsed = Math.max(0, startTime || 0);
    paint();
    prepareSound(next.score);
    if (!paused) play();
    keepAwake();
  }
  document.addEventListener('visibilitychange', keepAwake);
  window.addEventListener('pagehide', stop);
  return {start: start, stop: stop, pause: pause, play: play, position: position,
          frames: function () { return frames; },
          active: function () { return !!renderer; }, paused: function () { return timer === null; }};
}
