/* Canvas playback shared by the LAN and code-paired browser receivers. */
function PortageFireplaceCanvas(canvas, art) {
  var ctx;
  try { ctx = canvas && art && canvas.getContext('2d'); } catch (e) {}
  if (!ctx) return null;

  var renderer = null, frame, pixels, timer = null, wake = null;
  var elapsed = 0, began = 0, frames = 0;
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
    clearInterval(timer);
    timer = null;
  }
  function play() {
    if (!renderer || timer !== null) return;
    began = Date.now();
    timer = setInterval(paint, 1000 / (renderer.fps || art.fps));
  }
  function stop() {
    pause();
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
    if (!paused) play();
    keepAwake();
  }
  document.addEventListener('visibilitychange', keepAwake);
  window.addEventListener('pagehide', stop);
  return {start: start, stop: stop, pause: pause, play: play, position: position,
          frames: function () { return frames; },
          active: function () { return !!renderer; }, paused: function () { return timer === null; }};
}
