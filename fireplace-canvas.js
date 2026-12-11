/* Canvas playback shared by the LAN and code-paired browser receivers. */
function PortageFireplaceCanvas(canvas, art, volumeElement) {
  var ctx;
  try { ctx = canvas && art && canvas.getContext('2d'); } catch (e) {}
  if (!ctx) return null;

  var renderer = null, frame, pixels, timer = null, wake = null;
  var elapsed = 0, began = 0, frames = 0, missed = 0, last = -1;
  var stride = 1, expensive = 0, sampleCanvas, sampleContext, detail;
  function now() { return window.performance && window.performance.now ? window.performance.now() : Date.now(); }
  function fps() { return renderer.fps || art.fps; }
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
    return elapsed + (timer === null ? 0 : Math.max(0, now() - began) / 1000);
  }
  // At lower effect resolutions, keep the plate's fine texture in a static
  // layer. Hard-light with neutral gray preserves each animated pixel. The
  // detail value reconstructs the original artwork where the effect is idle.
  function setStride(next) {
    stride = next;
    var w = canvas.width, h = canvas.height;
    frame = ctx.createImageData(w / stride, h / stride);
    pixels = new Uint32Array(frame.data.buffer);
    detail = sampleCanvas = sampleContext = null;
    if (stride === 1) return;
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = frame.width;
    sampleCanvas.height = frame.height;
    sampleContext = sampleCanvas.getContext('2d');
    var plate = renderer.plate;
    for (var y = 0, i = 0; y < h; y += stride)
      for (var x = 0; x < w; x += stride) pixels[i++] = plate[y*w+x];
    sampleContext.putImageData(frame, 0, 0);
    detail = document.createElement('canvas');
    detail.width = w;
    detail.height = h;
    var dc = detail.getContext('2d');
    dc.drawImage(sampleCanvas, 0, 0, w, h);
    var texture = dc.getImageData(0, 0, w, h), data = texture.data;
    var original = new Uint8Array(plate.buffer, plate.byteOffset, plate.byteLength);
    for (var j = 0; j < data.length; j += 4) {
      for (var c = j; c < j+3; c++) {
        var low = data[c], high = original[c];
        data[c] = high === low ? 128 : high < low ? 127.5*high/low : 127.5*(1+(high-low)/(255-low));
      }
    }
    dc.putImageData(texture, 0, 0);
  }
  function draw(index) {
    var before = now();
    pixels.set(renderer.draw(index, stride));
    if (sampleContext) {
      sampleContext.putImageData(frame, 0, 0);
      ctx.drawImage(sampleCanvas, 0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'hard-light';
      if (ctx.globalCompositeOperation === 'hard-light') ctx.drawImage(detail, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.putImageData(frame, 0, 0);
    }
    return now()-before;
  }
  function paint(index) {
    var dropped = last < 0 ? 0 : Math.max(0, index - last - 1);
    missed += dropped;
    last = index;
    var cost = draw(index);
    frames++;
    expensive = cost > 650/fps() || dropped ? expensive+1 : Math.max(0, expensive-1);
    if (renderer.plate && expensive >= 3 && stride < 8) {
      setStride(stride*2);
      expensive = 0;
    }
  }
  // Schedule against the scene clock. Drawing time must not accumulate on
  // top of the frame interval, and late wakeups must not replay old frames.
  function tick() {
    var index = Math.floor(position()*fps());
    if (index > last) paint(index);
    timer = setTimeout(tick, Math.max(1, Math.ceil(((last+1)/fps()-position())*1000)));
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
    clearTimeout(timer);
    timer = null;
  }
  function play() {
    if (!renderer || timer !== null) return;
    began = now();
    timer = setTimeout(tick, 0);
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
    renderer = frame = pixels = sampleContext = sampleCanvas = detail = null;
    if (wake) { wake.release(); wake = null; }
  }
  function start(next, startTime, paused) {
    stop();
    canvas.width = next.width || art.width;
    canvas.height = next.height || art.height;
    if (canvas.style) canvas.style.imageRendering = canvas.width > 256 ? 'auto' : 'pixelated';
    renderer = next;
    setStride(1);
    frames = missed = expensive = 0;
    last = -1;
    elapsed = Math.max(0, startTime || 0);
    last = Math.floor(elapsed*fps());
    // Choose the initial grid while the clock is stopped. Leave room for CAF
    // audio, compositing, and effects whose cost varies over a scene.
    while (draw(last) > 400/fps() && renderer.plate && stride < 8) {
      setStride(stride*2);
    }
    frames = 1;
    prepareSound(next.score);
    if (!paused) play();
    keepAwake();
  }
  document.addEventListener('visibilitychange', keepAwake);
  window.addEventListener('pagehide', stop);
  return {start: start, stop: stop, pause: pause, play: play, position: position,
          frames: function () { return frames; },
          missedFrames: function () { return missed; }, stride: function () { return stride; },
          active: function () { return !!renderer; }, paused: function () { return timer === null; }};
}
