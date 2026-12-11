// Version 1 of Portage's 256 × 144 RGBA renderer. The caller supplies all scene data.
var PortageFireplace = (function () {
  'use strict';
  var width = 256, height = 144, fps = 16, period = 256, tau = Math.PI * 2;
  function surface(target) {
    function dot(x, y, color) {
      x = Math.floor(x); y = Math.floor(y);
      if (x >= 0 && x < width && y >= 0 && y < height) target[y * width + x] = color;
    }
    function rect(x, y, w, h, color) {
      var right = Math.min(width, Math.floor(x + w)), bottom = Math.min(height, Math.floor(y + h));
      var left = Math.max(0, Math.floor(x)), row, col;
      for (row = Math.max(0, Math.floor(y)); row < bottom; row++) {
        for (col = left; col < right; col++) target[row * width + col] = color;
      }
    }
    function line(x, y, endX, endY, color) {
      x = Math.round(x); y = Math.round(y); endX = Math.round(endX); endY = Math.round(endY);
      var dx = Math.abs(endX - x), sx = x < endX ? 1 : -1;
      var dy = -Math.abs(endY - y), sy = y < endY ? 1 : -1, err = dx + dy, twice;
      for (;;) {
        dot(x, y, color);
        if (x === endX && y === endY) break;
        twice = err * 2;
        if (twice >= dy) { err += dy; x += sx; }
        if (twice <= dx) { err += dx; y += sy; }
      }
    }
    function oval(cx, cy, rx, ry, color) {
      for (var y = -ry; y <= ry; y++) {
        var span = Math.round(rx * Math.sqrt(1 - y * y / (ry * ry)));
        rect(cx - span, cy + y, span * 2 + 1, 1, color);
      }
    }
    // Scan-convert the hand-drawn silhouettes with hard pixel edges.
    function polygon(points, color) {
      var top = height, bottom = 0, i, j, y, crossings, ax, ay, bx, by;
      for (i = 1; i < points.length; i += 2) {
        top = Math.min(top, points[i]); bottom = Math.max(bottom, points[i]);
      }
      for (y = Math.max(0, Math.ceil(top)); y < Math.min(height, bottom); y++) {
        crossings = [];
        for (i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
          ax = points[j]; ay = points[j + 1]; bx = points[i]; by = points[i + 1];
          if ((ay > y) !== (by > y)) crossings.push(Math.ceil(ax + (y - ay) * (bx - ax) / (by - ay)));
        }
        crossings.sort(function (a, b) { return a - b; });
        for (i = 0; i + 1 < crossings.length; i += 2) rect(crossings[i], y, crossings[i + 1] - crossings[i], 1, color);
      }
    }
    return {dot:dot, rect:rect, line:line, oval:oval, polygon:polygon};
  }

  function integer(value, low, high) {
    return typeof value === 'number' && value % 1 === 0 && value >= low && value <= high;
  }
  function colors(array, min, max) {
    return Array.isArray(array) && array.length >= min && array.length <= max
      && array.every(function (color) { return integer(color, 0, 0xffffffff); });
  }
  function box(area) {
    return Array.isArray(area) && area.length === 4 && integer(area[0],0,width-1) && integer(area[1],0,height-1)
      && integer(area[2],1,width-area[0]) && integer(area[3],1,height-area[1]);
  }
  function backgroundOf(data) {
    if (!data || !colors(data.colors, 1, 256) || typeof data.runs !== 'string'
        || data.runs.length > width*height*3 || data.runs.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.runs)) return null;
    var background = new Uint32Array(width*height), alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var acc = 0, bits = 0, length = 0, at = 0;
    for (var i = 0; i < data.runs.length && data.runs[i] !== '='; i++) {
      acc = (acc << 6) | alphabet.indexOf(data.runs[i]); bits += 6;
      if (bits < 8) continue;
      bits -= 8;
      var byte = (acc >>> bits) & 255;
      if (!length) {
        if (!byte) return null;
        length = byte;
      } else {
        if (byte >= data.colors.length || at + length > background.length) return null;
        var end = at + length;
        while (at < end) background[at++] = data.colors[byte];
        length = 0;
      }
    }
    return at === background.length && !length ? background : null;
  }

  function create(scene) {
    if (!scene || scene.version !== 1 || !integer(scene.seed, 0, 0xffffffff)) return null;
    var f = scene.flame, lights = scene.lights, hearth = scene.hearth;
    if (!f || !integer(f.x,41,width-41) || !integer(f.base,61,height-9) || !colors(f.colors,8,8)
        || !Array.isArray(f.glow) || f.glow.length !== 3 || !f.glow.every(function (c) { return integer(c,0,32); })
        || typeof f.spacing !== 'number' || !(f.spacing > 0 && f.spacing <= 6)
        || typeof f.sway !== 'number' || !(Math.abs(f.sway) <= 12) || !lights || !hearth) return null;
    if (lights.kind === 'snow') {
      if (!box(lights.area) || !Array.isArray(lights.mullion) || lights.mullion.length !== 3
          || !lights.mullion.every(function (n) { return integer(n,0,width); }) || !colors(lights.colors,2,2)) return null;
    } else if (lights.kind === 'candles') {
      if (!Array.isArray(lights.points) || lights.points.length > 64 || !colors(lights.colors,3,3)
          || !lights.points.every(function (p) { return Array.isArray(p) && p.length === 2 && integer(p[0],0,width-1) && integer(p[1],0,height-1); })) return null;
    } else if (lights.kind === 'stars') {
      if (!box(lights.area) || !colors(lights.colors,2,2)) return null;
    } else if (lights.kind !== 'none') return null;
    if (hearth.kind === 'logs') {
      if (!colors(hearth.wood,6,32)) return null;
    } else if (hearth.kind === 'rim') {
      if (!integer(hearth.width,8,82) || !colors(hearth.colors,2,2)) return null;
    } else if (hearth.kind !== 'none') return null;
    var background = backgroundOf(scene.backdrop);
    if (!background) return null;
    var pixels = new Uint32Array(background.length), pen = surface(pixels);
    var rect = pen.rect, dot = pen.dot, line = pen.line, oval = pen.oval, polygon = pen.polygon;
    var seed = scene.seed, cx = f.x, base = f.base, paletteFire = f.colors;
    function random(n) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return Math.floor(seed / 4294967296 * n);
    }
    // Bake three steps of reflected light into the scenery. The wide pool on
    // the floor and the narrower glow up the chimney share the fire's flicker.
    var lit = [];
    for (var level=0;level<3;level++) {
      var layer = new Uint32Array(background);
      for (var index=0;index<layer.length;index++) {
        var py=Math.floor(index/width), dx=index%width-cx, dy=py-base;
        var distance=dx*dx/(dy>0 ? 6400 : 3600)+dy*dy/(dy>0 ? 1100 : 4100);
        var light=Math.floor(Math.max(0,1-distance)*(6+level));
        if (!light) continue;
        var rgb=background[index];
        var red=Math.min(255,(rgb&255)+light*f.glow[0]);
        var green=Math.min(255,((rgb>>>8)&255)+light*f.glow[1]);
        var blue=Math.min(255,((rgb>>>16)&255)+light*f.glow[2]);
        layer[index]=(0xff000000 | blue<<16 | green<<8 | red)>>>0;
      }
      lit.push(layer);
    }
    var fireWidth = 82, fireHeight = 61, left = cx - fireWidth / 2, top = base - fireHeight + 1;
    var heat = new Uint8Array(fireWidth * fireHeight);
    var tongues = [];
    for (var j=0;j<12;j++) {
      var offset = (j-5.5) * f.spacing;
      tongues.push({x: offset, h: 15+(27+random(12))*(1-Math.abs(offset)/38),
                    w: 5+random(5), phase: random(256)*tau/256, speed: 2+random(4)});
    }
    var particles = [];
    for (j=0;j<36;j++) particles.push({x:random(1000)/1000, y:random(1000)/1000, life:31+random(60)});
    var emptyHeat = new Uint8Array(heat.length);

    function drawFire(t) {
      heat.set(emptyHeat);
      for (var i=0;i<tongues.length;i++) {
        var f=tongues[i], phase=f.phase, wave=t*f.speed;
        var h=Math.max(9,Math.round(f.h*(0.8+0.18*Math.sin(wave+phase)+0.13*Math.sin(6*t+phase*3))));
        for (var rise=0;rise<h;rise++) {
          var u=rise/h, taper=1-u;
          var drift=u*(5*Math.sin(4*u-7*t+phase)+3*Math.sin(7*u-4*t)+3*Math.sin(3*t+phase));
          var center=fireWidth/2+f.x+drift+(scene.flame.sway*u*Math.sin(2*t+u*5));
          var radius=0.55+f.w*taper*(1+0.18*Math.sin(u*9-wave*3+phase));
          var start=Math.max(0,Math.ceil(center-radius)), end=Math.min(fireWidth-1,Math.floor(center+radius));
          var row=(fireHeight-1-rise)*fireWidth;
          for (var x=start;x<=end;x++) {
            var strength=1+Math.floor(6.9*(1-0.64*u)*(1-0.73*Math.abs(x-center)/radius));
            if (strength>heat[row+x]) heat[row+x]=strength;
          }
        }
      }
      for (var y=0;y<fireHeight;y++) {
        var dest=(top+y)*width+left, source=y*fireWidth;
        for (var col=0;col<fireWidth;col++) {
          var value=heat[source+col];
          if (value) pixels[dest+col]=paletteFire[value];
        }
      }
    }
    function log(x, y, length, slope, t) {
      polygon([x,y-2,x+length,y+slope-2,x+length+2,y+slope+1,x+length,y+slope+4,x,y+4],hearth.wood[1]);
      line(x,y-2,x+length,y+slope-2,hearth.wood[4]); line(x+2,y+2,x+length-2,y+slope+2,hearth.wood[3]);
      oval(x,y+1,4,3,hearth.wood[3]); oval(x,y+1,2,2,hearth.wood[5]); dot(x,y+1,hearth.wood[2]);
      for (var n=5;n<length-2;n+=6) {
        var at=y+Math.round(slope*n/length);
        line(x+n,at-2,x+n+2,at,paletteFire[Math.sin(t*4+n)>0.3 ? 4 : 2]);
      }
    }
    function draw(frame) {
      // Integer harmonics meet at the seam, including the snow and ember paths.
      var progress=(frame%period)/period, t=progress*tau, i, x, y, p;
      var lightStep=Math.round(1+0.58*Math.sin(t*7)+0.4*Math.sin(t*11+1));
      pixels.set(lit[lightStep]);
      var area = lights.area;
      if (lights.kind === 'snow') {
        var m = lights.mullion;
        for (i=0;i<particles.length;i++) {
          p=particles[i]; y=area[1]+Math.floor((p.y*area[3]+progress*area[3]*(1+i%3))%area[3]);
          x=area[0]+Math.floor((area[2]+p.x*area[2]+progress*area[2]*(1+i%2)+2*Math.sin(t+i))%area[2]);
          if (x>=area[0] && !(x>=m[0] && x<m[0]+m[2]) && !(y>=m[1] && y<m[1]+m[2])) dot(x,y,lights.colors[i%3===0?0:1]);
        }
      } else if (lights.kind === 'candles') {
        for (i=0;i<lights.points.length;i++) {
          x=lights.points[i][0]; y=lights.points[i][1];
          rect(x,y-3,2,3,lights.colors[0]); dot(x+1,y-2,lights.colors[1]); dot(x+Math.round(Math.sin(t*10+i)),y-4,lights.colors[2]);
        }
      } else if (lights.kind === 'stars') {
        for (i=0;i<12;i++) {
          p=particles[i]; x=area[0]+Math.floor(p.x*area[2]); y=area[1]+Math.floor(p.y*area[3]);
          if (Math.sin(t*2+i*3)>0.75) { rect(x-1,y,3,1,lights.colors[0]); dot(x,y,lights.colors[1]); dot(x,y-1,lights.colors[0]); }
        }
      }
      drawFire(t);
      if (hearth.kind === 'rim') {
        var edge=cx-Math.floor(hearth.width/2);
        rect(edge,base,hearth.width,3,hearth.colors[0]); rect(edge+1,base,hearth.width-2,1,hearth.colors[1]);
        for (x=edge+7;x<edge+hearth.width-3;x+=5) dot(x,base,paletteFire[Math.sin(t+x)>0.5 ? 5 : 3]);
      } else if (hearth.kind === 'logs') {
        log(cx-27,base+1,46,-7,t); log(cx-16,base-5,42,7,t);
        for (i=0;i<24;i++) {
          p=particles[i]; x=cx-32+Math.floor(p.x*64); y=base+3+Math.floor(p.y*3);
          rect(x,y,1+i%3,1,paletteFire[Math.sin(t*4+i)>0.4 ? 4 : 1]);
        }
      }
      for (i=0;i<17;i++) {
        p=particles[i]; var age=(progress*Math.round(period/p.life)+p.y)%1;
        x=cx+(p.x-0.5)*53+age*7*Math.sin(t*4+i+age*4);
        y=base-5-age*(29+p.life*0.43);
        if (age>0.08 && age<0.92) {
          dot(x,y,paletteFire[age>0.7 ? 2 : 5]); if (i%4===0) dot(x,y+1,paletteFire[3]);
        }
      }
      return pixels;
    }
    return {draw:draw, pixels:pixels};
  }
  return {create:create, surface:surface, width:width, height:height, fps:fps, period:period};
}());
