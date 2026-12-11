// A portable, sixteen-second stereo score. Notes and the room mix come from the sender.
// Event tails and their reflections wrap into the next turn of the loop.
var PortageFireplaceScore = (function () {
  'use strict';
  var rate = 32000, seconds = 16, frames = rate * seconds;
  var table = new Float32Array(4096);
  for (var i = 0; i < table.length; i++) table[i] = Math.sin(i * 2 * Math.PI / table.length);
  // Partial ratios, relative levels, attack and decay give each instrument its own envelope.
  var voices = {
    felt:   [[1, 2, 3.005], [1, .32, .11], .012, 2.8],
    bowed:  [[1, 1.003, 2, 3], [.57, .43, .23, .1], .75, .9],
    wood:   [[1, 2.76, 5.4], [1, .4, .12], .008, 4.5],
    glass:  [[1, 2.01, 3.97], [1, .39, .23], .045, 2.4],
    string: [[1, 2, 3, 4], [1, .52, .26, .12], .014, 3.6],
    box:    [[1, 2.99, 5.97], [1, .38, .14], .006, 3.9],
    synth:  [[1, 2, 2.007], [1, .24, .21], .095, 1.9]
  };
  function within(n, low, high) { return typeof n === 'number' && n >= low && n <= high; }
  function valid(score) {
    var duration = 0;
    return score && score.version === 1 && within(score.seed, 1, 65535) &&
      ['hearth','wind','water','sparks'].every(function (key) { return within(score[key], 0, 1); }) &&
      Array.isArray(score.parts) && score.parts.length > 0 && score.parts.length <= 4 &&
      score.parts.every(function (part) {
        return part && Object.prototype.hasOwnProperty.call(voices, part.voice) && within(part.pan, -1, 1) &&
          Array.isArray(part.notes) && part.notes.length > 0 && part.notes.length <= 32 && part.notes.every(function (n) {
            return Array.isArray(n) && n.length === 4 && within(n[0], 0, seconds) && within(n[1], 28, 96) &&
              within(n[2], .08, 12) && within(n[3], 0, 1) && (duration += n[2]) <= 96;
          });
      });
  }
  function wave(score) {
    if (!valid(score)) return null;
    var left = new Float32Array(frames), right = new Float32Array(frames), seed = score.seed;
    function noise() { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2147483648 - 1; }
    function note(voice, n, pan) {
      var start = Math.round(n[0] * rate), length = Math.round(n[2] * rate), volume = n[3] * .25;
      var frequency = 440 * Math.pow(2, (n[1] - 69) / 12);
      var gainL = Math.sqrt((1-pan)/2), gainR = Math.sqrt((1+pan)/2);
      var attack = Math.min(voice[2] * rate, length / 3), release = Math.min(.25 * rate, length / 3);
      for (var h = 0; h < voice[0].length; h++) {
        var step = frequency * voice[0][h] * table.length / rate, phase = 0;
        var gain = volume * voice[1][h], decay = Math.exp(-voice[3]*(1+h*.65)/length);
        var pos = start % frames;
        for (var j = 0; j < length; j++) {
          var value = table[(phase | 0) & 4095] * gain * Math.min(1, j/attack, (length-1-j)/release);
          left[pos] += value * gainL; right[pos] += value * gainR;
          gain *= decay; phase += step; if (++pos === frames) pos = 0;
        }
      }
    }
    score.parts.forEach(function (part) {
      part.notes.forEach(function (n) { note(voices[part.voice], n, part.pan); });
    });
    // A little space around the instruments. The noise bed stays close to the listener.
    var dryL = new Float32Array(left), dryR = new Float32Array(right);
    var low = 0, breeze = 0, ripple = 0, pop = 0, popDecay = 0, pan = 0;
    for (var t = 0; t < frames; t++) {
      var white = noise(), side = noise();
      low += .027 * (white-low); breeze += .004 * (side-breeze); ripple += .13 * (side-ripple);
      if (noise() > 1 - score.sparks * .00042) {
        pop = .06 + .15 * Math.abs(white); popDecay = .967 + .03 * Math.abs(side); pan = noise() * .65;
      }
      var swell = .5 + .5 * table[Math.floor(t * 3 / frames * 4096) & 4095];
      var shore = score.water * (.014 + .086 * swell * swell) * ripple;
      var wind = score.wind * (.13 + .19 * swell) * breeze;
      var bed = score.hearth * (.23 * low + .012 * white) + wind;
      var edge = Math.min(1, t / 480, (frames - 1 - t) / 480);
      var reflection = (t + frames - 6112) % frames, later = (t + frames - 10464) % frames;
      left[t] += .16 * dryR[reflection] + .08 * dryL[later] + edge * (bed + shore + pop * white * (1-pan));
      right[t] += .16 * dryL[reflection] + .08 * dryR[later] + edge * (bed + shore*.7 + wind*.3 + pop * white * (1+pan));
      pop *= popDecay;
    }
    var bytes = new Uint8Array(44 + frames*4), view = new DataView(bytes.buffer);
    function tag(at, s) { for (var k = 0; k < s.length; k++) bytes[at+k] = s.charCodeAt(k); }
    tag(0,'RIFF'); view.setUint32(4,bytes.length-8,true); tag(8,'WAVE'); tag(12,'fmt ');
    view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,2,true);
    view.setUint32(24,rate,true); view.setUint32(28,rate*4,true); view.setUint16(32,4,true);
    view.setUint16(34,16,true); tag(36,'data'); view.setUint32(40,frames*4,true);
    for (var f = 0; f < frames; f++) {
      view.setInt16(44 + f*4, Math.round(Math.max(-1,Math.min(1,left[f]))*32767), true);
      view.setInt16(46 + f*4, Math.round(Math.max(-1,Math.min(1,right[f]))*32767), true);
    }
    return bytes;
  }
  return {valid:valid, wave:wave};
}());

/*
Copyright (c) 2014, Eugene Ware
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of Eugene Ware nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY EUGENE WARE ''AS IS'' AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL EUGENE WARE BE LIABLE FOR ANY
DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

*/
// jpeg-js 0.4.4, lib/decoder.js (Apache-2.0). ES5 adapter for the fixed-size scene artwork.
var PortageFireplaceJPEG = (function () {
/* -*- tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- /
/* vim: set shiftwidth=2 tabstop=2 autoindent cindent expandtab: */
/*
   Copyright 2011 notmasteryet

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
*/

// - The JPEG specification can be found in the ITU CCITT Recommendation T.81
//   (www.w3.org/Graphics/JPEG/itu-t81.pdf)
// - The JFIF specification can be found in the JPEG File Interchange Format
//   (www.w3.org/Graphics/JPEG/jfif3.pdf)
// - The Adobe Application-Specific JPEG markers in the Supporting the DCT Filters
//   in PostScript Level 2, Technical Note #5116
//   (partners.adobe.com/public/developer/en/ps/sdk/5116.DCT_Filter.pdf)

var JpegImage = (function jpegImage() {
  "use strict";
  var dctZigZag = new Int32Array([
     0,
     1,  8,
    16,  9,  2,
     3, 10, 17, 24,
    32, 25, 18, 11, 4,
     5, 12, 19, 26, 33, 40,
    48, 41, 34, 27, 20, 13,  6,
     7, 14, 21, 28, 35, 42, 49, 56,
    57, 50, 43, 36, 29, 22, 15,
    23, 30, 37, 44, 51, 58,
    59, 52, 45, 38, 31,
    39, 46, 53, 60,
    61, 54, 47,
    55, 62,
    63
  ]);

  var dctCos1  =  4017   // cos(pi/16)
  var dctSin1  =   799   // sin(pi/16)
  var dctCos3  =  3406   // cos(3*pi/16)
  var dctSin3  =  2276   // sin(3*pi/16)
  var dctCos6  =  1567   // cos(6*pi/16)
  var dctSin6  =  3784   // sin(6*pi/16)
  var dctSqrt2 =  5793   // sqrt(2)
  var dctSqrt1d2 = 2896  // sqrt(2) / 2

  function constructor() {
  }

  function buildHuffmanTable(codeLengths, values) {
    var k = 0, code = [], i, j, length = 16;
    while (length > 0 && !codeLengths[length - 1])
      length--;
    code.push({children: [], index: 0});
    var p = code[0], q;
    for (i = 0; i < length; i++) {
      for (j = 0; j < codeLengths[i]; j++) {
        p = code.pop();
        p.children[p.index] = values[k];
        while (p.index > 0) {
          if (code.length === 0)
            throw new Error('Could not recreate Huffman Table');
          p = code.pop();
        }
        p.index++;
        code.push(p);
        while (code.length <= i) {
          code.push(q = {children: [], index: 0});
          p.children[p.index] = q.children;
          p = q;
        }
        k++;
      }
      if (i + 1 < length) {
        // p here points to last code
        code.push(q = {children: [], index: 0});
        p.children[p.index] = q.children;
        p = q;
      }
    }
    return code[0].children;
  }

  function decodeScan(data, offset,
                      frame, components, resetInterval,
                      spectralStart, spectralEnd,
                      successivePrev, successive, opts) {
    var precision = frame.precision;
    var samplesPerLine = frame.samplesPerLine;
    var scanLines = frame.scanLines;
    var mcusPerLine = frame.mcusPerLine;
    var progressive = frame.progressive;
    var maxH = frame.maxH, maxV = frame.maxV;

    var startOffset = offset, bitsData = 0, bitsCount = 0;
    function readBit() {
      if (bitsCount > 0) {
        bitsCount--;
        return (bitsData >> bitsCount) & 1;
      }
      bitsData = data[offset++];
      if (bitsData == 0xFF) {
        var nextByte = data[offset++];
        if (nextByte) {
          throw new Error("unexpected marker: " + ((bitsData << 8) | nextByte).toString(16));
        }
        // unstuff 0
      }
      bitsCount = 7;
      return bitsData >>> 7;
    }
    function decodeHuffman(tree) {
      var node = tree, bit;
      while ((bit = readBit()) !== null) {
        node = node[bit];
        if (typeof node === 'number')
          return node;
        if (typeof node !== 'object')
          throw new Error("invalid huffman sequence");
      }
      return null;
    }
    function receive(length) {
      var n = 0;
      while (length > 0) {
        var bit = readBit();
        if (bit === null) return;
        n = (n << 1) | bit;
        length--;
      }
      return n;
    }
    function receiveAndExtend(length) {
      var n = receive(length);
      if (n >= 1 << (length - 1))
        return n;
      return n + (-1 << length) + 1;
    }
    function decodeBaseline(component, zz) {
      var t = decodeHuffman(component.huffmanTableDC);
      var diff = t === 0 ? 0 : receiveAndExtend(t);
      zz[0]= (component.pred += diff);
      var k = 1;
      while (k < 64) {
        var rs = decodeHuffman(component.huffmanTableAC);
        var s = rs & 15, r = rs >> 4;
        if (s === 0) {
          if (r < 15)
            break;
          k += 16;
          continue;
        }
        k += r;
        var z = dctZigZag[k];
        zz[z] = receiveAndExtend(s);
        k++;
      }
    }
    function decodeDCFirst(component, zz) {
      var t = decodeHuffman(component.huffmanTableDC);
      var diff = t === 0 ? 0 : (receiveAndExtend(t) << successive);
      zz[0] = (component.pred += diff);
    }
    function decodeDCSuccessive(component, zz) {
      zz[0] |= readBit() << successive;
    }
    var eobrun = 0;
    function decodeACFirst(component, zz) {
      if (eobrun > 0) {
        eobrun--;
        return;
      }
      var k = spectralStart, e = spectralEnd;
      while (k <= e) {
        var rs = decodeHuffman(component.huffmanTableAC);
        var s = rs & 15, r = rs >> 4;
        if (s === 0) {
          if (r < 15) {
            eobrun = receive(r) + (1 << r) - 1;
            break;
          }
          k += 16;
          continue;
        }
        k += r;
        var z = dctZigZag[k];
        zz[z] = receiveAndExtend(s) * (1 << successive);
        k++;
      }
    }
    var successiveACState = 0, successiveACNextValue;
    function decodeACSuccessive(component, zz) {
      var k = spectralStart, e = spectralEnd, r = 0;
      while (k <= e) {
        var z = dctZigZag[k];
        var direction = zz[z] < 0 ? -1 : 1;
        switch (successiveACState) {
        case 0: // initial state
          var rs = decodeHuffman(component.huffmanTableAC);
          var s = rs & 15, r = rs >> 4;
          if (s === 0) {
            if (r < 15) {
              eobrun = receive(r) + (1 << r);
              successiveACState = 4;
            } else {
              r = 16;
              successiveACState = 1;
            }
          } else {
            if (s !== 1)
              throw new Error("invalid ACn encoding");
            successiveACNextValue = receiveAndExtend(s);
            successiveACState = r ? 2 : 3;
          }
          continue;
        case 1: // skipping r zero items
        case 2:
          if (zz[z])
            zz[z] += (readBit() << successive) * direction;
          else {
            r--;
            if (r === 0)
              successiveACState = successiveACState == 2 ? 3 : 0;
          }
          break;
        case 3: // set value for a zero item
          if (zz[z])
            zz[z] += (readBit() << successive) * direction;
          else {
            zz[z] = successiveACNextValue << successive;
            successiveACState = 0;
          }
          break;
        case 4: // eob
          if (zz[z])
            zz[z] += (readBit() << successive) * direction;
          break;
        }
        k++;
      }
      if (successiveACState === 4) {
        eobrun--;
        if (eobrun === 0)
          successiveACState = 0;
      }
    }
    function decodeMcu(component, decode, mcu, row, col) {
      var mcuRow = (mcu / mcusPerLine) | 0;
      var mcuCol = mcu % mcusPerLine;
      var blockRow = mcuRow * component.v + row;
      var blockCol = mcuCol * component.h + col;
      // If the block is missing and we're in tolerant mode, just skip it.
      if (component.blocks[blockRow] === undefined && opts.tolerantDecoding)
        return;
      decode(component, component.blocks[blockRow][blockCol]);
    }
    function decodeBlock(component, decode, mcu) {
      var blockRow = (mcu / component.blocksPerLine) | 0;
      var blockCol = mcu % component.blocksPerLine;
      // If the block is missing and we're in tolerant mode, just skip it.
      if (component.blocks[blockRow] === undefined && opts.tolerantDecoding)
        return;
      decode(component, component.blocks[blockRow][blockCol]);
    }

    var componentsLength = components.length;
    var component, i, j, k, n;
    var decodeFn;
    if (progressive) {
      if (spectralStart === 0)
        decodeFn = successivePrev === 0 ? decodeDCFirst : decodeDCSuccessive;
      else
        decodeFn = successivePrev === 0 ? decodeACFirst : decodeACSuccessive;
    } else {
      decodeFn = decodeBaseline;
    }

    var mcu = 0, marker;
    var mcuExpected;
    if (componentsLength == 1) {
      mcuExpected = components[0].blocksPerLine * components[0].blocksPerColumn;
    } else {
      mcuExpected = mcusPerLine * frame.mcusPerColumn;
    }
    if (!resetInterval) resetInterval = mcuExpected;

    var h, v;
    while (mcu < mcuExpected) {
      // reset interval stuff
      for (i = 0; i < componentsLength; i++)
        components[i].pred = 0;
      eobrun = 0;

      if (componentsLength == 1) {
        component = components[0];
        for (n = 0; n < resetInterval; n++) {
          decodeBlock(component, decodeFn, mcu);
          mcu++;
        }
      } else {
        for (n = 0; n < resetInterval; n++) {
          for (i = 0; i < componentsLength; i++) {
            component = components[i];
            h = component.h;
            v = component.v;
            for (j = 0; j < v; j++) {
              for (k = 0; k < h; k++) {
                decodeMcu(component, decodeFn, mcu, j, k);
              }
            }
          }
          mcu++;

          // If we've reached our expected MCU's, stop decoding
          if (mcu === mcuExpected) break;
        }
      }

      if (mcu === mcuExpected) {
        // Skip trailing bytes at the end of the scan - until we reach the next marker
        do {
          if (data[offset] === 0xFF) {
            if (data[offset + 1] !== 0x00) {
              break;
            }
          }
          offset += 1;
        } while (offset < data.length - 2);
      }

      // find marker
      bitsCount = 0;
      marker = (data[offset] << 8) | data[offset + 1];
      if (marker < 0xFF00) {
        throw new Error("marker was not found");
      }

      if (marker >= 0xFFD0 && marker <= 0xFFD7) { // RSTx
        offset += 2;
      }
      else
        break;
    }

    return offset - startOffset;
  }

  function buildComponentData(frame, component) {
    var lines = [];
    var blocksPerLine = component.blocksPerLine;
    var blocksPerColumn = component.blocksPerColumn;
    var samplesPerLine = blocksPerLine << 3;
    // Only 1 used per invocation of this function and garbage collected after invocation, so no need to account for its memory footprint.
    var R = new Int32Array(64), r = new Uint8Array(64);

    // A port of poppler's IDCT method which in turn is taken from:
    //   Christoph Loeffler, Adriaan Ligtenberg, George S. Moschytz,
    //   "Practical Fast 1-D DCT Algorithms with 11 Multiplications",
    //   IEEE Intl. Conf. on Acoustics, Speech & Signal Processing, 1989,
    //   988-991.
    function quantizeAndInverse(zz, dataOut, dataIn) {
      var qt = component.quantizationTable;
      var v0, v1, v2, v3, v4, v5, v6, v7, t;
      var p = dataIn;
      var i;

      // dequant
      for (i = 0; i < 64; i++)
        p[i] = zz[i] * qt[i];

      // inverse DCT on rows
      for (i = 0; i < 8; ++i) {
        var row = 8 * i;

        // check for all-zero AC coefficients
        if (p[1 + row] == 0 && p[2 + row] == 0 && p[3 + row] == 0 &&
            p[4 + row] == 0 && p[5 + row] == 0 && p[6 + row] == 0 &&
            p[7 + row] == 0) {
          t = (dctSqrt2 * p[0 + row] + 512) >> 10;
          p[0 + row] = t;
          p[1 + row] = t;
          p[2 + row] = t;
          p[3 + row] = t;
          p[4 + row] = t;
          p[5 + row] = t;
          p[6 + row] = t;
          p[7 + row] = t;
          continue;
        }

        // stage 4
        v0 = (dctSqrt2 * p[0 + row] + 128) >> 8;
        v1 = (dctSqrt2 * p[4 + row] + 128) >> 8;
        v2 = p[2 + row];
        v3 = p[6 + row];
        v4 = (dctSqrt1d2 * (p[1 + row] - p[7 + row]) + 128) >> 8;
        v7 = (dctSqrt1d2 * (p[1 + row] + p[7 + row]) + 128) >> 8;
        v5 = p[3 + row] << 4;
        v6 = p[5 + row] << 4;

        // stage 3
        t = (v0 - v1+ 1) >> 1;
        v0 = (v0 + v1 + 1) >> 1;
        v1 = t;
        t = (v2 * dctSin6 + v3 * dctCos6 + 128) >> 8;
        v2 = (v2 * dctCos6 - v3 * dctSin6 + 128) >> 8;
        v3 = t;
        t = (v4 - v6 + 1) >> 1;
        v4 = (v4 + v6 + 1) >> 1;
        v6 = t;
        t = (v7 + v5 + 1) >> 1;
        v5 = (v7 - v5 + 1) >> 1;
        v7 = t;

        // stage 2
        t = (v0 - v3 + 1) >> 1;
        v0 = (v0 + v3 + 1) >> 1;
        v3 = t;
        t = (v1 - v2 + 1) >> 1;
        v1 = (v1 + v2 + 1) >> 1;
        v2 = t;
        t = (v4 * dctSin3 + v7 * dctCos3 + 2048) >> 12;
        v4 = (v4 * dctCos3 - v7 * dctSin3 + 2048) >> 12;
        v7 = t;
        t = (v5 * dctSin1 + v6 * dctCos1 + 2048) >> 12;
        v5 = (v5 * dctCos1 - v6 * dctSin1 + 2048) >> 12;
        v6 = t;

        // stage 1
        p[0 + row] = v0 + v7;
        p[7 + row] = v0 - v7;
        p[1 + row] = v1 + v6;
        p[6 + row] = v1 - v6;
        p[2 + row] = v2 + v5;
        p[5 + row] = v2 - v5;
        p[3 + row] = v3 + v4;
        p[4 + row] = v3 - v4;
      }

      // inverse DCT on columns
      for (i = 0; i < 8; ++i) {
        var col = i;

        // check for all-zero AC coefficients
        if (p[1*8 + col] == 0 && p[2*8 + col] == 0 && p[3*8 + col] == 0 &&
            p[4*8 + col] == 0 && p[5*8 + col] == 0 && p[6*8 + col] == 0 &&
            p[7*8 + col] == 0) {
          t = (dctSqrt2 * dataIn[i+0] + 8192) >> 14;
          p[0*8 + col] = t;
          p[1*8 + col] = t;
          p[2*8 + col] = t;
          p[3*8 + col] = t;
          p[4*8 + col] = t;
          p[5*8 + col] = t;
          p[6*8 + col] = t;
          p[7*8 + col] = t;
          continue;
        }

        // stage 4
        v0 = (dctSqrt2 * p[0*8 + col] + 2048) >> 12;
        v1 = (dctSqrt2 * p[4*8 + col] + 2048) >> 12;
        v2 = p[2*8 + col];
        v3 = p[6*8 + col];
        v4 = (dctSqrt1d2 * (p[1*8 + col] - p[7*8 + col]) + 2048) >> 12;
        v7 = (dctSqrt1d2 * (p[1*8 + col] + p[7*8 + col]) + 2048) >> 12;
        v5 = p[3*8 + col];
        v6 = p[5*8 + col];

        // stage 3
        t = (v0 - v1 + 1) >> 1;
        v0 = (v0 + v1 + 1) >> 1;
        v1 = t;
        t = (v2 * dctSin6 + v3 * dctCos6 + 2048) >> 12;
        v2 = (v2 * dctCos6 - v3 * dctSin6 + 2048) >> 12;
        v3 = t;
        t = (v4 - v6 + 1) >> 1;
        v4 = (v4 + v6 + 1) >> 1;
        v6 = t;
        t = (v7 + v5 + 1) >> 1;
        v5 = (v7 - v5 + 1) >> 1;
        v7 = t;

        // stage 2
        t = (v0 - v3 + 1) >> 1;
        v0 = (v0 + v3 + 1) >> 1;
        v3 = t;
        t = (v1 - v2 + 1) >> 1;
        v1 = (v1 + v2 + 1) >> 1;
        v2 = t;
        t = (v4 * dctSin3 + v7 * dctCos3 + 2048) >> 12;
        v4 = (v4 * dctCos3 - v7 * dctSin3 + 2048) >> 12;
        v7 = t;
        t = (v5 * dctSin1 + v6 * dctCos1 + 2048) >> 12;
        v5 = (v5 * dctCos1 - v6 * dctSin1 + 2048) >> 12;
        v6 = t;

        // stage 1
        p[0*8 + col] = v0 + v7;
        p[7*8 + col] = v0 - v7;
        p[1*8 + col] = v1 + v6;
        p[6*8 + col] = v1 - v6;
        p[2*8 + col] = v2 + v5;
        p[5*8 + col] = v2 - v5;
        p[3*8 + col] = v3 + v4;
        p[4*8 + col] = v3 - v4;
      }

      // convert to 8-bit integers
      for (i = 0; i < 64; ++i) {
        var sample = 128 + ((p[i] + 8) >> 4);
        dataOut[i] = sample < 0 ? 0 : sample > 0xFF ? 0xFF : sample;
      }
    }

    requestMemoryAllocation(samplesPerLine * blocksPerColumn * 8);

    var i, j;
    for (var blockRow = 0; blockRow < blocksPerColumn; blockRow++) {
      var scanLine = blockRow << 3;
      for (i = 0; i < 8; i++)
        lines.push(new Uint8Array(samplesPerLine));
      for (var blockCol = 0; blockCol < blocksPerLine; blockCol++) {
        quantizeAndInverse(component.blocks[blockRow][blockCol], r, R);

        var offset = 0, sample = blockCol << 3;
        for (j = 0; j < 8; j++) {
          var line = lines[scanLine + j];
          for (i = 0; i < 8; i++)
            line[sample + i] = r[offset++];
        }
      }
    }
    return lines;
  }

  function clampTo8bit(a) {
    return a < 0 ? 0 : a > 255 ? 255 : a;
  }

  constructor.prototype = {
    load: function load(path) {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", path, true);
      xhr.responseType = "arraybuffer";
      xhr.onload = (function() {
        // TODO catch parse error
        var data = new Uint8Array(xhr.response || xhr.mozResponseArrayBuffer);
        this.parse(data);
        if (this.onload)
          this.onload();
      }).bind(this);
      xhr.send(null);
    },
    parse: function parse(data) {
      var maxResolutionInPixels = this.opts.maxResolutionInMP * 1000 * 1000;
      var offset = 0, length = data.length;
      function readUint16() {
        var value = (data[offset] << 8) | data[offset + 1];
        offset += 2;
        return value;
      }
      function readDataBlock() {
        var length = readUint16();
        var array = data.subarray(offset, offset + length - 2);
        offset += array.length;
        return array;
      }
      function prepareComponents(frame) {
        // According to the JPEG standard, the sampling factor must be between 1 and 4
        // See https://github.com/libjpeg-turbo/libjpeg-turbo/blob/9abeff46d87bd201a952e276f3e4339556a403a3/libjpeg.txt#L1138-L1146
        var maxH = 1, maxV = 1;
        var component, componentId;
        for (componentId in frame.components) {
          if (frame.components.hasOwnProperty(componentId)) {
            component = frame.components[componentId];
            if (maxH < component.h) maxH = component.h;
            if (maxV < component.v) maxV = component.v;
          }
        }
        var mcusPerLine = Math.ceil(frame.samplesPerLine / 8 / maxH);
        var mcusPerColumn = Math.ceil(frame.scanLines / 8 / maxV);
        for (componentId in frame.components) {
          if (frame.components.hasOwnProperty(componentId)) {
            component = frame.components[componentId];
            var blocksPerLine = Math.ceil(Math.ceil(frame.samplesPerLine / 8) * component.h / maxH);
            var blocksPerColumn = Math.ceil(Math.ceil(frame.scanLines  / 8) * component.v / maxV);
            var blocksPerLineForMcu = mcusPerLine * component.h;
            var blocksPerColumnForMcu = mcusPerColumn * component.v;
            var blocksToAllocate = blocksPerColumnForMcu * blocksPerLineForMcu;
            var blocks = [];

            // Each block is a Int32Array of length 64 (4 x 64 = 256 bytes)
            requestMemoryAllocation(blocksToAllocate * 256);

            for (var i = 0; i < blocksPerColumnForMcu; i++) {
              var row = [];
              for (var j = 0; j < blocksPerLineForMcu; j++)
                row.push(new Int32Array(64));
              blocks.push(row);
            }
            component.blocksPerLine = blocksPerLine;
            component.blocksPerColumn = blocksPerColumn;
            component.blocks = blocks;
          }
        }
        frame.maxH = maxH;
        frame.maxV = maxV;
        frame.mcusPerLine = mcusPerLine;
        frame.mcusPerColumn = mcusPerColumn;
      }
      var jfif = null;
      var adobe = null;
      var pixels = null;
      var frame, resetInterval;
      var quantizationTables = [], frames = [];
      var huffmanTablesAC = [], huffmanTablesDC = [];
      var fileMarker = readUint16();
      var malformedDataOffset = -1;
      this.comments = [];
      if (fileMarker != 0xFFD8) { // SOI (Start of Image)
        throw new Error("SOI not found");
      }

      fileMarker = readUint16();
      while (fileMarker != 0xFFD9) { // EOI (End of image)
        var i, j, l;
        switch(fileMarker) {
          case 0xFF00: break;
          case 0xFFE0: // APP0 (Application Specific)
          case 0xFFE1: // APP1
          case 0xFFE2: // APP2
          case 0xFFE3: // APP3
          case 0xFFE4: // APP4
          case 0xFFE5: // APP5
          case 0xFFE6: // APP6
          case 0xFFE7: // APP7
          case 0xFFE8: // APP8
          case 0xFFE9: // APP9
          case 0xFFEA: // APP10
          case 0xFFEB: // APP11
          case 0xFFEC: // APP12
          case 0xFFED: // APP13
          case 0xFFEE: // APP14
          case 0xFFEF: // APP15
          case 0xFFFE: // COM (Comment)
            var appData = readDataBlock();

            if (fileMarker === 0xFFFE) {
              var comment = String.fromCharCode.apply(null, appData);
              this.comments.push(comment);
            }

            if (fileMarker === 0xFFE0) {
              if (appData[0] === 0x4A && appData[1] === 0x46 && appData[2] === 0x49 &&
                appData[3] === 0x46 && appData[4] === 0) { // 'JFIF\x00'
                jfif = {
                  version: { major: appData[5], minor: appData[6] },
                  densityUnits: appData[7],
                  xDensity: (appData[8] << 8) | appData[9],
                  yDensity: (appData[10] << 8) | appData[11],
                  thumbWidth: appData[12],
                  thumbHeight: appData[13],
                  thumbData: appData.subarray(14, 14 + 3 * appData[12] * appData[13])
                };
              }
            }
            // TODO APP1 - Exif
            if (fileMarker === 0xFFE1) {
              if (appData[0] === 0x45 &&
                appData[1] === 0x78 &&
                appData[2] === 0x69 &&
                appData[3] === 0x66 &&
                appData[4] === 0) { // 'EXIF\x00'
                this.exifBuffer = appData.subarray(5, appData.length);
              }
            }

            if (fileMarker === 0xFFEE) {
              if (appData[0] === 0x41 && appData[1] === 0x64 && appData[2] === 0x6F &&
                appData[3] === 0x62 && appData[4] === 0x65 && appData[5] === 0) { // 'Adobe\x00'
                adobe = {
                  version: appData[6],
                  flags0: (appData[7] << 8) | appData[8],
                  flags1: (appData[9] << 8) | appData[10],
                  transformCode: appData[11]
                };
              }
            }
            break;

          case 0xFFDB: // DQT (Define Quantization Tables)
            var quantizationTablesLength = readUint16();
            var quantizationTablesEnd = quantizationTablesLength + offset - 2;
            while (offset < quantizationTablesEnd) {
              var quantizationTableSpec = data[offset++];
              requestMemoryAllocation(64 * 4);
              var tableData = new Int32Array(64);
              if ((quantizationTableSpec >> 4) === 0) { // 8 bit values
                for (j = 0; j < 64; j++) {
                  var z = dctZigZag[j];
                  tableData[z] = data[offset++];
                }
              } else if ((quantizationTableSpec >> 4) === 1) { //16 bit
                for (j = 0; j < 64; j++) {
                  var z = dctZigZag[j];
                  tableData[z] = readUint16();
                }
              } else
                throw new Error("DQT: invalid table spec");
              quantizationTables[quantizationTableSpec & 15] = tableData;
            }
            break;

          case 0xFFC0: // SOF0 (Start of Frame, Baseline DCT)
          case 0xFFC1: // SOF1 (Start of Frame, Extended DCT)
          case 0xFFC2: // SOF2 (Start of Frame, Progressive DCT)
            readUint16(); // skip data length
            frame = {};
            frame.extended = (fileMarker === 0xFFC1);
            frame.progressive = (fileMarker === 0xFFC2);
            frame.precision = data[offset++];
            frame.scanLines = readUint16();
            frame.samplesPerLine = readUint16();
            frame.components = {};
            frame.componentsOrder = [];

            var pixelsInFrame = frame.scanLines * frame.samplesPerLine;
            if (pixelsInFrame > maxResolutionInPixels) {
              var exceededAmount = Math.ceil((pixelsInFrame - maxResolutionInPixels) / 1e6);
              throw new Error('maxResolutionInMP limit exceeded by ' + (exceededAmount) + 'MP');
            }

            var componentsCount = data[offset++], componentId;
            var maxH = 0, maxV = 0;
            for (i = 0; i < componentsCount; i++) {
              componentId = data[offset];
              var h = data[offset + 1] >> 4;
              var v = data[offset + 1] & 15;
              var qId = data[offset + 2];

              if ( h <= 0 || v <= 0 ) {
                throw new Error('Invalid sampling factor, expected values above 0');
              }

              frame.componentsOrder.push(componentId);
              frame.components[componentId] = {
                h: h,
                v: v,
                quantizationIdx: qId
              };
              offset += 3;
            }
            prepareComponents(frame);
            frames.push(frame);
            break;

          case 0xFFC4: // DHT (Define Huffman Tables)
            var huffmanLength = readUint16();
            for (i = 2; i < huffmanLength;) {
              var huffmanTableSpec = data[offset++];
              var codeLengths = new Uint8Array(16);
              var codeLengthSum = 0;
              for (j = 0; j < 16; j++, offset++) {
                codeLengthSum += (codeLengths[j] = data[offset]);
              }
              requestMemoryAllocation(16 + codeLengthSum);
              var huffmanValues = new Uint8Array(codeLengthSum);
              for (j = 0; j < codeLengthSum; j++, offset++)
                huffmanValues[j] = data[offset];
              i += 17 + codeLengthSum;

              ((huffmanTableSpec >> 4) === 0 ?
                huffmanTablesDC : huffmanTablesAC)[huffmanTableSpec & 15] =
                buildHuffmanTable(codeLengths, huffmanValues);
            }
            break;

          case 0xFFDD: // DRI (Define Restart Interval)
            readUint16(); // skip data length
            resetInterval = readUint16();
            break;

          case 0xFFDC: // Number of Lines marker
            readUint16() // skip data length
            readUint16() // Ignore this data since it represents the image height
            break;

          case 0xFFDA: // SOS (Start of Scan)
            var scanLength = readUint16();
            var selectorsCount = data[offset++];
            var components = [], component;
            for (i = 0; i < selectorsCount; i++) {
              component = frame.components[data[offset++]];
              var tableSpec = data[offset++];
              component.huffmanTableDC = huffmanTablesDC[tableSpec >> 4];
              component.huffmanTableAC = huffmanTablesAC[tableSpec & 15];
              components.push(component);
            }
            var spectralStart = data[offset++];
            var spectralEnd = data[offset++];
            var successiveApproximation = data[offset++];
            var processed = decodeScan(data, offset,
              frame, components, resetInterval,
              spectralStart, spectralEnd,
              successiveApproximation >> 4, successiveApproximation & 15, this.opts);
            offset += processed;
            break;

          case 0xFFFF: // Fill bytes
            if (data[offset] !== 0xFF) { // Avoid skipping a valid marker.
              offset--;
            }
            break;
          default:
            if (data[offset - 3] == 0xFF &&
                data[offset - 2] >= 0xC0 && data[offset - 2] <= 0xFE) {
              // could be incorrect encoding -- last 0xFF byte of the previous
              // block was eaten by the encoder
              offset -= 3;
              break;
            }
            else if (fileMarker === 0xE0 || fileMarker == 0xE1) {
              // Recover from malformed APP1 markers popular in some phone models.
              // See https://github.com/eugeneware/jpeg-js/issues/82
              if (malformedDataOffset !== -1) {
                throw new Error('first unknown JPEG marker at offset ' + (malformedDataOffset.toString(16)) + ', second unknown JPEG marker ' + (fileMarker.toString(16)) + ' at offset ' + ((offset - 1).toString(16)) + '');
              }
              malformedDataOffset = offset - 1;
              var nextOffset = readUint16();
              if (data[offset + nextOffset - 2] === 0xFF) {
                offset += nextOffset - 2;
                break;
              }
            }
            throw new Error("unknown JPEG marker " + fileMarker.toString(16));
        }
        fileMarker = readUint16();
      }
      if (frames.length != 1)
        throw new Error("only single frame JPEGs supported");

      // set each frame's components quantization table
      for (var i = 0; i < frames.length; i++) {
        var cp = frames[i].components;
        for (var j in cp) {
          cp[j].quantizationTable = quantizationTables[cp[j].quantizationIdx];
          delete cp[j].quantizationIdx;
        }
      }

      this.width = frame.samplesPerLine;
      this.height = frame.scanLines;
      this.jfif = jfif;
      this.adobe = adobe;
      this.components = [];
      for (var i = 0; i < frame.componentsOrder.length; i++) {
        var component = frame.components[frame.componentsOrder[i]];
        this.components.push({
          lines: buildComponentData(frame, component),
          scaleX: component.h / frame.maxH,
          scaleY: component.v / frame.maxV
        });
      }
    },
    getData: function getData(width, height) {
      var scaleX = this.width / width, scaleY = this.height / height;

      var component1, component2, component3, component4;
      var component1Line, component2Line, component3Line, component4Line;
      var x, y;
      var offset = 0;
      var Y, Cb, Cr, K, C, M, Ye, R, G, B;
      var colorTransform;
      var dataLength = width * height * this.components.length;
      requestMemoryAllocation(dataLength);
      var data = new Uint8Array(dataLength);
      switch (this.components.length) {
        case 1:
          component1 = this.components[0];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              Y = component1Line[0 | (x * component1.scaleX * scaleX)];

              data[offset++] = Y;
            }
          }
          break;
        case 2:
          // PDF might compress two component data in custom colorspace
          component1 = this.components[0];
          component2 = this.components[1];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            component2Line = component2.lines[0 | (y * component2.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              Y = component1Line[0 | (x * component1.scaleX * scaleX)];
              data[offset++] = Y;
              Y = component2Line[0 | (x * component2.scaleX * scaleX)];
              data[offset++] = Y;
            }
          }
          break;
        case 3:
          // The default transform for three components is true
          colorTransform = true;
          // The adobe transform marker overrides any previous setting
          if (this.adobe && this.adobe.transformCode)
            colorTransform = true;
          else if (typeof this.opts.colorTransform !== 'undefined')
            colorTransform = !!this.opts.colorTransform;

          component1 = this.components[0];
          component2 = this.components[1];
          component3 = this.components[2];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            component2Line = component2.lines[0 | (y * component2.scaleY * scaleY)];
            component3Line = component3.lines[0 | (y * component3.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              if (!colorTransform) {
                R = component1Line[0 | (x * component1.scaleX * scaleX)];
                G = component2Line[0 | (x * component2.scaleX * scaleX)];
                B = component3Line[0 | (x * component3.scaleX * scaleX)];
              } else {
                Y = component1Line[0 | (x * component1.scaleX * scaleX)];
                Cb = component2Line[0 | (x * component2.scaleX * scaleX)];
                Cr = component3Line[0 | (x * component3.scaleX * scaleX)];

                R = clampTo8bit(Y + 1.402 * (Cr - 128));
                G = clampTo8bit(Y - 0.3441363 * (Cb - 128) - 0.71413636 * (Cr - 128));
                B = clampTo8bit(Y + 1.772 * (Cb - 128));
              }

              data[offset++] = R;
              data[offset++] = G;
              data[offset++] = B;
            }
          }
          break;
        case 4:
          if (!this.adobe)
            throw new Error('Unsupported color mode (4 components)');
          // The default transform for four components is false
          colorTransform = false;
          // The adobe transform marker overrides any previous setting
          if (this.adobe && this.adobe.transformCode)
            colorTransform = true;
          else if (typeof this.opts.colorTransform !== 'undefined')
            colorTransform = !!this.opts.colorTransform;

          component1 = this.components[0];
          component2 = this.components[1];
          component3 = this.components[2];
          component4 = this.components[3];
          for (y = 0; y < height; y++) {
            component1Line = component1.lines[0 | (y * component1.scaleY * scaleY)];
            component2Line = component2.lines[0 | (y * component2.scaleY * scaleY)];
            component3Line = component3.lines[0 | (y * component3.scaleY * scaleY)];
            component4Line = component4.lines[0 | (y * component4.scaleY * scaleY)];
            for (x = 0; x < width; x++) {
              if (!colorTransform) {
                C = component1Line[0 | (x * component1.scaleX * scaleX)];
                M = component2Line[0 | (x * component2.scaleX * scaleX)];
                Ye = component3Line[0 | (x * component3.scaleX * scaleX)];
                K = component4Line[0 | (x * component4.scaleX * scaleX)];
              } else {
                Y = component1Line[0 | (x * component1.scaleX * scaleX)];
                Cb = component2Line[0 | (x * component2.scaleX * scaleX)];
                Cr = component3Line[0 | (x * component3.scaleX * scaleX)];
                K = component4Line[0 | (x * component4.scaleX * scaleX)];

                C = 255 - clampTo8bit(Y + 1.402 * (Cr - 128));
                M = 255 - clampTo8bit(Y - 0.3441363 * (Cb - 128) - 0.71413636 * (Cr - 128));
                Ye = 255 - clampTo8bit(Y + 1.772 * (Cb - 128));
              }
              data[offset++] = 255-C;
              data[offset++] = 255-M;
              data[offset++] = 255-Ye;
              data[offset++] = 255-K;
            }
          }
          break;
        default:
          throw new Error('Unsupported color mode');
      }
      return data;
    },
    copyToImageData: function copyToImageData(imageData, formatAsRGBA) {
      var width = imageData.width, height = imageData.height;
      var imageDataArray = imageData.data;
      var data = this.getData(width, height);
      var i = 0, j = 0, x, y;
      var Y, K, C, M, R, G, B;
      switch (this.components.length) {
        case 1:
          for (y = 0; y < height; y++) {
            for (x = 0; x < width; x++) {
              Y = data[i++];

              imageDataArray[j++] = Y;
              imageDataArray[j++] = Y;
              imageDataArray[j++] = Y;
              if (formatAsRGBA) {
                imageDataArray[j++] = 255;
              }
            }
          }
          break;
        case 3:
          for (y = 0; y < height; y++) {
            for (x = 0; x < width; x++) {
              R = data[i++];
              G = data[i++];
              B = data[i++];

              imageDataArray[j++] = R;
              imageDataArray[j++] = G;
              imageDataArray[j++] = B;
              if (formatAsRGBA) {
                imageDataArray[j++] = 255;
              }
            }
          }
          break;
        case 4:
          for (y = 0; y < height; y++) {
            for (x = 0; x < width; x++) {
              C = data[i++];
              M = data[i++];
              Y = data[i++];
              K = data[i++];

              R = 255 - clampTo8bit(C * (1 - K / 255) + K);
              G = 255 - clampTo8bit(M * (1 - K / 255) + K);
              B = 255 - clampTo8bit(Y * (1 - K / 255) + K);

              imageDataArray[j++] = R;
              imageDataArray[j++] = G;
              imageDataArray[j++] = B;
              if (formatAsRGBA) {
                imageDataArray[j++] = 255;
              }
            }
          }
          break;
        default:
          throw new Error('Unsupported color mode');
      }
    }
  };


  // We cap the amount of memory used by jpeg-js to avoid unexpected OOMs from untrusted content.
  var totalBytesAllocated = 0;
  var maxMemoryUsageBytes = 0;
  function requestMemoryAllocation(increaseAmount) {
    var totalMemoryImpactBytes = totalBytesAllocated + increaseAmount;
    if (totalMemoryImpactBytes > maxMemoryUsageBytes) {
      var exceededAmount = Math.ceil((totalMemoryImpactBytes - maxMemoryUsageBytes) / 1024 / 1024);
      throw new Error('maxMemoryUsageInMB limit exceeded by at least ' + (exceededAmount) + 'MB');
    }

    totalBytesAllocated = totalMemoryImpactBytes;
  }

  constructor.resetMaxMemoryUsage = function (maxMemoryUsageBytes_) {
    totalBytesAllocated = 0;
    maxMemoryUsageBytes = maxMemoryUsageBytes_;
  };

  constructor.getBytesAllocated = function () {
    return totalBytesAllocated;
  };

  constructor.requestMemoryAllocation = requestMemoryAllocation;

  return constructor;
})();


  return function (bytes, width, height) {
    var decoder = new JpegImage();
    decoder.opts = {maxResolutionInMP: width * height / 1000000, tolerantDecoding: false};
    JpegImage.resetMaxMemoryUsage(12 * 1024 * 1024);
    decoder.parse(bytes);
    if (decoder.width !== width || decoder.height !== height) throw Error('Unexpected artwork size');
    var image = {width: width, height: height, data: new Uint8Array(width * height * 4)};
    decoder.copyToImageData(image, true);
    return new Uint32Array(image.data.buffer);
  };
}());

/*
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "{}"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright {yyyy} {name of copyright owner}

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
*/

// Generated from Sources/CFirelight/firelight.c by scripts/build-firelight-core.py.
var PortageFirelightCore = (function () {

  var bufferView;
  var base64ReverseLookup = new Uint8Array(123/*'z'+1*/);
  for (var i = 25; i >= 0; --i) {
    base64ReverseLookup[48+i] = 52+i; // '0-9'
    base64ReverseLookup[65+i] = i; // 'A-Z'
    base64ReverseLookup[97+i] = 26+i; // 'a-z'
  }
  base64ReverseLookup[43] = 62; // '+'
  base64ReverseLookup[47] = 63; // '/'
  /** @noinline Inlining this function would mean expanding the base64 string 4x times in the source code, which Closure seems to be happy to do. */
  function base64DecodeToExistingUint8Array(uint8Array, offset, b64) {
    var b1, b2, i = 0, j = offset, bLength = b64.length, end = offset + (bLength*3>>2) - (b64[bLength-2] == '=') - (b64[bLength-1] == '=');
    for (; i < bLength; i += 4) {
      b1 = base64ReverseLookup[b64.charCodeAt(i+1)];
      b2 = base64ReverseLookup[b64.charCodeAt(i+2)];
      uint8Array[j++] = base64ReverseLookup[b64.charCodeAt(i)] << 2 | b1 >> 4;
      if (j < end) uint8Array[j++] = b1 << 4 | b2 >> 2;
      if (j < end) uint8Array[j++] = b2 << 6 | base64ReverseLookup[b64.charCodeAt(i+3)];
    }
    return uint8Array;
  }
function initActiveSegments(imports) {
  base64DecodeToExistingUint8Array(bufferView, 65536, "BwAAAAcAAAACAAAA/////wgAAAAFAAAA/////wYAAAAGAAAABAAAAAQAAAD/////");
}
function asmFunc(imports) {
 var buffer = new ArrayBuffer(3276800);
 var HEAP8 = new Int8Array(buffer);
 var HEAP16 = new Int16Array(buffer);
 var HEAP32 = new Int32Array(buffer);
 var HEAPU8 = new Uint8Array(buffer);
 var HEAPU16 = new Uint16Array(buffer);
 var HEAPU32 = new Uint32Array(buffer);
 var HEAPF32 = new Float32Array(buffer);
 var HEAPF64 = new Float64Array(buffer);
 var Math_imul = Math.imul;
 var Math_fround = Math.fround;
 var Math_abs = Math.abs;
 var Math_clz32 = Math.clz32;
 var Math_min = Math.min;
 var Math_max = Math.max;
 var Math_floor = Math.floor;
 var Math_ceil = Math.ceil;
 var Math_trunc = Math.trunc;
 var Math_sqrt = Math.sqrt;
 var env = imports.env;
 var expf = env.expf;
 var logf = env.logf;
 var sinf = env.sinf;
 var cosf = env.cosf;
 var __stack_pointer = 65536;
 function fl_instance() {
  return 65584 | 0;
 }

 function fl_plate($0) {
  $0 = $0 | 0;
  return $0 | 0;
 }

 function fl_parameters($0) {
  $0 = $0 | 0;
  return $0 + 2654720 | 0 | 0;
 }

 function fl_mask($0) {
  $0 = $0 | 0;
  return $0 + 2745396 | 0 | 0;
 }

 function fl_configure($0, $1, $2, $3) {
  $0 = $0 | 0;
  $1 = $1 | 0;
  $2 = +$2;
  $3 = $3 | 0;
  var $4 = Math_fround(0), $5 = Math_fround(0), $6 = Math_fround(0), $7 = 0, $8 = 0, $9 = Math_fround(0), wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
  $7 = 0;
  block : {
   if (!($2 <= 1.5)) {
    break block
   }
   if ($1 >>> 0 > 65535 >>> 0) {
    break block
   }
   if (!($2 >= .25)) {
    break block
   }
   HEAP32[($0 + 2761404 | 0) >> 2] = $3;
   HEAP32[($0 + 2761400 | 0) >> 2] = $1;
   HEAP32[($0 + 2761416 | 0) >> 2] = 1;
   $4 = HEAPF32[($0 + 2654720 | 0) >> 2];
   HEAPF32[($0 + 2655008 | 0) >> 2] = $4;
   $5 = HEAPF32[($0 + 2654724 | 0) >> 2];
   HEAPF32[($0 + 2655012 | 0) >> 2] = $5;
   $6 = HEAPF32[($0 + 2654728 | 0) >> 2];
   HEAPF32[($0 + 2655016 | 0) >> 2] = $6;
   $9 = HEAPF32[($0 + 2654732 | 0) >> 2];
   HEAPF32[($0 + 2655020 | 0) >> 2] = $9;
   if ($3) {
    if (!($4 >= Math_fround(0.0))) {
     break block
    }
    if (!($4 <= Math_fround(768.0))) {
     break block
    }
    if (!($5 >= Math_fround(0.0))) {
     break block
    }
    if (!($5 <= Math_fround(432.0))) {
     break block
    }
    if (!($6 >= Math_fround(8.0))) {
     break block
    }
    if (!($6 <= Math_fround(240.0))) {
     break block
    }
    if (!($9 >= Math_fround(16.0))) {
     break block
    }
    if (!($9 <= Math_fround(250.0))) {
     break block
    }
   }
   $1 = 0;
   label : while (1) {
    $3 = $0 + $1 | 0;
    $7 = $3;
    $3 = HEAP32[$3 >> 2];
    $4 = Math_fround($2 * +((($3 >>> 8 | 0) & 255 | 0) >>> 0));
    $8 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
    $4 = Math_fround($2 * +(($3 & 255 | 0) >>> 0));
    $8 = $8 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0;
    $4 = Math_fround($2 * +((($3 >>> 16 | 0) & 255 | 0) >>> 0));
    HEAP32[$7 >> 2] = $8 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
    $1 = $1 + 4 | 0;
    if (($1 | 0) != (1327104 | 0)) {
     continue label
    }
    break label;
   };
   $1 = $0 + 2671408 | 0;
   $3 = 0;
   label1 : while (1) {
    (wasm2js_i32$0 = $1, wasm2js_f32$0 = Math_fround(expf(Math_fround(Math_fround(Math_fround($3 | 0) * Math_fround(.00390625)))))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
    $1 = $1 + 4 | 0;
    $3 = $3 - 1 | 0;
    if (($3 | 0) != (-4097 | 0)) {
     continue label1
    }
    break label1;
   };
   $3 = $0 + 2655024 | 0;
   $1 = 0;
   label2 : while (1) {
    (wasm2js_i32$0 = $1 + $3 | 0, wasm2js_f32$0 = Math_fround(Math_fround(logf(Math_fround(Math_fround(Math_fround(Math_fround($1 >>> 0) * Math_fround(.0009765625)) + Math_fround(1.0))))) * Math_fround(9.5))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
    $1 = $1 + 4 | 0;
    if (($1 | 0) != (16384 | 0)) {
     continue label2
    }
    break label2;
   };
   $1 = $0 + 2654208 | 0;
   $3 = 0;
   label3 : while (1) {
    $5 = Math_fround(Math_fround($3 >>> 0) / Math_fround(127.0));
    $4 = Math_fround(Math_fround($5 + Math_fround(-.019999999552965164)) / Math_fround(.5800000429153442));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
    $4 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
    $6 = Math_fround(Math_fround($4 * Math_fround(-25.0)) + Math_fround(87.0));
    $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
    $7 = ~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 16 | 0;
    $6 = Math_fround(Math_fround($4 * Math_fround(86.0)) + Math_fround(46.0));
    $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
    $4 = Math_fround(Math_fround($4 * Math_fround(61.0)) + Math_fround(194.0));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    $0 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
    $7 = $7 | (~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 8 | 0) | 0 | $0 | 0;
    $8 = ($7 >>> 8 | 0) & 255 | 0;
    $4 = Math_fround(Math_fround($5 + Math_fround(-.550000011920929)) / Math_fround(.44999998807907104));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
    $4 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
    $5 = Math_fround(Math_fround(Math_fround(238 - $8 | 0 | 0) * $4) + Math_fround($8 >>> 0));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $8 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0;
    $0 = $0 & 255 | 0;
    $5 = Math_fround(Math_fround(Math_fround(($0 ^ 255 | 0) >>> 0) * $4) + Math_fround($0 >>> 0));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $0 = ($7 >>> 16 | 0) & 255 | 0;
    $4 = Math_fround(Math_fround(Math_fround(167 - $0 | 0 | 0) * $4) + Math_fround($0 >>> 0));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    HEAP32[$1 >> 2] = $8 | ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 | 0 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
    $1 = $1 + 4 | 0;
    $7 = 1;
    $3 = $3 + 1 | 0;
    if (($3 | 0) != (128 | 0)) {
     continue label3
    }
    break label3;
   };
  }
  return $7 | 0;
 }

 function fl_add($0, $1, $2, $3) {
  $0 = $0 | 0;
  $1 = $1 | 0;
  $2 = $2 | 0;
  $3 = $3 | 0;
  var $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = 0, $8 = Math_fround(0), $9 = 0, $10 = Math_fround(0), $11 = 0, $12 = 0, $13 = Math_fround(0), $14 = Math_fround(0), $15 = 0, $16 = 0, $17 = Math_fround(0), $18 = 0, $19 = 0, $20 = 0, $21 = 0;
  $11 = 0;
  block : {
   if (($2 - 73 | 0) >>> 0 < -72 >>> 0) {
    break block
   }
   if ($1 >>> 0 > 11 >>> 0) {
    break block
   }
   $6 = HEAP32[($0 + 2761412 | 0) >> 2];
   if (($6 | 0) > (15 | 0)) {
    break block
   }
   if (((1 << $1 | 0) & 1975 | 0 | 0) != (0 | 0) & (HEAP32[(($1 << 2 | 0) + 65536 | 0) >> 2] | 0) != ($2 | 0) | 0) {
    break block
   }
   $16 = $0 + 2654720 | 0;
   $5 = $16;
   $7 = $2;
   label : while (1) {
    if (!(Math_fround(Math_abs(HEAPF32[$5 >> 2])) <= Math_fround(1024.0))) {
     break block
    }
    $5 = $5 + 4 | 0;
    $7 = $7 - 1 | 0;
    if ($7) {
     continue label
    }
    break label;
   };
   $6 = Math_imul($6, 1852);
   $9 = ($6 + $0 | 0) + 2761420 | 0;
   HEAP32[$9 >> 2] = $1;
   $11 = $2 & 3 | 0;
   $12 = 0;
   block3 : {
    if (($2 - 1 | 0) >>> 0 >= 3 >>> 0) {
     $15 = $2 & 124 | 0;
     $12 = 0;
     $5 = $0;
     label1 : while (1) {
      $7 = $5 + $6 | 0;
      HEAPF32[($7 + 2762984 | 0) >> 2] = HEAPF32[($5 + 2654720 | 0) >> 2];
      HEAPF32[($7 + 2762988 | 0) >> 2] = HEAPF32[($5 + 2654724 | 0) >> 2];
      HEAPF32[($7 + 2762992 | 0) >> 2] = HEAPF32[($5 + 2654728 | 0) >> 2];
      HEAPF32[($7 + 2762996 | 0) >> 2] = HEAPF32[($5 + 2654732 | 0) >> 2];
      $5 = $5 + 16 | 0;
      $12 = $12 + 4 | 0;
      if (($12 | 0) != ($15 | 0)) {
       continue label1
      }
      break label1;
     };
     if (!$11) {
      break block3
     }
    }
    $5 = ($0 + ($12 << 2 | 0) | 0) + 2654720 | 0;
    label2 : while (1) {
     HEAPF32[(($5 + $6 | 0) + 108264 | 0) >> 2] = HEAPF32[$5 >> 2];
     $5 = $5 + 4 | 0;
     $11 = $11 - 1 | 0;
     if ($11) {
      continue label2
     }
     break label2;
    };
   }
   block11 : {
    block15 : {
     block9 : {
      block8 : {
       block7 : {
        block6 : {
         switch ($1 - 2 | 0 | 0) {
         case 0:
          if (HEAP32[($0 + 2761404 | 0) >> 2]) {
           break block11
          }
          return 0 | 0;
         case 9:
          $11 = 0;
          if (($2 | 0) < (15 | 0)) {
           break block
          }
          $5 = $2 - 9 | 0;
          $3 = $5;
          $5 = ($5 >>> 0) / (6 >>> 0) | 0;
          if ($3 - Math_imul($5, 6) | 0) {
           break block
          }
          $4 = HEAPF32[$16 >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654724 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654728 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654732 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654736 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654740 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654744 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654748 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $4 = HEAPF32[($0 + 2654752 | 0) >> 2];
          if ($4 < Math_fround(0.0)) {
           break block
          }
          if ($4 > Math_fround(255.0)) {
           break block
          }
          $7 = 432;
          HEAP32[($9 + 12 | 0) >> 2] = 432;
          $6 = 768;
          HEAP32[($9 + 4 | 0) >> 2] = 768;
          HEAP32[($9 + 24 | 0) >> 2] = $5;
          $5 = $0 + 2654776 | 0;
          $12 = 9;
          label3 : while (1) {
           $4 = HEAPF32[($5 - 12 | 0) >> 2];
           if ($4 <= Math_fround(0.0)) {
            break block
           }
           if ($4 > Math_fround(432.0)) {
            break block
           }
           $8 = HEAPF32[($5 - 8 | 0) >> 2];
           if ($8 <= Math_fround(0.0)) {
            break block
           }
           if ($8 > Math_fround(768.0)) {
            break block
           }
           $14 = HEAPF32[$5 >> 2];
           if ($14 < Math_fround(0.0)) {
            break block
           }
           if ($14 > Math_fround(1.0)) {
            break block
           }
           $13 = HEAPF32[($5 - 4 | 0) >> 2];
           $14 = HEAPF32[($5 - 20 | 0) >> 2];
           $10 = Math_fround($7 | 0);
           $17 = Math_fround($4 * Math_fround(-1.7999999523162842));
           $4 = HEAPF32[($5 - 16 | 0) >> 2];
           $17 = Math_fround($17 + $4);
           $10 = $10 < $17 ? $10 : $17;
           $10 = $10 < Math_fround(0.0) ? Math_fround(0.0) : $10;
           $7 = ~~($10 > Math_fround(432.0) ? Math_fround(432.0) : $10);
           HEAP32[($9 + 12 | 0) >> 2] = $7;
           $10 = Math_fround(HEAP32[($9 + 16 | 0) >> 2] | 0);
           $4 = Math_fround($4 + Math_fround(1.0));
           $4 = $4 < $10 ? $10 : $4;
           $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
           HEAP32[($9 + 16 | 0) >> 2] = ~~($4 > Math_fround(432.0) ? Math_fround(432.0) : $4);
           $4 = Math_fround($6 | 0);
           $8 = Math_fround(Math_fround(Math_fround($8 * Math_fround(1.2000000476837158)) + Math_fround(Math_abs($13))) + Math_fround(45.0));
           $13 = Math_fround($14 - $8);
           $4 = $4 < $13 ? $4 : $13;
           $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
           $6 = ~~($4 > Math_fround(768.0) ? Math_fround(768.0) : $4);
           HEAP32[($9 + 4 | 0) >> 2] = $6;
           $4 = Math_fround(HEAP32[($9 + 8 | 0) >> 2] | 0);
           $8 = Math_fround(Math_fround($14 + $8) + Math_fround(1.0));
           $4 = $4 > $8 ? $4 : $8;
           $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
           HEAP32[($9 + 8 | 0) >> 2] = ~~($4 > Math_fround(768.0) ? Math_fround(768.0) : $4);
           $5 = $5 + 24 | 0;
           $12 = $12 + 6 | 0;
           if (($2 | 0) > ($12 | 0)) {
            continue label3
           }
           break label3;
          };
          HEAP32[($0 + 2761408 | 0) >> 2] = 1;
          break block9;
         case 1:
          $11 = 0;
          if (($2 - 7 | 0) >>> 0 < -2 >>> 0) {
           break block
          }
          $4 = HEAPF32[($0 + 2654736 | 0) >> 2];
          if ($4 < Math_fround(1.0)) {
           break block
          }
          if ($4 > Math_fround(50.0)) {
           break block
          }
          if (($2 | 0) != (6 | 0)) {
           break block11
          }
          $4 = HEAPF32[($0 + 2654740 | 0) >> 2];
          if ($4 < Math_fround(.5)) {
           break block
          }
          if (!($4 > Math_fround(3.0))) {
           break block11
          }
          break block;
         case 2:
          break block6;
         case 3:
          break block7;
         case 4:
          break block8;
         default:
          break block9;
         };
        }
        $11 = 0;
        $4 = HEAPF32[($0 + 2654736 | 0) >> 2];
        if (!($4 >= Math_fround(.05000000074505806))) {
         break block
        }
        if (!($4 <= Math_fround(4.0))) {
         break block
        }
        $4 = HEAPF32[($0 + 2654740 | 0) >> 2];
        if (!($4 >= Math_fround(.05000000074505806))) {
         break block
        }
        if (!($4 <= Math_fround(4.0))) {
         break block
        }
        $4 = HEAPF32[($0 + 2654744 | 0) >> 2];
        if (!($4 >= Math_fround(2.0))) {
         break block
        }
        if (!($4 <= Math_fround(240.0))) {
         break block
        }
        $8 = HEAPF32[($0 + 2654748 | 0) >> 2];
        if (!($8 >= Math_fround(2.0))) {
         break block
        }
        if (!($8 <= Math_fround(240.0))) {
         break block
        }
        if ($3 & 1 | 0) {
         break block
        }
        if (($3 - 2 | 0) >>> 0 > 15998 >>> 0) {
         break block
        }
        $18 = Math_imul(~~$8, ~~$4);
        $5 = HEAP32[($0 + 2761396 | 0) >> 2];
        if (($18 | 0) > (57600 - $5 | 0 | 0)) {
         break block
        }
        HEAP32[($9 + 20 | 0) >> 2] = $5;
        $20 = $0 + 2687799 | 0;
        $12 = $0 + 2687796 | 0;
        $21 = $0 + 2745396 | 0;
        $11 = 0;
        $19 = 0;
        $16 = 0;
        label6 : while (1) {
         $5 = $19 + $21 | 0;
         $15 = HEAPU8[$5 >> 0];
         if (!$15) {
          break block
         }
         if (($15 | 0) > ($18 - $16 | 0 | 0)) {
          break block
         }
         $7 = HEAPU8[($5 + 1 | 0) >> 0];
         $6 = $16;
         $5 = $15 & 3 | 0;
         if ($5) {
          label4 : while (1) {
           HEAP8[((HEAP32[($9 + 20 | 0) >> 2] + $6 | 0) + $12 | 0) >> 0] = $7;
           $6 = $6 + 1 | 0;
           $5 = $5 - 1 | 0;
           if ($5) {
            continue label4
           }
           break label4;
          }
         }
         if ((($15 - 1 | 0) & 255 | 0) >>> 0 >= 3 >>> 0) {
          $5 = $6 + $20 | 0;
          $6 = ($15 + $16 | 0) - $6 | 0;
          label5 : while (1) {
           HEAP8[((HEAP32[($9 + 20 | 0) >> 2] + $5 | 0) - 3 | 0) >> 0] = $7;
           HEAP8[((HEAP32[($9 + 20 | 0) >> 2] + $5 | 0) - 2 | 0) >> 0] = $7;
           HEAP8[((HEAP32[($9 + 20 | 0) >> 2] + $5 | 0) - 1 | 0) >> 0] = $7;
           HEAP8[(HEAP32[($9 + 20 | 0) >> 2] + $5 | 0) >> 0] = $7;
           $5 = $5 + 4 | 0;
           $6 = $6 - 4 | 0;
           if ($6) {
            continue label5
           }
           break label5;
          };
         }
         $16 = $15 + $16 | 0;
         $19 = $19 + 2 | 0;
         if (($3 | 0) > ($19 | 0)) {
          continue label6
         }
         break label6;
        };
        if (($16 | 0) != ($18 | 0)) {
         break block
        }
        HEAP32[($0 + 2761396 | 0) >> 2] = $18 + HEAP32[($0 + 2761396 | 0) >> 2] | 0;
        switch ($1 - 5 | 0 | 0) {
        case 0:
         break block7;
        case 1:
         break block8;
        default:
         break block9;
        };
       }
       $5 = 0;
       $4 = HEAPF32[($0 + 2654736 | 0) >> 2];
       if (!($4 >= Math_fround(1.0))) {
        return 0 | 0
       }
       $11 = 0;
       if ($4 < Math_fround(432.0)) {
        break block15
       }
       break block;
      }
      $11 = 0;
      if (($2 | 0) < (6 | 0)) {
       break block
      }
      if ($2 >>> 0 > 66 >>> 0) {
       break block
      }
      if ($2 & 1 | 0) {
       break block
      }
      $4 = HEAPF32[($0 + 2654732 | 0) >> 2];
      if ($4 < Math_fround(0.0)) {
       break block
      }
      if ($4 >= Math_fround(432.0)) {
       break block
      }
      $5 = $0 + 2654728 | 0;
      $7 = 4;
      label7 : while (1) {
       $4 = HEAPF32[($5 + 12 | 0) >> 2];
       if ($4 < Math_fround(0.0)) {
        break block
       }
       if ($4 >= Math_fround(432.0)) {
        break block
       }
       $6 = $5 + 8 | 0;
       if (HEAPF32[$6 >> 2] <= HEAPF32[$5 >> 2]) {
        break block
       }
       $5 = $6;
       $7 = $7 + 2 | 0;
       if (($2 | 0) > ($7 | 0)) {
        continue label7
       }
       break label7;
      };
      $15 = $9 + 28 | 0;
      $12 = 0;
      $6 = 4;
      label9 : while (1) {
       $5 = $6 - 2 | 0;
       $7 = ($6 << 2 | 0) + $0 | 0;
       $8 = Math_fround($12 >>> 0);
       label8 : while (1) {
        block16 : {
         $6 = $5 + 2 | 0;
         $11 = $7 + 8 | 0;
         $4 = HEAPF32[($7 + 2654720 | 0) >> 2];
         if (($2 | 0) <= ($5 + 4 | 0 | 0)) {
          break block16
         }
         $5 = $6;
         $7 = $11;
         if ($4 < $8) {
          continue label8
         }
        }
        break label8;
       };
       $14 = HEAPF32[($11 + 2654708 | 0) >> 2];
       $13 = HEAPF32[($11 + 2654704 | 0) >> 2];
       $4 = Math_fround(Math_fround($8 - $13) / Math_fround($4 - $13));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       HEAP16[(($12 << 1 | 0) + $15 | 0) >> 1] = ~~Math_fround(Math_fround(Math_fround(HEAPF32[($11 + 2654716 | 0) >> 2] - $14) * ($4 > Math_fround(1.0) ? Math_fround(1.0) : $4)) + $14) >>> 0;
       $12 = $12 + 1 | 0;
       if (($12 | 0) != (768 | 0)) {
        continue label9
       }
       break label9;
      };
     }
     if ($1 >>> 0 > 10 >>> 0) {
      break block11
     }
     if (!((1 << $1 | 0) & 1955 | 0)) {
      break block11
     }
     $5 = ($1 | 0) == (9 | 0);
    }
    $11 = 0;
    $4 = HEAPF32[($0 + 2654728 | 0) >> 2];
    if (!($4 > Math_fround(0.0))) {
     break block
    }
    $8 = HEAPF32[($0 + 2654732 | 0) >> 2];
    if (!($8 > Math_fround(0.0))) {
     break block
    }
    $14 = HEAPF32[($0 + 2654720 | 0) >> 2];
    $13 = $5 ? Math_fround(1.0) : Math_fround(2.0);
    $4 = Math_fround($4 * $13);
    $10 = Math_fround($14 - $4);
    $10 = $10 < Math_fround(0.0) ? Math_fround(0.0) : $10;
    HEAP32[($9 + 4 | 0) >> 2] = ~~($10 > Math_fround(768.0) ? Math_fround(768.0) : $10);
    $10 = HEAPF32[($0 + 2654724 | 0) >> 2];
    $8 = Math_fround($8 * $13);
    $13 = Math_fround($10 - $8);
    $13 = $13 < Math_fround(0.0) ? Math_fround(0.0) : $13;
    HEAP32[($9 + 12 | 0) >> 2] = ~~($13 > Math_fround(432.0) ? Math_fround(432.0) : $13);
    $4 = Math_fround(Math_fround($4 + $14) + Math_fround(1.0));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    HEAP32[($9 + 8 | 0) >> 2] = ~~($4 > Math_fround(768.0) ? Math_fround(768.0) : $4);
    $4 = Math_fround(Math_fround($8 + $10) + Math_fround(1.0));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    HEAP32[($9 + 16 | 0) >> 2] = ~~($4 > Math_fround(432.0) ? Math_fround(432.0) : $4);
   }
   $11 = 1;
   HEAP32[($0 + 2761412 | 0) >> 2] = HEAP32[($0 + 2761412 | 0) >> 2] + 1 | 0;
  }
  return $11 | 0;
 }

 function fl_draw($0, $1) {
  $0 = $0 | 0;
  $1 = +$1;
  var $2 = 0, $3 = 0.0, $4 = 0, $5 = Math_fround(0), $6 = Math_fround(0), $7 = Math_fround(0), $8 = Math_fround(0), $9 = 0, $10 = 0, $11 = Math_fround(0), $12 = Math_fround(0), $13 = Math_fround(0), $14 = 0, wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
  $3 = $1 >= 0.0 ? ($1 <= 1.0e12 ? $1 : 0.0) : 0.0;
  $1 = $3 / 24.0;
  block1 : {
   if (HEAP32[($0 + 2761404 | 0) >> 2]) {
    advance($0, $3);
    break block1;
   }
   if (!HEAP32[($0 + 2761408 | 0) >> 2]) {
    break block1
   }
   $2 = $0 + 2671408 | 0;
   $3 = $1 / 18.0;
   $5 = Math_fround($3 - Math_floor($3));
   $6 = Math_fround(Math_fround($5 + Math_fround(-.5600000023841858)) / Math_fround(.03799999877810478));
   $6 = Math_fround(Math_fround($6 * $6) * Math_fround(256.0));
   $6 = HEAPF32[($2 + (~~($6 > Math_fround(4096.0) ? Math_fround(4096.0) : $6) << 2 | 0) | 0) >> 2];
   $7 = Math_fround(Math_fround($5 + Math_fround(-.1899999976158142)) / Math_fround(.03200000151991844));
   $7 = Math_fround(Math_fround($7 * $7) * Math_fround(256.0));
   $7 = HEAPF32[((~~($7 > Math_fround(4096.0) ? Math_fround(4096.0) : $7) << 2 | 0) + $2 | 0) >> 2];
   $8 = Math_fround(Math_fround($5 + Math_fround(-.8500000238418579)) / Math_fround(.028999999165534973));
   $8 = Math_fround(Math_fround($8 * $8) * Math_fround(256.0));
   $8 = HEAPF32[((~~($8 > Math_fround(4096.0) ? Math_fround(4096.0) : $8) << 2 | 0) + $2 | 0) >> 2];
   $3 = +Math_fround(Math_fround($5 * Math_fround(3.0)) + Math_fround(-.07000000029802322));
   $11 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465)))));
   $3 = +Math_fround(Math_fround($5 * Math_fround(8.0)) + Math_fround(.4000000059604645));
   $12 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465)))));
   $3 = +Math_fround($5 * Math_fround(23.0));
   $13 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465)))));
   $3 = +Math_fround($5 * Math_fround(41.0));
   (wasm2js_i32$0 = $0, wasm2js_f32$0 = Math_fround(Math_fround(Math_fround(Math_fround($8 * Math_fround(.5699999928474426)) + Math_fround($7 + Math_fround($6 * Math_fround(.8999999761581421)))) * Math_fround(.38999998569488525)) + Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465))))) * Math_fround(.032999999821186066)) + Math_fround(Math_fround($13 * Math_fround(.06499999761581421)) + Math_fround(Math_fround($12 * Math_fround(.12999999523162842)) + Math_fround(Math_fround($11 * Math_fround(.15000000596046448)) + Math_fround(.5))))))), HEAPF32[(wasm2js_i32$0 + 3176768 | 0) >> 2] = wasm2js_f32$0;
  }
  $10 = $0 + 1327104 | 0;
  $9 = 0;
  label1 : while (1) {
   $14 = Math_imul($9, 768);
   $2 = 0;
   label : while (1) {
    $4 = ($2 + $14 | 0) << 2 | 0;
    HEAP32[($4 + $10 | 0) >> 2] = HEAP32[($0 + $4 | 0) >> 2];
    $4 = HEAP32[($0 + 2761416 | 0) >> 2];
    $2 = $2 + $4 | 0;
    if (($2 | 0) < (768 | 0)) {
     continue label
    }
    break label;
   };
   $9 = $4 + $9 | 0;
   if (($9 | 0) < (432 | 0)) {
    continue label1
   }
   break label1;
  };
  if ((HEAP32[($0 + 2761412 | 0) >> 2] | 0) > (0 | 0)) {
   $2 = $0 + 2761420 | 0;
   $4 = 0;
   label2 : while (1) {
    block13 : {
     block12 : {
      switch (HEAP32[$2 >> 2] | 0) {
      case 0:
      case 1:
       illuminate($0, $2, $1);
       break block13;
      case 2:
       flame($0, $2);
       break block13;
      case 3:
       sparks($0, $2, $1);
       break block13;
      case 4:
       cutout($0, $2, $1);
       break block13;
      case 5:
       glass($0, $2, $1);
       break block13;
      case 6:
       water($0, $2, $1);
       break block13;
      case 7:
      case 8:
       displace($0, $2, $1);
       break block13;
      case 9:
       glint($0, $2, $1);
       break block13;
      case 10:
       contours($0, $2, $1);
       break block13;
      case 11:
       break block12;
      default:
       break block13;
      };
     }
     woodcut($0, $2, $1);
    }
    $2 = $2 + 1852 | 0;
    $4 = $4 + 1 | 0;
    if (($4 | 0) < (HEAP32[($0 + 2761412 | 0) >> 2] | 0)) {
     continue label2
    }
    break label2;
   };
  }
  return $10 | 0;
 }

 function advance($0, $1) {
  var $2 = 0, $3 = 0, $4 = 0.0, $5 = 0;
  $4 = $1 + $1;
  block1 : {
   block2 : {
    block : {
     if (!HEAP32[($0 + 3176780 | 0) >> 2]) {
      break block
     }
     $1 = HEAPF64[($0 + 3176784 | 0) >> 3];
     if ($1 == $4) {
      break block1
     }
     if ($1 > $4) {
      break block
     }
     if (!($4 - $1 > 48.0)) {
      break block2
     }
    }
    $5 = -301592;
    label : while (1) {
     $3 = ($0 + $5 | 0) + 3176792 | 0;
     $2 = 0;
     HEAP8[$3 >> 0] = $2;
     HEAP8[($3 + 1 | 0) >> 0] = $2 >>> 8 | 0;
     HEAP8[($3 + 2 | 0) >> 0] = $2 >>> 16 | 0;
     HEAP8[($3 + 3 | 0) >> 0] = $2 >>> 24 | 0;
     $2 = 0;
     HEAP8[($3 + 4 | 0) >> 0] = $2;
     HEAP8[($3 + 5 | 0) >> 0] = $2 >>> 8 | 0;
     HEAP8[($3 + 6 | 0) >> 0] = $2 >>> 16 | 0;
     HEAP8[($3 + 7 | 0) >> 0] = $2 >>> 24 | 0;
     $5 = $5 + 8 | 0;
     if ($5) {
      continue label
     }
     break label;
    };
    HEAP32[($0 + 3176780 | 0) >> 2] = 1;
    $1 = $4 + -36.0;
    HEAPF64[($0 + 3176784 | 0) >> 3] = $1;
   }
   $5 = $0 + 2875200 | 0;
   if ($1 < $4) {
    label1 : while (1) {
     $1 = $1 + 1.0;
     HEAPF64[($0 + 3176784 | 0) >> 3] = $1;
     step($0, +(HEAP32[($0 + 2761400 | 0) >> 2] | 0) * .13 + $1 / 48.0);
     $1 = HEAPF64[($0 + 3176784 | 0) >> 3];
     if ($4 > $1) {
      continue label1
     }
     break label1;
    }
   }
   expose($5);
  }
 }

 function illuminate($0, $1, $2) {
  var $3 = Math_fround(0), $4 = 0, $5 = Math_fround(0), $6 = 0, $7 = Math_fround(0), $8 = 0, $9 = 0, $10 = 0.0, $11 = 0, $12 = 0, $13 = Math_fround(0), $14 = 0, $15 = Math_fround(0), $16 = 0.0, $17 = Math_fround(0), $18 = 0, $19 = 0, $20 = 0, $21 = 0, $22 = 0, $23 = 0, $24 = 0, $25 = Math_fround(0), $26 = Math_fround(0);
  $15 = HEAPF32[($1 + 1564 | 0) >> 2];
  $8 = Math_imul(HEAP32[($0 + 2761400 | 0) >> 2] + ~~$15 | 0, 65537);
  $16 = $2 * .52;
  $10 = Math_floor($16);
  $6 = $8 + (~~($10 + Math_floor($10 * 2.3283064365386963e-10) * -4294967296.0) >>> 0) | 0;
  $4 = $6 + 1 | 0;
  $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
  $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
  $6 = Math_imul($6 ^ ($6 >>> 16 | 0) | 0, 2146121005);
  $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
  $5 = Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
  $3 = Math_fround($16 - $10);
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
  $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $5) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))) + $5);
  block2 : {
   if (HEAP32[($0 + 2761404 | 0) >> 2] | HEAP32[($0 + 2761408 | 0) >> 2] | 0) {
    $17 = HEAPF32[($0 + 3176768 | 0) >> 2];
    break block2;
   }
   $2 = $2 * 2.7;
   $10 = Math_floor($2);
   $6 = $8 + (~~($10 + Math_floor($10 * 2.3283064365386963e-10) * -4294967296.0) >>> 0) | 0;
   $4 = $6 + 458760 | 0;
   $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
   $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
   $6 = $6 + 458759 | 0;
   $6 = Math_imul(($6 >>> 16 | 0) ^ $6 | 0, 2146121005);
   $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
   $13 = Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
   $5 = Math_fround($2 - $10);
   $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
   $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
   $17 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $13) * Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5)))) + $13) * Math_fround(.20999999344348907)) + Math_fround(Math_fround($3 * Math_fround(.8600000143051147)) + Math_fround(.25)));
  }
  $4 = HEAP32[($0 + 2761416 | 0) >> 2];
  $12 = (($4 + HEAP32[($1 + 12 | 0) >> 2] | 0) - 1 | 0) & (0 - $4 | 0) | 0;
  $9 = HEAP32[($1 + 16 | 0) >> 2];
  if (($12 | 0) < ($9 | 0)) {
   $5 = Math_fround(Math_fround($3 * Math_fround(162.0)) + Math_fround(66.0));
   $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
   $6 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0;
   $3 = Math_fround(Math_fround($3 * Math_fround(51.0)) + Math_fround(15.0));
   $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
   $20 = (($6 << 8 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0) >>> 16 | 0) & 255 | 0;
   $21 = $6 & 255 | 0;
   $22 = $0 + 1327104 | 0;
   $23 = $0 + 2671408 | 0;
   $8 = HEAP32[($1 + 8 | 0) >> 2];
   label1 : while (1) {
    $6 = (($4 + HEAP32[($1 + 4 | 0) >> 2] | 0) - 1 | 0) & (0 - $4 | 0) | 0;
    if (($6 | 0) < ($8 | 0)) {
     $24 = Math_imul($12, 768);
     $3 = Math_fround(Math_fround(Math_fround($12 | 0) - HEAPF32[($1 + 1568 | 0) >> 2]) / HEAPF32[($1 + 1576 | 0) >> 2]);
     $13 = Math_fround($3 * $3);
     $25 = HEAPF32[($1 + 1572 | 0) >> 2];
     label : while (1) {
      $3 = Math_fround(Math_fround(Math_fround($6 | 0) - $15) / $25);
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $13) * Math_fround(256.0));
      $5 = HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $23 | 0) >> 2];
      if (!($5 < Math_fround(.010999999940395355))) {
       $4 = ($6 + $24 | 0) << 2 | 0;
       $8 = HEAP32[($4 + $0 | 0) >> 2];
       $18 = ($8 >>> 8 | 0) & 255 | 0;
       $9 = $8 & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(Math_fround(($18 + $9 | 0) >>> 0) * Math_fround(.5)) + Math_fround(-10.0)) / Math_fround(115.0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($17 * Math_fround($5 * Math_fround(Math_fround(Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))) * Math_fround(.7799999713897705)) + Math_fround(.2199999988079071))));
       $11 = $4 + $22 | 0;
       $4 = HEAP32[$11 >> 2];
       $7 = Math_fround(Math_fround(HEAPF32[($1 + 1588 | 0) >> 2] * $3) + Math_fround((($4 >>> 16 | 0) & 255 | 0) >>> 0));
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $14 = ~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 16 | 0;
       $7 = Math_fround(Math_fround(HEAPF32[($1 + 1584 | 0) >> 2] * $3) + Math_fround((($4 >>> 8 | 0) & 255 | 0) >>> 0));
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $3 = Math_fround(Math_fround(HEAPF32[($1 + 1580 | 0) >> 2] * $3) + Math_fround(($4 & 255 | 0) >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $19 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
       $4 = $14 | (~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 8 | 0) | 0 | $19 | 0;
       $14 = $11;
       if ((HEAP32[$1 >> 2] | 0) == (1 | 0)) {
        $11 = ($4 >>> 8 | 0) & 255 | 0;
        $7 = Math_fround(($9 + 1 | 0) >>> 0);
        $3 = Math_fround(Math_fround(Math_fround(Math_fround(1.0) - Math_fround(Math_fround($18 >>> 0) / $7)) + Math_fround(-.3199999928474426)) / Math_fround(.2200000286102295));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $26 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
        $3 = Math_fround(Math_fround($9 - 89 | 0 | 0) / Math_fround(119.0));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $5 = Math_fround($5 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
        $3 = Math_fround(Math_fround(Math_fround(Math_fround($9 - (($8 >>> 16 | 0) & 255 | 0) | 0 | 0) / $7) + Math_fround(-.550000011920929)) / Math_fround(.26999998092651367));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $3 = Math_fround(Math_fround($26 * Math_fround($5 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))))) * Math_fround(.9300000071525574));
        $5 = Math_fround(Math_fround(Math_fround($21 - $11 | 0 | 0) * $3) + Math_fround($11 >>> 0));
        $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
        $11 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0;
        $8 = $19 & 255 | 0;
        $5 = Math_fround(Math_fround(Math_fround(($8 ^ 255 | 0) >>> 0) * $3) + Math_fround($8 >>> 0));
        $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
        $4 = ($4 >>> 16 | 0) & 255 | 0;
        $3 = Math_fround(Math_fround(Math_fround($20 - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $4 = $11 | ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0;
       }
       HEAP32[$14 >> 2] = $4 | -16777216 | 0;
       $8 = HEAP32[($1 + 8 | 0) >> 2];
       $4 = HEAP32[($0 + 2761416 | 0) >> 2];
      }
      $6 = $4 + $6 | 0;
      if (($8 | 0) > ($6 | 0)) {
       continue label
      }
      break label;
     };
     $9 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $12 = $4 + $12 | 0;
    if (($9 | 0) > ($12 | 0)) {
     continue label1
    }
    break label1;
   };
  }
 }

 function flame($0, $1) {
  var $2 = Math_fround(0), $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = Math_fround(0), $7 = 0, $8 = 0, $9 = 0, $10 = 0, $11 = Math_fround(0), $12 = 0, $13 = Math_fround(0), $14 = 0, $15 = 0, $16 = 0, $17 = Math_fround(0), $18 = Math_fround(0), $19 = Math_fround(0), $20 = Math_fround(0), $21 = Math_fround(0), $22 = Math_fround(0), $23 = Math_fround(0), $24 = Math_fround(0), $25 = Math_fround(0), $26 = 0, $27 = 0, $28 = 0, $29 = Math_fround(0), $30 = Math_fround(0), $31 = Math_fround(0), $32 = Math_fround(0), $33 = Math_fround(0), $34 = 0, $35 = 0, $36 = Math_fround(0), $37 = 0, $38 = Math_fround(0);
  $13 = HEAPF32[($0 + 2655012 | 0) >> 2];
  $20 = $13 > Math_fround(432.0) ? Math_fround(432.0) : $13;
  $7 = HEAP32[($0 + 2761416 | 0) >> 2];
  $21 = HEAPF32[($0 + 2655020 | 0) >> 2];
  $3 = Math_fround($13 - $21);
  $10 = (($7 + ~~($3 < Math_fround(0.0) ? Math_fround(0.0) : $3) | 0) - 1 | 0) & (0 - $7 | 0) | 0;
  $11 = Math_fround($10 | 0);
  if ($20 > $11) {
   $26 = $0 + 2671408 | 0;
   $27 = $0 + 1327104 | 0;
   $28 = $0 + 3112256 | 0;
   label1 : while (1) {
    $4 = Math_fround(Math_fround(Math_fround($13 - $11) / $21) * Math_fround(83.0));
    block1 : {
     if ($4 >= Math_fround(83.0)) {
      break block1
     }
     $17 = HEAPF32[($0 + 2655016 | 0) >> 2];
     $18 = HEAPF32[($0 + 2655008 | 0) >> 2];
     $3 = Math_fround(Math_fround($17 * Math_fround(.5)) + $18);
     $22 = $3 > Math_fround(768.0) ? Math_fround(768.0) : $3;
     $3 = Math_fround(Math_fround($17 * Math_fround(-.5)) + $18);
     $12 = ((~~($3 < Math_fround(0.0) ? Math_fround(0.0) : $3) + $7 | 0) - 1 | 0) & (0 - $7 | 0) | 0;
     $3 = Math_fround($12 | 0);
     if (!($22 > $3)) {
      break block1
     }
     $6 = Math_fround(Math_fround($4 + Math_fround(-7.0)) / Math_fround(46.0));
     $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
     $6 = $6 > Math_fround(1.0) ? Math_fround(1.0) : $6;
     $6 = Math_fround(Math_fround($6 * $6) * Math_fround(Math_fround(3.0) - Math_fround($6 + $6)));
     $29 = Math_fround($6 * Math_fround(.5799999833106995));
     $30 = Math_fround(Math_fround($6 * Math_fround(-1.4199999570846558)) + Math_fround(3.25));
     $31 = Math_fround(Math_fround($6 * Math_fround(-.9100000262260437)) + Math_fround(1.0));
     $32 = Math_fround(Math_fround($6 * Math_fround(-.8299999833106995)) + Math_fround(1.0));
     $4 = $4 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $4;
     $4 = $4 > Math_fround(82.98999786376953) ? Math_fround(82.98999786376953) : $4;
     $5 = ~~$4;
     $33 = Math_fround($4 - Math_fround($5 | 0));
     $34 = ($5 << 8 | 0) + $28 | 0;
     $35 = Math_imul($10, 3072) + $27 | 0;
     $6 = HEAPF32[($1 + 1568 | 0) >> 2];
     $36 = HEAPF32[($1 + 1564 | 0) >> 2];
     label : while (1) {
      $3 = Math_fround($3 - $18);
      block2 : {
       if ($11 > Math_fround(Math_fround($3 * $6) + $36)) {
        break block2
       }
       $3 = Math_fround(Math_fround(Math_fround($3 / $17) + Math_fround(.5)) * Math_fround(63.0));
       $3 = $3 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $3;
       $3 = $3 > Math_fround(62.9900016784668) ? Math_fround(62.9900016784668) : $3;
       $8 = ~~$3;
       $5 = ($8 << 2 | 0) + $34 | 0;
       $4 = HEAPF32[($5 + 256 | 0) >> 2];
       $3 = Math_fround($3 - Math_fround($8 | 0));
       $2 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 260 | 0) >> 2] - $4) * $3) + $4);
       $4 = HEAPF32[$5 >> 2];
       $3 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 4 | 0) >> 2] - $4) * $3) + $4);
       $3 = Math_fround(Math_fround(Math_fround($2 - $3) * $33) + $3);
       if ($3 < Math_fround(.012000000104308128)) {
        break block2
       }
       $5 = ($12 << 2 | 0) + $35 | 0;
       $9 = $5;
       $5 = HEAP32[$5 >> 2];
       $7 = ($5 >>> 16 | 0) & 255 | 0;
       $23 = Math_fround($7 >>> 0);
       $8 = ($5 >>> 8 | 0) & 255 | 0;
       $24 = Math_fround($8 >>> 0);
       $5 = $5 & 255 | 0;
       $25 = Math_fround($5 >>> 0);
       $37 = $9;
       $4 = Math_fround(Math_fround($30 * $3) * Math_fround(256.0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $4 = Math_fround(Math_fround(1.0) - HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $26 | 0) >> 2]);
       $2 = Math_fround(Math_fround(Math_fround($4 * Math_fround(($7 ^ 255 | 0) >>> 0)) * Math_fround(.15000000596046448)) + $23);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $9 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 16 | 0;
       $2 = Math_fround(Math_fround(Math_fround($4 * Math_fround(($8 ^ 255 | 0) >>> 0)) * Math_fround(.699999988079071)) + $24);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $14 = $9 | (~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 8 | 0) | 0;
       $2 = Math_fround(Math_fround(Math_fround(($5 ^ 255 | 0) >>> 0) * $4) + $25);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $9 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0;
       $14 = $14 | $9 | 0;
       $2 = Math_fround(Math_fround($3 + Math_fround(-.75)) / Math_fround(.75));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
       $38 = Math_fround(Math_fround(Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2))) * Math_fround(117.0)) * $31);
       $2 = Math_fround(Math_fround($3 + Math_fround(-.07999999821186066)) / Math_fround(.7599999904632568));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
       $19 = Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2)));
       $2 = Math_fround($38 + Math_fround(Math_fround($19 * Math_fround(35.0)) + Math_fround(33.0)));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $15 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 16 | 0;
       $2 = Math_fround(Math_fround($3 + Math_fround(-.6499999761581421)) / Math_fround(.7799999713897705));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
       $2 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2))) * Math_fround(57.0)) * $32) + Math_fround(Math_fround($19 * Math_fround(73.0)) + Math_fround(112.0)));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $16 = $15 | (~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 8 | 0) | 0;
       $2 = Math_fround(Math_fround($19 * Math_fround(5.0)) + Math_fround(250.0));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $15 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0;
       $16 = $16 | $15 | 0;
       $2 = Math_fround(Math_fround(Math_fround((($16 >>> 16 | 0) & 255 | 0) - $7 | 0 | 0) * $4) + $23);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $7 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 16 | 0;
       $2 = Math_fround(Math_fround(Math_fround((($16 >>> 8 | 0) & 255 | 0) - $8 | 0 | 0) * $4) + $24);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $4 = Math_fround(Math_fround(Math_fround(($15 & 255 | 0) - $5 | 0 | 0) * $4) + $25);
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
       $7 = $7 | (~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 8 | 0) | 0 | $5 | 0;
       $8 = ($7 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround($3 + Math_fround(-.25)) / Math_fround(.6800000071525574));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($29 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))));
       $4 = Math_fround(Math_fround(Math_fround((($14 >>> 8 | 0) & 255 | 0) - $8 | 0 | 0) * $3) + Math_fround($8 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $8 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $5 = $5 & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround(($9 & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = ($7 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround((($14 >>> 16 | 0) & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       HEAP32[$37 >> 2] = $8 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $7 = HEAP32[($0 + 2761416 | 0) >> 2];
      }
      $12 = $7 + $12 | 0;
      $3 = Math_fround($12 | 0);
      if ($3 < $22) {
       continue label
      }
      break label;
     };
    }
    $10 = $7 + $10 | 0;
    $11 = Math_fround($10 | 0);
    if ($11 < $20) {
     continue label1
    }
    break label1;
   };
  }
 }

 function sparks($0, $1, $2) {
  var $3 = Math_fround(0), $4 = 0, $5 = Math_fround(0), $6 = 0, $7 = 0, $8 = Math_fround(0), $9 = 0, $10 = 0.0, $11 = Math_fround(0), $12 = Math_fround(0), $13 = Math_fround(0), $14 = 0, $15 = 0, $16 = 0, $17 = Math_fround(0), $18 = Math_fround(0), $19 = Math_fround(0), $20 = 0, $21 = 0, $22 = 0, $23 = 0.0, $24 = Math_fround(0), $25 = 0, $26 = 0, $27 = Math_fround(0), $28 = 0;
  if ((~~HEAPF32[($1 + 1580 | 0) >> 2] | 0) > (0 | 0)) {
   $21 = $0 + 2671408 | 0;
   $22 = $0 + 1327104 | 0;
   $17 = HEAPF32[($1 + 1584 | 0) >> 2];
   $15 = 0;
   label2 : while (1) {
    $10 = +($15 >>> 0);
    $6 = ~~($10 + Math_floor($10 * 2.3283064365386963e-10) * -4294967296.0) >>> 0;
    $4 = $6 + 3670073 | 0;
    $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
    $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
    $5 = Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $4 = $6 + 3670072 | 0;
    $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
    $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
    $3 = Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $10 = $2 * (+Math_fround(Math_fround(Math_fround($5 - $3) * Math_fround(0.0)) + $3) * .29 + .21);
    $4 = $6 + 1376278 | 0;
    $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
    $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
    $6 = $6 + 1376277 | 0;
    $6 = Math_imul(($6 >>> 16 | 0) ^ $6 | 0, 2146121005);
    $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
    $3 = Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $23 = $10 + +Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $3) * Math_fround(0.0)) + $3);
    $10 = Math_floor($23);
    $6 = 0;
    $6 = (~~($10 + Math_floor($10 * 2.3283064365386963e-10) * -4294967296.0) >>> 0) + Math_imul((HEAP32[($0 + 2761400 | 0) >> 2] + Math_imul($15, 47) | 0) + ($17 != Math_fround(0.0) ? ~~HEAPF32[($1 + 1564 | 0) >> 2] : $6) | 0, 65537) | 0;
    $4 = $6 + 1 | 0;
    $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
    $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
    $8 = Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $4 = Math_imul($6 ^ ($6 >>> 16 | 0) | 0, 2146121005);
    $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
    $5 = Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $3 = Math_fround($10 - $10);
    $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
    $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
    $18 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
    $8 = Math_fround(Math_fround(Math_fround($8 - $5) * $18) + $5);
    block2 : {
     if ($8 < Math_fround(.3799999952316284)) {
      break block2
     }
     $3 = Math_fround($23 - $10);
     $5 = Math_fround($3 / Math_fround(.07999999821186066));
     $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
     $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
     $11 = Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5)));
     $5 = Math_fround(Math_fround($3 + Math_fround(-.3400000035762787)) / Math_fround(.5700000524520874));
     $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
     $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
     $11 = Math_fround($11 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5)))));
     if ($11 < Math_fround(.019999999552965164)) {
      break block2
     }
     $5 = HEAPF32[($1 + 1572 | 0) >> 2];
     $12 = HEAPF32[($1 + 1564 | 0) >> 2];
     $4 = $6 + 458760 | 0;
     $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
     $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
     $6 = $6 + 458759 | 0;
     $6 = Math_imul(($6 >>> 16 | 0) ^ $6 | 0, 2146121005);
     $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
     $13 = Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
     $13 = Math_fround(Math_fround($3 * Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 * Math_fround(6.0)) + Math_fround($15 >>> 0))))) * Math_fround(9.0)) + Math_fround(Math_fround($8 + Math_fround(-.5)) * Math_fround(12.0)))) + Math_fround($12 + Math_fround($5 * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $13) * $18) + $13) + Math_fround(-.5)))));
     $19 = Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - Math_fround(Math_fround($3 * HEAPF32[($1 + 1576 | 0) >> 2]) * Math_fround(Math_fround($8 * Math_fround(.550000011920929)) + Math_fround(.44999998807907104))));
     $17 = HEAPF32[($1 + 1584 | 0) >> 2];
     if ($17 != Math_fround(0.0)) {
      $12 = Math_fround(Math_fround(Math_fround($3 * Math_fround(-.3499999940395355)) + Math_fround(1.0)) * Math_fround(Math_fround(Math_fround($8 * Math_fround(.44999998807907104)) + Math_fround(.550000011920929)) * $17));
      $3 = Math_fround(Math_fround(Math_fround($12 * Math_fround(3.0)) + $19) + Math_fround(1.0));
      $24 = $3 > Math_fround(432.0) ? Math_fround(432.0) : $3;
      $4 = HEAP32[($0 + 2761416 | 0) >> 2];
      $3 = Math_fround(Math_fround($12 * Math_fround(-3.0)) + $19);
      $16 = (($4 + ~~($3 < Math_fround(0.0) ? Math_fround(0.0) : $3) | 0) - 1 | 0) & (0 - $4 | 0) | 0;
      $5 = Math_fround($16 | 0);
      if (!($24 > $5)) {
       break block2
      }
      $3 = Math_fround(Math_fround($11 * Math_fround(110.0)) + Math_fround(118.0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $6 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
      $3 = Math_fround(Math_fround($11 * Math_fround(68.0)) + Math_fround(50.0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $20 = (($6 << 8 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0) >>> 16 | 0) & 255 | 0;
      $25 = $6 & 255 | 0;
      $3 = Math_fround($12 + $12);
      $8 = Math_fround(Math_fround($3 + $13) + Math_fround(1.0));
      $8 = $8 > Math_fround(768.0) ? Math_fround(768.0) : $8;
      $3 = Math_fround($13 - $3);
      $26 = ~~($3 < Math_fround(0.0) ? Math_fround(0.0) : $3) - 1 | 0;
      $27 = Math_fround($12 * Math_fround(1.399999976158142));
      label1 : while (1) {
       $6 = ($4 + $26 | 0) & (0 - $4 | 0) | 0;
       $3 = Math_fround($6 | 0);
       if ($8 > $3) {
        $9 = Math_imul($16, 3072) + $22 | 0;
        $5 = Math_fround(Math_fround($5 - $19) / $27);
        $18 = Math_fround($5 * $5);
        label : while (1) {
         $4 = ($6 << 2 | 0) + $9 | 0;
         $14 = $4;
         $4 = HEAP32[$4 >> 2];
         $7 = ($4 >>> 8 | 0) & 255 | 0;
         $3 = Math_fround(Math_fround($3 - $13) / $12);
         $3 = Math_fround($18 + Math_fround($3 * $3));
         $5 = Math_fround(Math_fround($3 * Math_fround(1.899999976158142)) * Math_fround(256.0));
         $3 = Math_fround(Math_fround($3 * Math_fround(.550000011920929)) * Math_fround(256.0));
         $3 = Math_fround($11 * Math_fround(Math_fround(HEAPF32[((~~($5 > Math_fround(4096.0) ? Math_fround(4096.0) : $5) << 2 | 0) + $21 | 0) >> 2] * Math_fround(.7799999713897705)) + Math_fround(HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $21 | 0) >> 2] * Math_fround(.2199999988079071))));
         $5 = Math_fround(Math_fround(Math_fround($25 - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
         $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
         $28 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0;
         $7 = $4 & 255 | 0;
         $5 = Math_fround(Math_fround(Math_fround(($7 ^ 255 | 0) >>> 0) * $3) + Math_fround($7 >>> 0));
         $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
         $4 = ($4 >>> 16 | 0) & 255 | 0;
         $3 = Math_fround(Math_fround(Math_fround($20 - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
         $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
         HEAP32[$14 >> 2] = $28 | ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
         $4 = HEAP32[($0 + 2761416 | 0) >> 2];
         $6 = $6 + $4 | 0;
         $3 = Math_fround($6 | 0);
         if ($3 < $8) {
          continue label
         }
         break label;
        };
       }
       $16 = $4 + $16 | 0;
       $5 = Math_fround($16 | 0);
       if ($5 < $24) {
        continue label1
       }
       break label1;
      };
      break block2;
     }
     $6 = ~~$13;
     if (($6 - 767 | 0) >>> 0 < -766 >>> 0) {
      break block2
     }
     $4 = ~~$19;
     if (($4 - 430 | 0) >>> 0 < -429 >>> 0) {
      break block2
     }
     $7 = 0 - HEAP32[($0 + 2761416 | 0) >> 2] | 0;
     $6 = (Math_imul($4 & $7 | 0, 3072) + $22 | 0) + (($6 & $7 | 0) << 2 | 0) | 0;
     $3 = Math_fround(Math_fround($8 * Math_fround(85.0)) + Math_fround(132.0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $7 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
     $20 = $7 & 255 | 0;
     $4 = HEAP32[$6 >> 2];
     $9 = ($4 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($20 - $9 | 0 | 0) * $11) + Math_fround($9 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $14 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0;
     $9 = $4 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(($9 ^ 255 | 0) >>> 0) * $11) + Math_fround($9 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $14 = $14 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0;
     $7 = ($7 >>> 8 | 0) & 189 | 0 | 66 | 0;
     $4 = ($4 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($7 - $4 | 0 | 0) * $11) + Math_fround($4 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[$6 >> 2] = $14 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
     if ((HEAP32[($0 + 2761416 | 0) >> 2] | 0) != (1 | 0)) {
      break block2
     }
     $4 = HEAP32[($6 + 3072 | 0) >> 2];
     $9 = ($4 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround($11 * Math_fround(.5600000023841858));
     $5 = Math_fround(Math_fround(Math_fround($20 - $9 | 0 | 0) * $3) + Math_fround($9 >>> 0));
     $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
     $14 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0;
     $9 = $4 & 255 | 0;
     $5 = Math_fround(Math_fround(Math_fround(($9 ^ 255 | 0) >>> 0) * $3) + Math_fround($9 >>> 0));
     $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
     $4 = ($4 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($7 - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[($6 + 3072 | 0) >> 2] = $14 | ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
    }
    $15 = $15 + 1 | 0;
    if (($15 | 0) < (~~HEAPF32[($1 + 1580 | 0) >> 2] | 0)) {
     continue label2
    }
    break label2;
   };
  }
 }

 function cutout($0, $1, $2) {
  var $3 = Math_fround(0), $4 = 0, $5 = 0, $6 = Math_fround(0), $7 = 0.0, $8 = Math_fround(0), $9 = Math_fround(0), $10 = 0, $11 = Math_fround(0), $12 = Math_fround(0), $13 = Math_fround(0), $14 = Math_fround(0), $15 = 0, $16 = 0, $17 = 0;
  $3 = HEAPF32[($1 + 1564 | 0) >> 2];
  $7 = $2 * .113;
  $6 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($7 - Math_floor($7)) * Math_fround(6.2831854820251465)))));
  $8 = HEAPF32[($1 + 1568 | 0) >> 2];
  $7 = $2 * .164 + .11;
  $11 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($7 - Math_floor($7)) * Math_fround(6.2831854820251465)))));
  $7 = $2 * .167 + .064;
  $2 = $2 * .059;
  $9 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($7 - Math_floor($7)) * Math_fround(6.2831854820251465))))) * Math_fround(.026000000536441803)) + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.03999999910593033)));
  $13 = Math_fround(cosf(Math_fround($9)));
  $9 = Math_fround(sinf(Math_fround($9)));
  $12 = Math_fround($3 + Math_fround($6 * Math_fround(2.5)));
  $6 = Math_fround(Math_fround(HEAPF32[($0 + 3176772 | 0) >> 2] * Math_fround(100.0)) + HEAPF32[($1 + 1572 | 0) >> 2]);
  $3 = HEAPF32[($1 + 1584 | 0) >> 2];
  $14 = Math_fround(Math_fround(Math_fround($12 - $6) * $3) + $6);
  $6 = Math_fround($8 + Math_fround($11 * Math_fround(1.399999976158142)));
  $8 = Math_fround(HEAPF32[($1 + 1576 | 0) >> 2] + Math_fround(HEAPF32[($0 + 3176768 | 0) >> 2] * Math_fround(-9.0)));
  stamp($0, $1, $14, Math_fround(Math_fround(Math_fround($6 - $8) * $3) + $8), Math_fround($3 * HEAPF32[($1 + 1580 | 0) >> 2]), $13, $9, 1);
  $3 = Math_fround($6 + Math_fround(-12.0));
  $8 = $3 > Math_fround(432.0) ? Math_fround(432.0) : $3;
  $4 = HEAP32[($0 + 2761416 | 0) >> 2];
  $10 = ($4 + 50 | 0) & (0 - $4 | 0) | 0;
  $3 = Math_fround($10 | 0);
  if ($8 > $3) {
   $15 = $0 + 1327104 | 0;
   $11 = Math_fround($12 + Math_fround(-9.0));
   label : while (1) {
    $5 = ~~Math_fround(Math_fround(Math_fround($3 - $6) * Math_fround(.023000000044703484)) + $11);
    if ($5 >>> 0 <= 767 >>> 0) {
     $4 = (Math_imul($10, 3072) + $15 | 0) + (($5 & (0 - $4 | 0) | 0) << 2 | 0) | 0;
     $16 = $4;
     $4 = HEAP32[$4 >> 2];
     $5 = ($4 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(38 - $5 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($5 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $17 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0;
     $5 = $4 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(65 - $5 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($5 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $5 = $17 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0;
     $4 = ($4 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(44 - $4 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($4 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[$16 >> 2] = $5 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
     $4 = HEAP32[($0 + 2761416 | 0) >> 2];
    }
    $10 = $4 + $10 | 0;
    $3 = Math_fround($10 | 0);
    if ($3 < $8) {
     continue label
    }
    break label;
   };
  }
  stamp($0, $1, $12, $6, HEAPF32[($1 + 1580 | 0) >> 2], $13, $9, 0);
 }

 function glass($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = Math_fround(0), $6 = 0, $7 = 0, $8 = 0, $9 = 0, $10 = Math_fround(0), $11 = 0, $12 = 0, $13 = Math_fround(0), $14 = 0, $15 = 0, $16 = 0, $17 = 0.0, $18 = Math_fround(0), $19 = 0, $20 = 0.0, $21 = Math_fround(0), $22 = Math_fround(0), $23 = Math_fround(0), $24 = 0, $25 = Math_fround(0), $26 = Math_fround(0), $27 = Math_fround(0), $28 = 0.0;
  $19 = ~~HEAPF32[($1 + 1580 | 0) >> 2];
  $12 = ($19 + 7 | 0 | 0) / (8 | 0) | 0;
  $9 = Math_imul($12, 97);
  $6 = $9 + 97 | 0;
  block : {
   if (($6 | 0) <= (0 | 0)) {
    break block
   }
   $7 = $6 & 7 | 0;
   $8 = 0;
   if (($9 + 96 | 0) >>> 0 >= 7 >>> 0) {
    $9 = $6 & 2147483640 | 0;
    $8 = 0;
    $6 = $0;
    label : while (1) {
     $11 = $6 + 2791076 | 0;
     HEAP32[$11 >> 2] = 0;
     HEAP32[($11 + 4 | 0) >> 2] = 0;
     $11 = $6 + 2791068 | 0;
     HEAP32[$11 >> 2] = 0;
     HEAP32[($11 + 4 | 0) >> 2] = 0;
     $11 = $6 + 2791060 | 0;
     HEAP32[$11 >> 2] = 0;
     HEAP32[($11 + 4 | 0) >> 2] = 0;
     $11 = $6 + 2791052 | 0;
     HEAP32[$11 >> 2] = 0;
     HEAP32[($11 + 4 | 0) >> 2] = 0;
     $6 = $6 + 32 | 0;
     $8 = $8 + 8 | 0;
     if (($8 | 0) != ($9 | 0)) {
      continue label
     }
     break label;
    };
    if (!$7) {
     break block
    }
   }
   $6 = ($0 + ($8 << 2 | 0) | 0) + 2791052 | 0;
   label1 : while (1) {
    HEAP32[$6 >> 2] = 0;
    $6 = $6 + 4 | 0;
    $7 = $7 - 1 | 0;
    if ($7) {
     continue label1
    }
    break label1;
   };
  }
  $17 = $2 * .67;
  $20 = $17;
  $17 = Math_floor($17);
  $3 = Math_fround($20 - $17);
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
  $23 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
  $24 = (~~($17 + Math_floor($17 * 2.3283064365386963e-10) * -4294967296.0) >>> 0) + 589833 | 0;
  $15 = 0;
  $14 = ($12 | 0) > (0 | 0) ? $12 : 0;
  $11 = $0 + 2791052 | 0;
  $8 = $0 + 2671408 | 0;
  $25 = Math_fround($19 - 22 | 0 | 0);
  $17 = 0.0;
  $28 = $2 * .10663;
  $16 = ($19 | 0) < (-14 | 0);
  label4 : while (1) {
   $4 = HEAPF32[($1 + 1564 | 0) >> 2];
   $13 = HEAPF32[($1 + 1572 | 0) >> 2];
   $20 = $2 * (+(($15 & 1 | 0) >>> 0) * .036 + .13) + $17 * .237;
   $3 = Math_fround($20 - Math_floor($20));
   $21 = Math_fround($15 >>> 0);
   $20 = $28 + +Math_fround(Math_fround($3 * Math_fround(5.0)) + $21) / 6.2831853;
   $26 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($20 - Math_floor($20)) * Math_fround(6.2831854820251465)))));
   if (!$16) {
    $5 = Math_fround(Math_fround($3 + Math_fround(-.6700000166893005)) / Math_fround(.32999998331069946));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
    $18 = Math_fround(Math_fround(1.0) - Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5))));
    $5 = Math_fround($3 / Math_fround(.12999999523162842));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
    $10 = Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5)));
    $6 = Math_imul($15, 65537) + $24 | 0;
    $7 = $6 + 1 | 0;
    $7 = Math_imul(($7 >>> 16 | 0) ^ $7 | 0, 2146121005);
    $7 = Math_imul(($7 >>> 15 | 0) ^ $7 | 0, -2073254261);
    $6 = Math_imul($6 ^ ($6 >>> 16 | 0) | 0, 2146121005);
    $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
    $5 = Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $10 = Math_fround($18 * Math_fround($10 * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($7 >>> 16 | 0) ^ ($7 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $5) * $23) + $5) + Math_fround(.6000000238418579))));
    $4 = Math_fround(Math_fround(Math_fround($3 * Math_fround(28.0)) * $26) + Math_fround(Math_fround(Math_fround(Math_fround($21 + Math_fround(-2.5)) * $13) * Math_fround(.23999999463558197)) + $4));
    $13 = Math_fround($25 - Math_fround($3 * Math_fround((Math_imul($15 >>> 0 < 3 >>> 0 ? $15 : $15 - 3 | 0, 29) + 160 | 0) >>> 0)));
    $9 = 0;
    $12 = $11;
    label3 : while (1) {
     $3 = Math_fround(Math_fround(Math_fround(($9 << 3 | 0) >>> 0) - $13) / Math_fround(72.0));
     $5 = Math_fround($3 * $3);
     $6 = $12;
     $7 = 0;
     label2 : while (1) {
      $3 = Math_fround(Math_fround(Math_fround($7 >>> 0) - $4) / Math_fround(43.0));
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $5) * Math_fround(256.0));
      HEAPF32[$6 >> 2] = Math_fround(Math_fround($10 * HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $8 | 0) >> 2]) + HEAPF32[$6 >> 2]);
      $6 = $6 + 4 | 0;
      $7 = $7 + 8 | 0;
      if (($7 | 0) != (776 | 0)) {
       continue label2
      }
      break label2;
     };
     $12 = $12 + 388 | 0;
     $6 = ($9 | 0) == ($14 | 0);
     $9 = $9 + 1 | 0;
     if (!$6) {
      continue label3
     }
     break label3;
    };
   }
   $17 = $17 + 1.0;
   $15 = $15 + 1 | 0;
   if (($15 | 0) != (6 | 0)) {
    continue label4
   }
   break label4;
  };
  $8 = HEAP32[($0 + 2761416 | 0) >> 2];
  $6 = 0 - $8 | 0;
  $22 = Math_fround($19 | 0);
  $7 = HEAP32[($1 + 16 | 0) >> 2];
  $3 = Math_fround($7 | 0);
  $13 = $3 > $22 ? $22 : $3;
  $16 = $6 & (($8 + HEAP32[($1 + 12 | 0) >> 2] | 0) - 1 | 0) | 0;
  $3 = Math_fround($16 | 0);
  if ($13 > $3) {
   $24 = $0 + 1327104 | 0;
   $9 = HEAP32[($1 + 8 | 0) >> 2];
   label6 : while (1) {
    $6 = (($8 + HEAP32[($1 + 4 | 0) >> 2] | 0) - 1 | 0) & (0 - $8 | 0) | 0;
    if (($6 | 0) < ($9 | 0)) {
     $14 = Math_imul($16, 3072) + $24 | 0;
     $15 = Math_imul($16 >> 3 | 0, 388) + $11 | 0;
     $25 = Math_fround(Math_fround(($16 & 7 | 0) >>> 0) * Math_fround(.125));
     $3 = Math_fround(Math_fround($3 - HEAPF32[($1 + 1568 | 0) >> 2]) / HEAPF32[($1 + 1576 | 0) >> 2]);
     $21 = Math_fround($3 * $3);
     $26 = HEAPF32[($1 + 1572 | 0) >> 2];
     $23 = HEAPF32[($1 + 1564 | 0) >> 2];
     label5 : while (1) {
      $12 = ($6 << 2 | 0) + $14 | 0;
      $7 = HEAP32[$12 >> 2];
      $3 = Math_fround(($7 & 255 | 0) >>> 0);
      $5 = Math_fround((($7 >>> 8 | 0) & 255 | 0) >>> 0);
      $10 = Math_fround((($7 >>> 16 | 0) & 255 | 0) >>> 0);
      $4 = $5 > $10 ? $5 : $10;
      $13 = $3 > $4 ? $3 : $4;
      $4 = Math_fround(Math_fround($13 + Math_fround(-17.0)) / Math_fround(46.0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
      $18 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
      $4 = Math_fround(Math_fround(Math_fround($6 | 0) - $23) / $26);
      $4 = Math_fround(Math_fround(Math_fround(Math_fround($4 * $4) + $21) + Math_fround(-.949999988079071)) / Math_fround(.06999999284744263));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
      $18 = Math_fround($18 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)))));
      $4 = $5 < $10 ? $5 : $10;
      $4 = Math_fround(Math_fround(Math_fround(Math_fround($13 - ($3 < $4 ? $3 : $4)) / Math_fround($13 + Math_fround(1.0))) + Math_fround(-.12999999523162842)) / Math_fround(.3700000047683716));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
      $4 = Math_fround($18 * Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4))));
      if (!($4 <= Math_fround(0.0))) {
       $13 = Math_fround($4 * Math_fround(.9599999785423279));
       $7 = (($6 >> 3 | 0) << 2 | 0) + $15 | 0;
       $4 = HEAPF32[($7 + 388 | 0) >> 2];
       $18 = $13;
       $13 = Math_fround(Math_fround(($6 & 7 | 0) >>> 0) * Math_fround(.125));
       $27 = Math_fround(Math_fround(Math_fround(HEAPF32[($7 + 392 | 0) >> 2] - $4) * $13) + $4);
       $4 = HEAPF32[$7 >> 2];
       $4 = Math_fround(Math_fround(Math_fround(HEAPF32[($7 + 4 | 0) >> 2] - $4) * $13) + $4);
       $4 = Math_fround(Math_fround($18 * Math_fround(Math_fround(Math_fround($27 - $4) * $25) + $4)) + Math_fround(1.0));
       $5 = Math_fround($4 * $5);
       $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
       $3 = Math_fround($4 * $3);
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $7 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0;
       $3 = Math_fround($4 * $10);
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       HEAP32[$12 >> 2] = $7 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $9 = HEAP32[($1 + 8 | 0) >> 2];
       $8 = HEAP32[($0 + 2761416 | 0) >> 2];
      }
      $6 = $6 + $8 | 0;
      if (($9 | 0) > ($6 | 0)) {
       continue label5
      }
      break label5;
     };
     $7 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $3 = Math_fround($7 | 0);
    $13 = $3 > $22 ? $22 : $3;
    $16 = $8 + $16 | 0;
    $3 = Math_fround($16 | 0);
    if ($13 > $3) {
     continue label6
    }
    break label6;
   };
   $6 = 0 - $8 | 0;
  }
  $11 = $6 & (($8 + $19 | 0) - 1 | 0) | 0;
  if (($11 | 0) <= (431 | 0)) {
   $24 = $0 + 1327104 | 0;
   $18 = Math_fround($19 - 12 | 0 | 0);
   $27 = Math_fround(432 - $19 | 0 | 0);
   label8 : while (1) {
    $3 = Math_fround(Math_fround($11 - $19 | 0 | 0) / $27);
    $10 = Math_fround($3 * Math_fround(-.2199999988079071));
    $5 = Math_fround($3 / Math_fround(.07999999821186066));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
    $21 = Math_fround(Math_fround($10 + Math_fround(.47999998927116394)) * Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5))));
    $13 = Math_fround($18 + Math_fround($3 * Math_fround(-158.0)));
    $5 = Math_fround(Math_fround($3 * Math_fround(9.0)) + Math_fround(2.0));
    $26 = Math_fround($13 - $5);
    $23 = Math_fround($13 + $5);
    $16 = Math_imul($11, 3072) + $24 | 0;
    $25 = Math_fround(Math_fround($11 | 0) * Math_fround(.1599999964237213));
    $22 = Math_fround($10 + Math_fround(1.0));
    $6 = 0;
    label7 : while (1) {
     $3 = HEAPF32[($1 + 1564 | 0) >> 2];
     $10 = Math_fround($6 | 0);
     $4 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($10 * Math_fround(.04699999839067459)) + $25))));
     $3 = Math_fround(Math_fround($4 + $4) + Math_fround($3 + Math_fround(Math_fround($10 - $3) * $22)));
     $7 = sampleReflection($0, $3, $13);
     $8 = sampleReflection($0, Math_fround($5 + $3), $23);
     $9 = sampleReflection($0, Math_fround($3 - $5), $26);
     $14 = ($8 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($9 >>> 16 | 0) & 255 | 0) - $14 | 0 | 0) * Math_fround(.5)) + Math_fround($14 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $12 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0;
     $14 = ($8 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($9 >>> 8 | 0) & 255 | 0) - $14 | 0 | 0) * Math_fround(.5)) + Math_fround($14 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $12 = $12 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0) | 0;
     $8 = $8 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(($9 & 255 | 0) - $8 | 0 | 0) * Math_fround(.5)) + Math_fround($8 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $8 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
     $9 = $12 | $8 | 0;
     $14 = ($7 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($9 >>> 16 | 0) & 255 | 0) - $14 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($14 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $12 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0;
     $14 = ($9 >>> 8 | 0) & 255 | 0;
     $9 = ($7 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($14 - $9 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($9 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $12 = $12 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0) | 0;
     $7 = $7 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(($8 & 255 | 0) - $7 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($7 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $14 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
     $15 = $12 | $14 | 0;
     $12 = ($6 << 2 | 0) + $16 | 0;
     $7 = HEAP32[$12 >> 2];
     $8 = ($7 >>> 8 | 0) & 255 | 0;
     $9 = $7 & 255 | 0;
     $3 = Math_fround(Math_fround(($8 + $9 | 0) - 2 | 0 | 0) / Math_fround(18.0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
     $3 = Math_fround($21 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
     $10 = Math_fround(Math_fround(Math_fround((($15 >>> 8 | 0) & 255 | 0) - $8 | 0 | 0) * $3) + Math_fround($8 >>> 0));
     $10 = $10 < Math_fround(0.0) ? Math_fround(0.0) : $10;
     $8 = ~~($10 > Math_fround(255.0) ? Math_fround(255.0) : $10) >>> 0 << 8 | 0;
     $10 = Math_fround(Math_fround(Math_fround(($14 & 255 | 0) - $9 | 0 | 0) * $3) + Math_fround($9 >>> 0));
     $10 = $10 < Math_fround(0.0) ? Math_fround(0.0) : $10;
     $7 = ($7 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($15 >>> 16 | 0) & 255 | 0) - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[$12 >> 2] = ~~($10 > Math_fround(255.0) ? Math_fround(255.0) : $10) >>> 0 | $8 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
     $7 = HEAP32[($0 + 2761416 | 0) >> 2];
     $6 = $6 + $7 | 0;
     if (($6 | 0) < (768 | 0)) {
      continue label7
     }
     break label7;
    };
    $11 = $7 + $11 | 0;
    if (($11 | 0) < (432 | 0)) {
     continue label8
    }
    break label8;
   };
  }
 }

 function water($0, $1, $2) {
  var $3 = Math_fround(0), $4 = 0, $5 = Math_fround(0), $6 = Math_fround(0), $7 = Math_fround(0), $8 = 0, $9 = 0, $10 = 0, $11 = 0.0, $12 = 0, $13 = 0, $14 = 0, $15 = Math_fround(0), $16 = 0, $17 = 0, $18 = Math_fround(0), $19 = 0, $20 = 0, $21 = Math_fround(0), $22 = 0, $23 = 0, $24 = 0, $25 = 0.0, $26 = 0.0, $27 = 0.0, $28 = 0.0, $29 = 0.0, $30 = 0.0, $31 = Math_fround(0), $32 = 0.0, $33 = Math_fround(0), $34 = 0.0, $35 = Math_fround(0), $36 = Math_fround(0), $37 = Math_fround(0), $38 = Math_fround(0), $39 = Math_fround(0), $40 = Math_fround(0), $41 = 0, $42 = Math_fround(0), $43 = Math_fround(0), $44 = 0;
  block1 : {
   block : {
    if (HEAP32[($0 + 2761404 | 0) >> 2]) {
     break block
    }
    if (HEAP32[($0 + 2761408 | 0) >> 2]) {
     break block
    }
    $3 = Math_fround(.800000011920929);
    break block1;
   }
   $3 = HEAPF32[($0 + 3176768 | 0) >> 2];
  }
  $9 = HEAP32[($0 + 2761416 | 0) >> 2];
  $16 = $9 << 1 | 0;
  $17 = 432;
  $4 = 0;
  $19 = $1 + 28 | 0;
  $12 = $19;
  label : while (1) {
   $8 = HEAPU16[$12 >> 1];
   $17 = $8 >>> 0 > $17 >>> 0 ? $17 : $8;
   $12 = $12 + $16 | 0;
   $4 = $4 + $9 | 0;
   if (($4 | 0) < (768 | 0)) {
    continue label
   }
   break label;
  };
  $12 = $17 - 1 | 0;
  $14 = ($12 + $9 | 0) & (0 - $9 | 0) | 0;
  if (($14 | 0) <= (431 | 0)) {
   $7 = Math_fround(Math_fround(($3 > Math_fround(1.2999999523162842) ? Math_fround(1.2999999523162842) : $3) * Math_fround(61.0)) + Math_fround(132.0));
   $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
   $4 = ~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0;
   $22 = $4 & 255 | 0;
   $23 = ($4 >>> 8 | 0) & 198 | 0 | 57 | 0;
   $20 = $0 + 1327104 | 0;
   $24 = $0 + 2671408 | 0;
   $25 = $2 * -.44723;
   $26 = $2 * .31831;
   $27 = $2 * -.17348;
   $28 = $2 * -.23714;
   $29 = $2 * .27056;
   $30 = $2 * -.17507;
   $31 = Math_fround((432 - $17 | 0) >>> 0);
   $21 = Math_fround($12 >>> 0);
   $2 = -$2;
   $32 = $2 * .33104;
   $33 = Math_fround($3 * Math_fround(8.0));
   $34 = $2 * .17507;
   label2 : while (1) {
    $3 = Math_fround(Math_fround($14 - $17 | 0 | 0) / $31);
    $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
    $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
    $2 = +($14 | 0);
    $11 = $2 * .03358 + $30;
    $5 = Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($11 - Math_floor($11)) * Math_fround(6.2831854820251465))))) * Math_fround(2.5999999046325684));
    $11 = $2 * .07639 + $29;
    $35 = Math_fround(Math_fround($3 + Math_fround(.36000001430511475)) * Math_fround($5 + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($11 - Math_floor($11)) * Math_fround(6.2831854820251465))))) * Math_fround(1.2000000476837158))));
    $11 = $2 * .04934 + $28;
    $7 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($11 - Math_floor($11)) * Math_fround(6.2831854820251465)))));
    $15 = HEAPF32[($1 + 1564 | 0) >> 2];
    $11 = $2 * .05252 + $27;
    $5 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($11 - Math_floor($11)) * Math_fround(6.2831854820251465)))));
    $11 = $2 * .13846 + $26;
    $36 = Math_fround(Math_fround(Math_fround($3 * Math_fround(6.0)) * Math_fround(sinf(Math_fround(Math_fround(Math_fround($11 - Math_floor($11)) * Math_fround(6.2831854820251465)))))) + Math_fround(Math_fround($5 * Math_fround(Math_fround($3 * Math_fround(16.0)) + Math_fround(5.0))) + Math_fround($15 + Math_fround($3 * Math_fround(10.0)))));
    $18 = Math_fround($14 | 0);
    $11 = $32 + +Math_fround(Math_fround(Math_fround($3 * Math_fround(-.18000000715255737)) + Math_fround(1.149999976158142)) * $18) / 6.2831853;
    $2 = $2 * .28011 + $25;
    $37 = Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($11 - Math_floor($11)) * Math_fround(6.2831854820251465))))) + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.47999998927116394)));
    $38 = Math_fround(Math_fround($3 * Math_fround(-.46000000834465027)) + Math_fround(1.0));
    $39 = Math_fround($33 + Math_fround(Math_fround($3 * Math_fround(47.0)) + Math_fround(12.0)));
    $40 = Math_fround($7 * Math_fround(.7099999785423279));
    $41 = Math_imul($14, 3072) + $20 | 0;
    $42 = Math_fround($18 * Math_fround(.1599999964237213));
    $12 = 0;
    $43 = Math_fround($3 * Math_fround(-54.0));
    label1 : while (1) {
     $4 = $14 - HEAPU16[(($12 << 1 | 0) + $19 | 0) >> 1] | 0;
     if (($4 | 0) > (0 | 0)) {
      $3 = Math_fround(Math_fround($4 >>> 0) / Math_fround(6.0));
      $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
      $7 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
      $3 = Math_fround(Math_fround($40 * $7) + $18);
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $5 = $3 > Math_fround(430.9989929199219) ? Math_fround(430.9989929199219) : $3;
      $16 = ~~$5;
      $15 = Math_fround($12 | 0);
      $3 = Math_fround(Math_fround($35 * $7) + $15);
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $3 = $3 > Math_fround(766.9990234375) ? Math_fround(766.9990234375) : $3;
      $13 = ~~$3;
      $4 = (Math_imul($16, 3072) + $0 | 0) + ($13 << 2 | 0) | 0;
      $8 = HEAP32[($4 + 3076 | 0) >> 2];
      $9 = HEAP32[($4 + 3072 | 0) >> 2];
      $10 = ($9 >>> 8 | 0) & 255 | 0;
      $3 = Math_fround($3 - Math_fround($13 | 0));
      $6 = Math_fround(Math_fround(Math_fround((($8 >>> 8 | 0) & 255 | 0) - $10 | 0 | 0) * $3) + Math_fround($10 >>> 0));
      $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
      $10 = ~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 8 | 0;
      $13 = ($9 >>> 16 | 0) & 255 | 0;
      $6 = Math_fround(Math_fround(Math_fround((($8 >>> 16 | 0) & 255 | 0) - $13 | 0 | 0) * $3) + Math_fround($13 >>> 0));
      $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
      $10 = $10 | (~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 16 | 0) | 0;
      $13 = $8 & 255 | 0;
      $8 = $9 & 255 | 0;
      $6 = Math_fround(Math_fround(Math_fround($13 - $8 | 0 | 0) * $3) + Math_fround($8 >>> 0));
      $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
      $9 = ~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0;
      $13 = $10 | $9 | 0;
      $8 = HEAP32[($4 + 4 | 0) >> 2];
      $4 = HEAP32[$4 >> 2];
      $10 = ($4 >>> 8 | 0) & 255 | 0;
      $6 = Math_fround(Math_fround(Math_fround((($8 >>> 8 | 0) & 255 | 0) - $10 | 0 | 0) * $3) + Math_fround($10 >>> 0));
      $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
      $44 = ~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 8 | 0;
      $10 = ($4 >>> 16 | 0) & 255 | 0;
      $6 = Math_fround(Math_fround(Math_fround((($8 >>> 16 | 0) & 255 | 0) - $10 | 0 | 0) * $3) + Math_fround($10 >>> 0));
      $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
      $4 = $4 & 255 | 0;
      $3 = Math_fround(Math_fround(Math_fround(($8 & 255 | 0) - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $4 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
      $8 = $44 | (~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 16 | 0) | 0 | $4 | 0;
      $10 = ($8 >>> 16 | 0) & 255 | 0;
      $3 = Math_fround($5 - Math_fround($16 | 0));
      $5 = Math_fround(Math_fround(Math_fround((($13 >>> 16 | 0) & 255 | 0) - $10 | 0 | 0) * $3) + Math_fround($10 >>> 0));
      $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
      $10 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 16 | 0;
      $8 = ($8 >>> 8 | 0) & 255 | 0;
      $5 = Math_fround(Math_fround(Math_fround((($13 >>> 8 | 0) & 255 | 0) - $8 | 0 | 0) * $3) + Math_fround($8 >>> 0));
      $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
      $4 = $4 & 255 | 0;
      $3 = Math_fround(Math_fround(Math_fround(($9 & 255 | 0) - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $8 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
      $4 = $10 | (~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0) | 0 | $8 | 0;
      $5 = Math_fround($15 - $36);
      $3 = Math_fround($5 / $39);
      block4 : {
       if (!(Math_fround(Math_abs($3)) < Math_fround(2.200000047683716))) {
        break block4
       }
       if (!$17) {
        break block4
       }
       $9 = ($4 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
       $6 = Math_fround($38 * Math_fround($7 * HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $24 | 0) >> 2]));
       $16 = 0 - HEAP32[($0 + 2761416 | 0) >> 2] | 0;
       $3 = Math_fround($43 + Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] + Math_fround(-8.0)));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $10 = Math_imul($16 & ~~($3 > $21 ? $21 : $3) | 0, 3072) + $20 | 0;
       $3 = Math_fround(Math_fround($5 * Math_fround(.8100000023841858)) + HEAPF32[($1 + 1564 | 0) >> 2]);
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $7 = Math_fround($6 * Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($10 + (($16 & ~~($3 > Math_fround(767.0) ? Math_fround(767.0) : $3) | 0) << 2 | 0) | 0) >> 0] >>> 0) * Math_fround(.4399999976158142)) / Math_fround(255.0)) + Math_fround(.44999998807907104)));
       $2 = $34 + +Math_fround(Math_fround($15 * Math_fround(.027000000700354576)) + $42) / 6.2831853;
       $15 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.3400000035762787)) + $37);
       $3 = Math_fround(Math_fround($15 + Math_fround(.3199999928474426)) / Math_fround(1.1399999856948853));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($7 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
       $5 = Math_fround(Math_fround(Math_fround($23 - $9 | 0 | 0) * $3) + Math_fround($9 >>> 0));
       $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
       $9 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 16 | 0;
       $4 = ($4 >>> 8 | 0) & 255 | 0;
       $5 = Math_fround(Math_fround(Math_fround($22 - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
       $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
       $4 = $8 & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(253 - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $4 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
       $8 = $9 | (~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0) | 0 | $4 | 0;
       $9 = ($8 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround($15 + Math_fround(-.6700000166893005)) / Math_fround(.5999999642372131));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround(Math_fround($7 * Math_fround(.6299999952316284)) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
       $7 = Math_fround(Math_fround(Math_fround(215 - $9 | 0 | 0) * $3) + Math_fround($9 >>> 0));
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $9 = ~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 8 | 0;
       $4 = $4 & 255 | 0;
       $7 = Math_fround(Math_fround(Math_fround(($4 ^ 255 | 0) >>> 0) * $3) + Math_fround($4 >>> 0));
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $4 = ($8 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(132 - $4 | 0 | 0) * $3) + Math_fround($4 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $4 = $9 | ~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0;
      }
      HEAP32[(($12 << 2 | 0) + $41 | 0) >> 2] = $4 | -16777216 | 0;
     }
     $4 = HEAP32[($0 + 2761416 | 0) >> 2];
     $12 = $12 + $4 | 0;
     if (($12 | 0) < (768 | 0)) {
      continue label1
     }
     break label1;
    };
    $14 = $4 + $14 | 0;
    if (($14 | 0) < (432 | 0)) {
     continue label2
    }
    break label2;
   };
  }
 }

 function displace($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = 0, $8 = 0, $9 = 0, $10 = 0, $11 = Math_fround(0), $12 = 0, $13 = Math_fround(0), $14 = 0.0, $15 = Math_fround(0), $16 = 0, $17 = 0, $18 = 0, $19 = 0, $20 = Math_fround(0), $21 = Math_fround(0), $22 = Math_fround(0), $23 = 0;
  block2 : {
   block1 : {
    if ((HEAP32[$1 >> 2] | 0) == (7 | 0)) {
     $14 = $2 * .23714 + -.035;
     $2 = $2 * .47428 + .097;
     $13 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($14 - Math_floor($14)) * Math_fround(6.2831854820251465))))) * Math_fround(.6600000262260437)) + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.27000001072883606)));
     break block1;
    }
    $10 = $0 + 2671408 | 0;
    $2 = $2 * .0625 + .4;
    $3 = Math_fround($2 - Math_floor($2));
    $4 = Math_fround(Math_fround($3 + Math_fround(-.6140000224113464)) / Math_fround(.008999999612569809));
    $4 = Math_fround(Math_fround($4 * $4) * Math_fround(256.0));
    $3 = Math_fround(Math_fround($3 + Math_fround(-.6000000238418579)) / Math_fround(.00800000037997961));
    $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
    $13 = Math_fround(Math_fround(HEAPF32[($10 + (~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) | 0) >> 2] * Math_fround(-.5099999904632568)) + HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $10 | 0) >> 2]);
   }
   if (Math_fround(Math_abs($13)) < Math_fround(.017999999225139618)) {
    break block2
   }
   $5 = HEAP32[($0 + 2761416 | 0) >> 2];
   $12 = (($5 + HEAP32[($1 + 12 | 0) >> 2] | 0) - 1 | 0) & (0 - $5 | 0) | 0;
   $8 = HEAP32[($1 + 16 | 0) >> 2];
   if (($12 | 0) >= ($8 | 0)) {
    break block2
   }
   $17 = $0 + 1327104 | 0;
   $18 = $0 + 2671408 | 0;
   $6 = HEAP32[($1 + 8 | 0) >> 2];
   label1 : while (1) {
    $10 = (($5 + HEAP32[($1 + 4 | 0) >> 2] | 0) - 1 | 0) & (0 - $5 | 0) | 0;
    if (($10 | 0) < ($6 | 0)) {
     $19 = Math_imul($12, 3072) + $17 | 0;
     $15 = Math_fround($12 | 0);
     $3 = Math_fround(Math_fround($15 - HEAPF32[($1 + 1568 | 0) >> 2]) / HEAPF32[($1 + 1576 | 0) >> 2]);
     $20 = Math_fround($3 * $3);
     $21 = HEAPF32[($1 + 1572 | 0) >> 2];
     $22 = HEAPF32[($1 + 1564 | 0) >> 2];
     label : while (1) {
      $4 = Math_fround($10 | 0);
      $3 = Math_fround(Math_fround($4 - $22) / $21);
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $20) * Math_fround(256.0));
      $3 = HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $18 | 0) >> 2];
      if (!($3 < Math_fround(.02500000037252903))) {
       $11 = Math_fround(Math_fround(Math_fround($13 * HEAPF32[($1 + 1584 | 0) >> 2]) * $3) + $15);
       $11 = $11 < Math_fround(0.0) ? Math_fround(0.0) : $11;
       $11 = $11 > Math_fround(430.9989929199219) ? Math_fround(430.9989929199219) : $11;
       $16 = ~~$11;
       $3 = Math_fround(Math_fround(Math_fround($13 * HEAPF32[($1 + 1580 | 0) >> 2]) * $3) + $4);
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(766.9990234375) ? Math_fround(766.9990234375) : $3;
       $9 = ~~$3;
       $5 = (Math_imul($16, 3072) + $0 | 0) + ($9 << 2 | 0) | 0;
       $6 = HEAP32[($5 + 3076 | 0) >> 2];
       $8 = HEAP32[($5 + 3072 | 0) >> 2];
       $7 = ($8 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround($3 - Math_fround($9 | 0));
       $4 = Math_fround(Math_fround(Math_fround((($6 >>> 8 | 0) & 255 | 0) - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $7 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $9 = ($8 >>> 16 | 0) & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround((($6 >>> 16 | 0) & 255 | 0) - $9 | 0 | 0) * $3) + Math_fround($9 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $7 = $7 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0;
       $9 = $6 & 255 | 0;
       $6 = $8 & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround($9 - $6 | 0 | 0) * $3) + Math_fround($6 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $8 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
       $9 = $7 | $8 | 0;
       $6 = HEAP32[($5 + 4 | 0) >> 2];
       $5 = HEAP32[$5 >> 2];
       $7 = ($5 >>> 8 | 0) & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround((($6 >>> 8 | 0) & 255 | 0) - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $23 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $7 = ($5 >>> 16 | 0) & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround((($6 >>> 16 | 0) & 255 | 0) - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = $5 & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(($6 & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $5 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
       $6 = $23 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0 | $5 | 0;
       $7 = ($6 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround($11 - Math_fround($16 | 0));
       $4 = Math_fround(Math_fround(Math_fround((($9 >>> 8 | 0) & 255 | 0) - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $7 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $5 = $5 & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround(($8 & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = ($6 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround((($9 >>> 16 | 0) & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       HEAP32[(($10 << 2 | 0) + $19 | 0) >> 2] = $7 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $6 = HEAP32[($1 + 8 | 0) >> 2];
       $5 = HEAP32[($0 + 2761416 | 0) >> 2];
      }
      $10 = $5 + $10 | 0;
      if (($6 | 0) > ($10 | 0)) {
       continue label
      }
      break label;
     };
     $8 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $12 = $5 + $12 | 0;
    if (($8 | 0) > ($12 | 0)) {
     continue label1
    }
    break label1;
   };
  }
 }

 function glint($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = 0, $8 = 0, $9 = 0, $10 = 0.0, $11 = Math_fround(0), $12 = 0, $13 = 0, $14 = Math_fround(0), $15 = 0, $16 = Math_fround(0), $17 = Math_fround(0), $18 = Math_fround(0), $19 = Math_fround(0), $20 = 0, $21 = Math_fround(0), $22 = Math_fround(0);
  $10 = $2 * .17825;
  $3 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($10 - Math_floor($10)) * Math_fround(6.2831854820251465)))));
  $2 = $2 * .38356;
  $4 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
  if (HEAP32[($0 + 2761404 | 0) >> 2]) {
   $11 = HEAPF32[($0 + 3176768 | 0) >> 2]
  } else {
   $11 = Math_fround(.800000011920929)
  }
  $5 = HEAP32[($0 + 2761416 | 0) >> 2];
  $7 = (($5 + HEAP32[($1 + 12 | 0) >> 2] | 0) - 1 | 0) & (0 - $5 | 0) | 0;
  $8 = HEAP32[($1 + 16 | 0) >> 2];
  if (($7 | 0) < ($8 | 0)) {
   $12 = $0 + 2671408 | 0;
   $13 = $0 + 1327104 | 0;
   $6 = HEAP32[($1 + 8 | 0) >> 2];
   $14 = Math_fround(Math_fround(Math_fround($4 * Math_fround(.5400000214576721)) + $3) * Math_fround(-5.0));
   label1 : while (1) {
    $9 = (($5 + HEAP32[($1 + 4 | 0) >> 2] | 0) - 1 | 0) & (0 - $5 | 0) | 0;
    if (($9 | 0) < ($6 | 0)) {
     $15 = Math_imul($7, 3072) + $13 | 0;
     $3 = Math_fround(Math_fround($7 | 0) - HEAPF32[($1 + 1568 | 0) >> 2]);
     $4 = Math_fround($3 / HEAPF32[($1 + 1576 | 0) >> 2]);
     $16 = Math_fround($4 * $4);
     $17 = HEAPF32[($1 + 1572 | 0) >> 2];
     $18 = HEAPF32[($1 + 1564 | 0) >> 2];
     $19 = Math_fround($3 * Math_fround(-.20999999344348907));
     label : while (1) {
      $5 = ($9 << 2 | 0) + $15 | 0;
      $20 = $5;
      $4 = Math_fround(Math_fround($9 | 0) - $18);
      $3 = Math_fround(Math_fround($14 + Math_fround($19 + $4)) / Math_fround(3.4000000953674316));
      $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
      $21 = Math_fround(Math_fround(HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $12 | 0) >> 2] * Math_fround(1.399999976158142)) + Math_fround(.15000000596046448));
      $6 = HEAP32[$5 >> 2];
      $5 = $6 & 255 | 0;
      $3 = Math_fround(Math_fround($5 - 65 | 0 | 0) / Math_fround(120.0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
      $22 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
      $3 = Math_fround($4 / $17);
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $16) * Math_fround(256.0));
      $4 = HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $12 | 0) >> 2];
      $8 = ($6 >>> 16 | 0) & 255 | 0;
      $3 = Math_fround(Math_fround(Math_fround(Math_fround($5 - $8 | 0 | 0) / Math_fround(($5 + 1 | 0) >>> 0)) + Math_fround(-.36000001430511475)) / Math_fround(.3999999761581421));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
      $3 = Math_fround($21 * Math_fround($11 * Math_fround($22 * Math_fround($4 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))))));
      $4 = Math_fround(Math_fround($3 * Math_fround(83.0)) + Math_fround((($6 >>> 8 | 0) & 255 | 0) >>> 0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $6 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
      $4 = Math_fround(Math_fround($3 * Math_fround(94.0)) + Math_fround($5 >>> 0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $3 = Math_fround(Math_fround($3 * Math_fround(56.0)) + Math_fround($8 >>> 0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      HEAP32[$20 >> 2] = $6 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
      $5 = HEAP32[($0 + 2761416 | 0) >> 2];
      $9 = $9 + $5 | 0;
      $6 = HEAP32[($1 + 8 | 0) >> 2];
      if (($9 | 0) < ($6 | 0)) {
       continue label
      }
      break label;
     };
     $8 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $7 = $5 + $7 | 0;
    if (($8 | 0) > ($7 | 0)) {
     continue label1
    }
    break label1;
   };
  }
 }

 function contours($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = Math_fround(0), $6 = Math_fround(0), $7 = 0, $8 = Math_fround(0), $9 = 0, $10 = 0, $11 = 0, $12 = 0, $13 = Math_fround(0), $14 = 0.0, $15 = 0.0, $16 = 0, $17 = 0.0, $18 = Math_fround(0), $19 = 0, $20 = 0, $21 = 0, $22 = 0, $23 = 0, $24 = 0, $25 = Math_fround(0), $26 = Math_fround(0), $27 = Math_fround(0), $28 = Math_fround(0), $29 = Math_fround(0), $30 = 0, $31 = Math_fround(0), $32 = Math_fround(0), $33 = 0, $34 = Math_fround(0), $35 = Math_fround(0), $36 = Math_fround(0), $37 = Math_fround(0), $38 = Math_fround(0), $39 = Math_fround(0), $40 = Math_fround(0), $41 = Math_fround(0), $42 = Math_fround(0), $43 = 0, $44 = 0.0, $45 = 0.0, $46 = 0.0, $47 = Math_fround(0), $48 = Math_fround(0), $49 = Math_fround(0), $50 = Math_fround(0), $51 = Math_fround(0), $52 = Math_fround(0), $53 = Math_fround(0), $54 = Math_fround(0), $55 = Math_fround(0), $56 = Math_fround(0), $57 = Math_fround(0), $58 = Math_fround(0), $59 = Math_fround(0), $60 = Math_fround(0), $61 = Math_fround(0), $62 = Math_fround(0), $63 = 0, $64 = 0, $65 = 0, $66 = 0, wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
  $7 = __stack_pointer - 176 | 0;
  __stack_pointer = $7;
  $17 = $2 * .0625;
  $14 = $17 + $17;
  $8 = HEAPF32[($1 + 1576 | 0) >> 2];
  $5 = HEAPF32[($1 + 1568 | 0) >> 2];
  $18 = HEAPF32[($1 + 1572 | 0) >> 2];
  $6 = HEAPF32[($1 + 1564 | 0) >> 2];
  $20 = HEAP32[($0 + 2761416 | 0) >> 2];
  $2 = 0.0;
  $10 = -3;
  $12 = 0;
  label : while (1) {
   $4 = HEAPF32[($1 + 1564 | 0) >> 2];
   $3 = HEAPF32[($1 + 1572 | 0) >> 2];
   $9 = $7 + $12 | 0;
   $15 = $14 + $2 * .39;
   (wasm2js_i32$0 = $9, wasm2js_f32$0 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($15 - Math_floor($15)) * Math_fround(6.2831854820251465))))) * Math_fround(18.0)) + Math_fround($4 + Math_fround(Math_fround($3 * Math_fround($10 | 0)) * Math_fround(.10999999940395355))))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
   $11 = ($10 - 1 | 0) & 1 | 0;
   $15 = $17 * +(($11 | 2 | 0) >>> 0) + $2 * .391;
   $4 = Math_fround($15 - Math_floor($15));
   HEAPF32[($9 + 4 | 0) >> 2] = Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] + Math_fround(-6.0)) + Math_fround(Math_fround($4 * HEAPF32[($1 + 1576 | 0) >> 2]) * Math_fround(-.8999999761581421)));
   $15 = $2 * .21 + $14;
   (wasm2js_i32$0 = $9 + 8 | 0, wasm2js_f32$0 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($15 - Math_floor($15)) * Math_fround(6.2831854820251465))))) * Math_fround(6.0)) + Math_fround(Math_fround($4 * Math_fround(17.0)) + Math_fround(22.0)))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
   $3 = Math_fround($4 / Math_fround(.15000000596046448));
   $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
   $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
   $4 = Math_fround(Math_fround($4 + Math_fround(-.75)) * Math_fround(4.0));
   $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
   $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
   HEAPF32[($9 + 12 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(($11 ? 1 : -1) | 0) * Math_fround(2.25)) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))) * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)))));
   $12 = $12 + 16 | 0;
   $2 = $2 + 1.0;
   $10 = $10 + 1 | 0;
   if (($10 | 0) != (4 | 0)) {
    continue label
   }
   break label;
  };
  HEAPF32[($7 + 112 | 0) >> 2] = Math_fround(Math_fround(Math_fround(HEAPF32[($1 + 1572 | 0) >> 2] * Math_fround(-2.0)) * Math_fround(.17000000178813934)) + HEAPF32[($1 + 1564 | 0) >> 2]);
  $4 = HEAPF32[($1 + 1576 | 0) >> 2];
  $2 = $17 * 3.0;
  $14 = $2 + 0.0;
  $3 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($14 - Math_floor($14)) * Math_fround(6.2831854820251465)))));
  $13 = HEAPF32[($1 + 1572 | 0) >> 2];
  HEAPF32[($7 + 120 | 0) >> 2] = Math_fround($13 * Math_fround(.08799999952316284));
  HEAPF32[($7 + 116 | 0) >> 2] = Math_fround(Math_fround($4 * Math_fround(.47999998927116394)) * Math_fround(Math_fround($3 * Math_fround(.12999999523162842)) + Math_fround(.949999988079071)));
  HEAPF32[($7 + 124 | 0) >> 2] = Math_fround(HEAPF32[($1 + 1564 | 0) >> 2] - Math_fround($13 * Math_fround(.17000000178813934)));
  $4 = HEAPF32[($1 + 1576 | 0) >> 2];
  $14 = $17 * 4.0;
  $15 = $14 + .27;
  $3 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($15 - Math_floor($15)) * Math_fround(6.2831854820251465)))));
  $13 = HEAPF32[($1 + 1572 | 0) >> 2];
  HEAPF32[($7 + 132 | 0) >> 2] = Math_fround($13 * Math_fround(.10099999606609344));
  HEAPF32[($7 + 128 | 0) >> 2] = Math_fround(Math_fround($4 * Math_fround(.7799999713897705)) * Math_fround(Math_fround($3 * Math_fround(.12999999523162842)) + Math_fround(.949999988079071)));
  HEAPF32[($7 + 136 | 0) >> 2] = Math_fround(Math_fround(Math_fround($13 * Math_fround(0.0)) * Math_fround(.17000000178813934)) + HEAPF32[($1 + 1564 | 0) >> 2]);
  $4 = HEAPF32[($1 + 1576 | 0) >> 2];
  $15 = $2 + .54;
  $3 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($15 - Math_floor($15)) * Math_fround(6.2831854820251465)))));
  $13 = HEAPF32[($1 + 1572 | 0) >> 2];
  HEAPF32[($7 + 144 | 0) >> 2] = Math_fround($13 * Math_fround(.11400000005960464));
  HEAPF32[($7 + 140 | 0) >> 2] = Math_fround($4 * Math_fround(Math_fround($3 * Math_fround(.12999999523162842)) + Math_fround(.949999988079071)));
  HEAPF32[($7 + 148 | 0) >> 2] = Math_fround(Math_fround($13 * Math_fround(.17000000178813934)) + HEAPF32[($1 + 1564 | 0) >> 2]);
  $3 = HEAPF32[($1 + 1576 | 0) >> 2];
  $14 = $14 + .81;
  $13 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($14 - Math_floor($14)) * Math_fround(6.2831854820251465)))));
  $4 = HEAPF32[($1 + 1572 | 0) >> 2];
  HEAPF32[($7 + 156 | 0) >> 2] = Math_fround($4 * Math_fround(.08799999952316284));
  HEAPF32[($7 + 152 | 0) >> 2] = Math_fround(Math_fround($3 * Math_fround(.7699999809265137)) * Math_fround(Math_fround($13 * Math_fround(.12999999523162842)) + Math_fround(.949999988079071)));
  HEAPF32[($7 + 160 | 0) >> 2] = Math_fround(Math_fround(Math_fround($4 + $4) * Math_fround(.17000000178813934)) + HEAPF32[($1 + 1564 | 0) >> 2]);
  $4 = HEAPF32[($1 + 1576 | 0) >> 2];
  $2 = $2 + 1.08;
  $3 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
  HEAPF32[($7 + 168 | 0) >> 2] = Math_fround(HEAPF32[($1 + 1572 | 0) >> 2] * Math_fround(.10099999606609344));
  HEAPF32[($7 + 164 | 0) >> 2] = Math_fround(Math_fround($4 * Math_fround(.47999998927116394)) * Math_fround(Math_fround($3 * Math_fround(.12999999523162842)) + Math_fround(.949999988079071)));
  $10 = ($20 | 0) == (2 | 0);
  $9 = ($20 | 0) > (3 | 0);
  $19 = $9 ? 4 : $10 ? 3 : 2;
  $4 = Math_fround((768 >>> $19 | 0) >>> 0);
  $3 = Math_fround($18 * Math_fround(.7400000095367432));
  $20 = $9 ? 16 : $10 ? 8 : 4;
  $18 = Math_fround($20 >>> 0);
  $13 = Math_fround(Math_fround($6 - $3) / $18);
  $13 = $13 < Math_fround(0.0) ? Math_fround(0.0) : $13;
  $22 = ~~($4 < $13 ? $4 : $13);
  $3 = Math_fround(Math_fround(Math_fround($3 + $6) / $18) + Math_fround(1.0));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $23 = ~~($4 < $3 ? $4 : $3);
  $4 = Math_fround((432 >>> $19 | 0) >>> 0);
  $3 = Math_fround(Math_fround($5 + Math_fround($8 * Math_fround(-1.1799999475479126))) / $18);
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $16 = ~~($4 < $3 ? $4 : $3);
  $3 = Math_fround(Math_fround(Math_fround($5 + Math_fround(9.0)) / $18) + Math_fround(1.0));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $24 = ~~($4 < $3 ? $4 : $3);
  block : {
   if (($16 | 0) > ($24 | 0)) {
    break block
   }
   if (($22 | 0) > ($23 | 0)) {
    break block
   }
   $33 = $0 + 2791052 | 0;
   $44 = $17 * -6.0;
   $45 = $17 * -3.0;
   $46 = $17 * -7.0;
   $17 = $17 * -4.0;
   $12 = $0 + 2671408 | 0;
   $4 = HEAPF32[($7 + 104 | 0) >> 2];
   $47 = Math_fround($4 * $4);
   $4 = HEAPF32[($7 + 88 | 0) >> 2];
   $48 = Math_fround($4 * $4);
   $4 = HEAPF32[($7 + 72 | 0) >> 2];
   $49 = Math_fround($4 * $4);
   $4 = HEAPF32[($7 + 56 | 0) >> 2];
   $50 = Math_fround($4 * $4);
   $4 = HEAPF32[($7 + 40 | 0) >> 2];
   $51 = Math_fround($4 * $4);
   $4 = HEAPF32[($7 + 24 | 0) >> 2];
   $52 = Math_fround($4 * $4);
   $4 = HEAPF32[($7 + 8 | 0) >> 2];
   $53 = Math_fround($4 * $4);
   $54 = HEAPF32[($7 + 108 | 0) >> 2];
   $13 = HEAPF32[($7 + 100 | 0) >> 2];
   $25 = HEAPF32[($7 + 96 | 0) >> 2];
   $55 = HEAPF32[($7 + 92 | 0) >> 2];
   $26 = HEAPF32[($7 + 84 | 0) >> 2];
   $27 = HEAPF32[($7 + 80 | 0) >> 2];
   $56 = HEAPF32[($7 + 76 | 0) >> 2];
   $29 = HEAPF32[($7 + 68 | 0) >> 2];
   $34 = HEAPF32[($7 + 64 | 0) >> 2];
   $57 = HEAPF32[($7 + 60 | 0) >> 2];
   $35 = HEAPF32[($7 + 52 | 0) >> 2];
   $36 = HEAPF32[($7 + 48 | 0) >> 2];
   $58 = HEAPF32[($7 + 44 | 0) >> 2];
   $37 = HEAPF32[($7 + 36 | 0) >> 2];
   $38 = HEAPF32[($7 + 32 | 0) >> 2];
   $59 = HEAPF32[($7 + 28 | 0) >> 2];
   $39 = HEAPF32[($7 + 20 | 0) >> 2];
   $40 = HEAPF32[($7 + 16 | 0) >> 2];
   $60 = HEAPF32[($7 + 12 | 0) >> 2];
   $41 = HEAPF32[($7 + 4 | 0) >> 2];
   $42 = HEAPF32[$7 >> 2];
   $21 = $16;
   label3 : while (1) {
    $30 = Math_imul($21, 772) + $33 | 0;
    $31 = Math_fround($21 << $19 | 0 | 0);
    $32 = Math_fround($31 - $41);
    $61 = Math_fround(-$32);
    $62 = Math_fround($32 * $32);
    $11 = $22;
    label2 : while (1) {
     $5 = $31;
     $4 = Math_fround($11 << $19 | 0 | 0);
     $3 = Math_fround($4 - $42);
     $6 = Math_fround(Math_fround(Math_fround($3 * $3) + $62) / $53);
     if (!($6 > Math_fround(5.5))) {
      $4 = Math_fround($6 * Math_fround(256.0));
      $5 = Math_fround($60 * HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $12 | 0) >> 2]);
      $4 = Math_fround(sinf(Math_fround($5)));
      $6 = Math_fround(cosf(Math_fround($5)));
      $5 = Math_fround(Math_fround($32 * $6) + Math_fround(Math_fround($3 * $4) + $41));
      $4 = Math_fround(Math_fround($61 * $4) + Math_fround(Math_fround($3 * $6) + $42));
     }
     $3 = Math_fround($4 - $40);
     $6 = Math_fround($5 - $39);
     $8 = Math_fround(Math_fround(Math_fround($3 * $3) + Math_fround($6 * $6)) / $52);
     if (!($8 > Math_fround(5.5))) {
      $4 = Math_fround($8 * Math_fround(256.0));
      $5 = Math_fround($59 * HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $12 | 0) >> 2]);
      $4 = Math_fround(sinf(Math_fround($5)));
      $8 = Math_fround(cosf(Math_fround($5)));
      $5 = Math_fround(Math_fround($6 * $8) + Math_fround(Math_fround($3 * $4) + $39));
      $4 = Math_fround(Math_fround(Math_fround($3 * $8) + $40) - Math_fround($6 * $4));
     }
     $3 = Math_fround($4 - $38);
     $6 = Math_fround($5 - $37);
     $8 = Math_fround(Math_fround(Math_fround($3 * $3) + Math_fround($6 * $6)) / $51);
     if (!($8 > Math_fround(5.5))) {
      $4 = Math_fround($8 * Math_fround(256.0));
      $5 = Math_fround($58 * HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $12 | 0) >> 2]);
      $4 = Math_fround(sinf(Math_fround($5)));
      $8 = Math_fround(cosf(Math_fround($5)));
      $5 = Math_fround(Math_fround($6 * $8) + Math_fround(Math_fround($3 * $4) + $37));
      $4 = Math_fround(Math_fround(Math_fround($3 * $8) + $38) - Math_fround($6 * $4));
     }
     $3 = Math_fround($4 - $36);
     $6 = Math_fround($5 - $35);
     $8 = Math_fround(Math_fround(Math_fround($3 * $3) + Math_fround($6 * $6)) / $50);
     if (!($8 > Math_fround(5.5))) {
      $4 = Math_fround($8 * Math_fround(256.0));
      $5 = Math_fround($57 * HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $12 | 0) >> 2]);
      $4 = Math_fround(sinf(Math_fround($5)));
      $8 = Math_fround(cosf(Math_fround($5)));
      $5 = Math_fround(Math_fround($6 * $8) + Math_fround(Math_fround($3 * $4) + $35));
      $4 = Math_fround(Math_fround(Math_fround($3 * $8) + $36) - Math_fround($6 * $4));
     }
     $3 = Math_fround($4 - $34);
     $6 = Math_fround($5 - $29);
     $8 = Math_fround(Math_fround(Math_fround($3 * $3) + Math_fround($6 * $6)) / $49);
     if (!($8 > Math_fround(5.5))) {
      $4 = Math_fround($8 * Math_fround(256.0));
      $5 = Math_fround($56 * HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $12 | 0) >> 2]);
      $4 = Math_fround(sinf(Math_fround($5)));
      $8 = Math_fround(cosf(Math_fround($5)));
      $5 = Math_fround(Math_fround($6 * $8) + Math_fround(Math_fround($3 * $4) + $29));
      $4 = Math_fround(Math_fround(Math_fround($3 * $8) + $34) - Math_fround($6 * $4));
     }
     $3 = Math_fround($4 - $27);
     $6 = Math_fround($5 - $26);
     $8 = Math_fround(Math_fround(Math_fround($3 * $3) + Math_fround($6 * $6)) / $48);
     if (!($8 > Math_fround(5.5))) {
      $4 = Math_fround($8 * Math_fround(256.0));
      $5 = Math_fround($55 * HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $12 | 0) >> 2]);
      $4 = Math_fround(sinf(Math_fround($5)));
      $8 = Math_fround(cosf(Math_fround($5)));
      $5 = Math_fround(Math_fround($6 * $8) + Math_fround(Math_fround($3 * $4) + $26));
      $4 = Math_fround(Math_fround(Math_fround($3 * $8) + $27) - Math_fround($6 * $4));
     }
     $3 = Math_fround($4 - $25);
     $6 = Math_fround($5 - $13);
     $8 = Math_fround(Math_fround(Math_fround($3 * $3) + Math_fround($6 * $6)) / $47);
     if (!($8 > Math_fround(5.5))) {
      $4 = Math_fround($8 * Math_fround(256.0));
      $5 = Math_fround($54 * HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $12 | 0) >> 2]);
      $4 = Math_fround(sinf(Math_fround($5)));
      $8 = Math_fround(cosf(Math_fround($5)));
      $5 = Math_fround(Math_fround($6 * $8) + Math_fround(Math_fround($3 * $4) + $13));
      $4 = Math_fround(Math_fround(Math_fround($3 * $8) + $25) - Math_fround($6 * $4));
     }
     $3 = Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - $5) / HEAPF32[($1 + 1576 | 0) >> 2]);
     $2 = +$3;
     $14 = $2 * 1.12 + $17;
     $6 = Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($14 - Math_floor($14)) * Math_fround(6.2831854820251465))))) * Math_fround(15.0));
     $2 = $2 * 2.15 + $46;
     $8 = Math_fround($4 - Math_fround($3 * Math_fround($6 + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(11.0)))));
     $2 = 0.0;
     $6 = Math_fround(0.0);
     $10 = 0;
     label1 : while (1) {
      $9 = $10 + ($7 + 112 | 0) | 0;
      $4 = Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - $5) / HEAPF32[($9 + 4 | 0) >> 2]);
      block8 : {
       if ($4 <= Math_fround(-.03700000047683716)) {
        break block8
       }
       if ($4 >= Math_fround(1.1200000047683716)) {
        break block8
       }
       $3 = Math_fround(Math_fround($4 + Math_fround(.03799999877810478)) / Math_fround(.07799999415874481));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $28 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
       $3 = Math_fround(Math_fround($4 + Math_fround(-.6600000262260437)) / Math_fround(.4399999976158142));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($28 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
       $14 = +$4;
       $15 = $2 * .26 + ($14 * 1.18 + $45);
       $28 = $3;
       $14 = $2 * .43 + ($14 * 1.63 + $44);
       $3 = Math_fround(Math_fround($8 - Math_fround(Math_fround(Math_fround($4 * Math_fround(12.0)) * $4) + Math_fround(HEAPF32[$9 >> 2] + Math_fround($4 * Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($15 - Math_floor($15)) * Math_fround(6.2831854820251465))))) * Math_fround(19.0)) + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($14 - Math_floor($14)) * Math_fround(6.2831854820251465))))) * Math_fround(13.0))))))) / Math_fround(Math_fround(HEAPF32[($9 + 8 | 0) >> 2] * Math_fround(Math_fround($4 * Math_fround(-.800000011920929)) + Math_fround(1.0))) + Math_fround(1.600000023841858)));
       $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
       $6 = Math_fround(Math_fround(Math_fround($28 * HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $12 | 0) >> 2]) * Math_fround(Math_fround($4 * Math_fround(-.6000000238418579)) + Math_fround(1.0))) + $6);
      }
      $2 = $2 + 1.0;
      $10 = $10 + 12 | 0;
      if (($10 | 0) != (60 | 0)) {
       continue label1
      }
      break label1;
     };
     HEAPF32[(($11 << 2 | 0) + $30 | 0) >> 2] = $6;
     $10 = ($11 | 0) == ($23 | 0);
     $11 = $11 + 1 | 0;
     if (!$10) {
      continue label2
     }
     break label2;
    };
    $10 = ($21 | 0) == ($24 | 0);
    $21 = $21 + 1 | 0;
    if (!$10) {
     continue label3
    }
    break label3;
   };
  }
  $11 = HEAP32[($0 + 2761416 | 0) >> 2];
  $16 = (($11 + ($16 << $19 | 0) | 0) - 1 | 0) & (0 - $11 | 0) | 0;
  $43 = $24 << $19 | 0;
  if (($16 | 0) < ($43 | 0)) {
   $21 = $0 + 2671408 | 0;
   $24 = $0 + 2654208 | 0;
   $63 = $0 + 1327104 | 0;
   $33 = $0 + 2655024 | 0;
   $64 = $0 + 2791052 | 0;
   $30 = $23 << $19 | 0;
   $22 = ($22 << $19 | 0) - 1 | 0;
   label5 : while (1) {
    $10 = ($11 + $22 | 0) & (0 - $11 | 0) | 0;
    if (($10 | 0) < ($30 | 0)) {
     $23 = Math_imul($16, 3072) + $63 | 0;
     $9 = ($16 | 0) / ($20 | 0) | 0;
     $19 = Math_imul($9, 772) + $64 | 0;
     $13 = Math_fround(Math_fround($16 - Math_imul($9, $20) | 0 | 0) / $18);
     $29 = Math_fround($16 | 0);
     label4 : while (1) {
      $12 = ($10 | 0) / ($20 | 0) | 0;
      $9 = ($12 << 2 | 0) + $19 | 0;
      $25 = HEAPF32[($9 + 776 | 0) >> 2];
      $27 = HEAPF32[($9 + 4 | 0) >> 2];
      $6 = HEAPF32[$9 >> 2];
      $8 = Math_fround($27 - $6);
      $5 = Math_fround(Math_fround($10 - Math_imul($12, $20) | 0 | 0) / $18);
      $4 = Math_fround(Math_fround($8 * $5) + $6);
      $3 = HEAPF32[($9 + 772 | 0) >> 2];
      $26 = Math_fround($25 - $3);
      $4 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($26 * $5) + $3) - $4) * $13) + $4);
      if (!($4 < Math_fround(.007000000216066837))) {
       $8 = Math_fround(Math_fround(Math_fround(Math_fround($26 - $8) * $13) + $8) / $18);
       $3 = Math_fround($3 - $6);
       $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($25 - $27) - $3) * $5) + $3) / $18);
       $6 = Math_fround(Math_sqrt(Math_fround(Math_fround($8 * $8) + Math_fround($3 * $3))));
       $12 = ($10 << 2 | 0) + $23 | 0;
       $65 = $12;
       $3 = Math_fround(Math_fround(Math_fround(Math_fround($8 + Math_fround($3 * Math_fround(-.47999998927116394))) / Math_fround($6 + Math_fround(9.999999747378752e-06))) * Math_fround(.699999988079071)) + Math_fround(.4399999976158142));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = Math_fround(Math_fround(($3 > Math_fround(1.0) ? Math_fround(1.0) : $3) * Math_fround(.4399999976158142)) + Math_fround(Math_fround($4 * Math_fround(.6000000238418579)) + Math_fround(Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - $29) * Math_fround(.25999999046325684)) / HEAPF32[($1 + 1576 | 0) >> 2])));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $9 = HEAP32[((~~Math_fround(($3 > Math_fround(1.0) ? Math_fround(1.0) : $3) * Math_fround(127.0)) << 2 | 0) + $24 | 0) >> 2];
       $12 = HEAP32[$12 >> 2];
       $11 = ($12 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround($4 * Math_fround(1024.0));
       $5 = HEAPF32[((~~($3 > Math_fround(4095.0) ? Math_fround(4095.0) : $3) << 2 | 0) + $33 | 0) >> 2];
       $3 = Math_fround(Math_fround($5 + Math_fround(-.3199999928474426)) / Math_fround(.6000000238418579));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $31 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
       $5 = Math_fround(Math_fround(Math_abs(Math_fround($5 - Math_fround(Math_floor(Math_fround($5 + Math_fround(.5))))))) / Math_fround(Math_fround(Math_fround($6 * Math_fround(38.0)) / Math_fround(Math_fround($4 * Math_fround(4.0)) + Math_fround(1.0))) + Math_fround(9.999999747378752e-05)));
       $3 = Math_fround(Math_fround($5 + Math_fround(-.23000000417232513)) / Math_fround(.6800000071525574));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $28 = Math_fround($4 * Math_fround(.04399999976158142));
       $4 = Math_fround(Math_fround(Math_fround($5 * $5) / Math_fround(6.0)) * Math_fround(256.0));
       $4 = Math_fround(Math_fround(Math_fround($31 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))))) * Math_fround(.9100000262260437)) + Math_fround($28 + Math_fround(HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $21 | 0) >> 2] * Math_fround(.14000000059604645))));
       $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
       $3 = Math_fround(Math_fround(Math_fround((($9 >>> 8 | 0) & 255 | 0) - $11 | 0 | 0) * $4) + Math_fround($11 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $66 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0;
       $11 = $12 & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(($9 & 255 | 0) - $11 | 0 | 0) * $4) + Math_fround($11 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $11 = ($9 >>> 16 | 0) & 255 | 0;
       $9 = ($12 >>> 16 | 0) & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround($11 - $9 | 0 | 0) * $4) + Math_fround($9 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       HEAP32[$65 >> 2] = $66 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $11 = HEAP32[($0 + 2761416 | 0) >> 2];
      }
      $10 = $10 + $11 | 0;
      if (($30 | 0) > ($10 | 0)) {
       continue label4
      }
      break label4;
     };
    }
    $16 = $11 + $16 | 0;
    if (($43 | 0) > ($16 | 0)) {
     continue label5
    }
    break label5;
   };
  }
  __stack_pointer = $7 + 176 | 0;
 }

 function woodcut($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = 0, $8 = Math_fround(0), $9 = Math_fround(0), $10 = 0, $11 = 0, $12 = Math_fround(0), $13 = 0, $14 = Math_fround(0), $15 = 0, $16 = 0, $17 = 0, $18 = Math_fround(0), $19 = Math_fround(0), $20 = Math_fround(0), $21 = Math_fround(0), $22 = Math_fround(0), $23 = 0, $24 = 0, $25 = Math_fround(0), $26 = 0, $27 = Math_fround(0), $28 = Math_fround(0), $29 = 0, wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
  $15 = __stack_pointer - 3120 | 0;
  __stack_pointer = $15;
  $2 = $2 / 18.0;
  $9 = Math_fround($2 - Math_floor($2));
  $2 = +Math_fround(Math_fround($9 + $9) + Math_fround(.3199999928474426));
  $18 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
  $2 = +Math_fround(Math_fround($9 * Math_fround(5.0)) + Math_fround(.09000000357627869));
  $19 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
  $3 = Math_fround(Math_fround($9 + Math_fround(-.5699999928474426)) / Math_fround(.061000000685453415));
  $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
  $20 = HEAPF32[(((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $0 | 0) + 2671408 | 0) >> 2];
  if ((HEAP32[($1 + 24 | 0) >> 2] | 0) > (0 | 0)) {
   $5 = $1 + 1620 | 0;
   $6 = 0;
   $7 = $15;
   $8 = Math_fround($9 * Math_fround(7.0));
   $14 = Math_fround($9 * Math_fround(13.0));
   label : while (1) {
    $3 = HEAPF32[($5 - 12 | 0) >> 2];
    $4 = HEAPF32[($0 + 3176768 | 0) >> 2];
    $2 = +Math_fround($8 + HEAPF32[$5 >> 2]);
    $12 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
    $2 = +Math_fround($14 + Math_fround(HEAPF32[$5 >> 2] * Math_fround(3.0)));
    (wasm2js_i32$0 = $7, wasm2js_f32$0 = Math_fround($3 * Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.09000000357627869)) + Math_fround(Math_fround($12 * Math_fround(.17000000178813934)) + Math_fround(Math_fround($4 * Math_fround(.47999998927116394)) + Math_fround(.6200000047683716)))))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
    $7 = $7 + 4 | 0;
    $5 = $5 + 24 | 0;
    $6 = $6 + 1 | 0;
    if (($6 | 0) < (HEAP32[($1 + 24 | 0) >> 2] | 0)) {
     continue label
    }
    break label;
   };
  }
  $6 = HEAP32[($0 + 2761416 | 0) >> 2];
  $16 = (($6 + HEAP32[($1 + 12 | 0) >> 2] | 0) - 1 | 0) & (0 - $6 | 0) | 0;
  if (($16 | 0) < (HEAP32[($1 + 16 | 0) >> 2] | 0)) {
   $23 = $0 + 1327104 | 0;
   $24 = $1 + 1564 | 0;
   $25 = Math_fround($9 * Math_fround(-12.0));
   $21 = Math_fround($9 * Math_fround(-7.0));
   $26 = $1 + 1600 | 0;
   $13 = HEAP32[($1 + 8 | 0) >> 2];
   $27 = Math_fround(Math_fround(Math_fround($20 * Math_fround(.6200000047683716)) + Math_fround(Math_fround($18 * Math_fround(.4399999976158142)) + Math_fround($19 * Math_fround(.23000000417232513)))) * Math_fround(22.399999618530273));
   $28 = Math_fround($9 * Math_fround(7.0));
   label5 : while (1) {
    $17 = HEAP32[($1 + 4 | 0) >> 2];
    $5 = (($6 + $17 | 0) - 1 | 0) & (0 - $6 | 0) | 0;
    if (($5 | 0) < ($13 | 0)) {
     $10 = $6 << 2 | 0;
     $7 = ($15 + 48 | 0) + ($5 << 2 | 0) | 0;
     $11 = $5;
     label1 : while (1) {
      HEAP32[$7 >> 2] = 0;
      $7 = $7 + $10 | 0;
      $11 = $6 + $11 | 0;
      if (($13 | 0) > ($11 | 0)) {
       continue label1
      }
      break label1;
     };
    }
    if ((HEAP32[($1 + 24 | 0) >> 2] | 0) > (0 | 0)) {
     $18 = Math_fround($16 | 0);
     $10 = 0;
     label3 : while (1) {
      $5 = Math_imul($10, 24) + $26 | 0;
      $4 = Math_fround(Math_fround(HEAPF32[($5 + 4 | 0) >> 2] - $18) / HEAPF32[(($10 << 2 | 0) + $15 | 0) >> 2]);
      block4 : {
       if ($4 < Math_fround(0.0)) {
        break block4
       }
       if ($4 >= Math_fround(1.0)) {
        break block4
       }
       $12 = HEAPF32[$5 >> 2];
       $8 = HEAPF32[($5 + 16 | 0) >> 2];
       $3 = HEAPF32[($5 + 20 | 0) >> 2];
       $2 = +Math_fround(Math_fround(Math_fround($4 * Math_fround(.7699999809265137)) + $21) + $3);
       $14 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $2 = +Math_fround(Math_fround($3 * Math_fround(3.0)) + Math_fround(Math_fround($4 * Math_fround(1.2200000286102295)) + $25));
       $9 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $19 = HEAPF32[($5 + 12 | 0) >> 2];
       $2 = +Math_fround($3 + Math_fround(Math_fround($4 * Math_fround(1.149999976158142)) + $21));
       $20 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $13 = HEAP32[($1 + 8 | 0) >> 2];
       $22 = Math_fround($13 | 0);
       $12 = Math_fround(Math_fround($4 * Math_fround(Math_fround($14 * Math_fround(7.199999809265137)) + Math_fround($9 * Math_fround(4.0)))) + Math_fround($12 + Math_fround(Math_fround($4 * $4) * Math_fround($27 + $8))));
       $3 = Math_fround($4 / Math_fround(.15000000596046448));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $8 = Math_fround(Math_fround(Math_fround($19 * Math_fround(Math_fround(Math_fround(1.0) - $4) * Math_fround(Math_fround(Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))) * Math_fround(.7400000095367432)) + Math_fround(.25999999046325684)))) * Math_fround(Math_fround($20 * Math_fround(.20000000298023224)) + Math_fround(.8999999761581421))) + Math_fround(.23999999463558197));
       $3 = Math_fround(Math_fround($12 + $8) + Math_fround(1.0));
       $14 = $3 > $22 ? $22 : $3;
       $6 = HEAP32[($0 + 2761416 | 0) >> 2];
       $17 = HEAP32[($1 + 4 | 0) >> 2];
       $3 = Math_fround($17 | 0);
       $9 = Math_fround($12 - $8);
       $5 = (($6 + ~~($3 > $9 ? $3 : $9) | 0) - 1 | 0) & (0 - $6 | 0) | 0;
       $3 = Math_fround($5 | 0);
       if (!($14 > $3)) {
        break block4
       }
       $11 = $6 << 2 | 0;
       $7 = $5 + $6 | 0;
       $9 = Math_fround(Math_fround($4 * Math_fround(-.5899999737739563)) + Math_fround(1.0));
       $5 = ($15 + 48 | 0) + ($5 << 2 | 0) | 0;
       label2 : while (1) {
        $4 = HEAPF32[$5 >> 2];
        $3 = Math_fround($9 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround(Math_abs(Math_fround($3 - $12))) / $8)));
        HEAPF32[$5 >> 2] = $3 < $4 ? $4 : $3;
        $5 = $5 + $11 | 0;
        $3 = Math_fround($7 | 0);
        $7 = $6 + $7 | 0;
        if ($3 < $14) {
         continue label2
        }
        break label2;
       };
      }
      $10 = $10 + 1 | 0;
      if (($10 | 0) < (HEAP32[($1 + 24 | 0) >> 2] | 0)) {
       continue label3
      }
      break label3;
     };
     $5 = (($6 + $17 | 0) - 1 | 0) & (0 - $6 | 0) | 0;
    }
    if (($5 | 0) < ($13 | 0)) {
     $17 = Math_imul($16, 768);
     $14 = Math_fround(Math_fround($16 | 0) * Math_fround(.17874999344348907));
     label4 : while (1) {
      $3 = HEAPF32[(($15 + 48 | 0) + ($5 << 2 | 0) | 0) >> 2];
      if (!($3 <= Math_fround(0.0))) {
       $6 = $5 + $17 | 0;
       $11 = $6 << 2 | 0;
       $7 = HEAP32[($11 + $0 | 0) >> 2];
       $4 = Math_fround($5 | 0);
       $2 = +Math_fround($4 * Math_fround(.07750000059604645));
       $2 = +Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.18000000715255737)) + Math_fround($28 + Math_fround($14 + Math_fround($4 * Math_fround(.12250000238418579)))));
       $12 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $10 = $11 + $23 | 0;
       $13 = $10;
       $11 = (($3 < Math_fround(.2199999988079071) ? 0 : $3 < Math_fround(.5299999713897705) ? 3 : 6) << 2 | 0) + $24 | 0;
       $4 = Math_fround(Math_fround(Math_fround(Math_fround((($7 >>> 16 | 0) & 255 | 0) >>> 0) * Math_fround(.14000000059604645)) + Math_fround(Math_fround(Math_fround(($7 & 255 | 0) >>> 0) * Math_fround(.27000001072883606)) + Math_fround(Math_fround((($7 >>> 8 | 0) & 255 | 0) >>> 0) * Math_fround(.5899999737739563)))) * Math_fround(9.999999747378752e-05));
       $7 = Math_imul($6 ^ ($6 >>> 16 | 0) | 0, 2146121005);
       $7 = Math_imul(($7 >>> 15 | 0) ^ $7 | 0, -2073254261);
       $4 = Math_fround($4 + Math_fround(Math_fround(Math_fround(Math_fround((($7 >>> 16 | 0) ^ ($7 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) * Math_fround(.06700000166893005)) + Math_fround(.9100000262260437)));
       $8 = Math_fround(HEAPF32[($11 + 8 | 0) >> 2] * $4);
       $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
       $7 = ~~($8 > Math_fround(255.0) ? Math_fround(255.0) : $8) >>> 0 << 16 | 0;
       $8 = Math_fround(HEAPF32[($11 + 4 | 0) >> 2] * $4);
       $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
       $4 = Math_fround(HEAPF32[$11 >> 2] * $4);
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $6 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
       $11 = $7 | (~~($8 > Math_fround(255.0) ? Math_fround(255.0) : $8) >>> 0 << 8 | 0) | 0 | $6 | 0;
       $7 = HEAP32[$10 >> 2];
       $10 = ($7 >>> 8 | 0) & 255 | 0;
       $4 = Math_fround($3 / Math_fround(.09000000357627869));
       $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
       $8 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
       $4 = Math_fround(Math_fround($12 + Math_fround(-.7699999809265137)) / Math_fround(.2200000286102295));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
       $3 = Math_fround(Math_fround($3 + Math_fround(-.11999999731779099)) / Math_fround(.2199999988079071));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($8 * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4))) * Math_fround(-.699999988079071)) * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))))) + Math_fround(1.0)));
       $4 = Math_fround(Math_fround(Math_fround((($11 >>> 8 | 0) & 255 | 0) - $10 | 0 | 0) * $3) + Math_fround($10 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $10 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $29 = $6 & 255 | 0;
       $6 = $7 & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround($29 - $6 | 0 | 0) * $3) + Math_fround($6 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $7 = ($7 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround((($11 >>> 16 | 0) & 255 | 0) - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       HEAP32[$13 >> 2] = $10 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $13 = HEAP32[($1 + 8 | 0) >> 2];
       $6 = HEAP32[($0 + 2761416 | 0) >> 2];
      }
      $5 = $5 + $6 | 0;
      if (($13 | 0) > ($5 | 0)) {
       continue label4
      }
      break label4;
     };
    }
    $16 = $6 + $16 | 0;
    if (($16 | 0) < (HEAP32[($1 + 16 | 0) >> 2] | 0)) {
     continue label5
    }
    break label5;
   };
  }
  __stack_pointer = $15 + 3120 | 0;
 }

 function step($0, $1) {
  var $2 = 0, $3 = Math_fround(0), $4 = 0, $5 = 0, $6 = 0, $7 = Math_fround(0), $8 = Math_fround(0), $9 = 0, $10 = 0, $11 = 0.0, $12 = Math_fround(0), $13 = 0.0, $14 = Math_fround(0), $15 = Math_fround(0), $16 = 0, $17 = 0, $18 = 0, $19 = Math_fround(0), $20 = 0.0, $21 = 0, $22 = 0, $23 = 0, $24 = 0, $25 = 0, $26 = Math_fround(0), $27 = 0, $28 = Math_fround(0), $29 = Math_fround(0), $30 = Math_fround(0), $31 = Math_fround(0);
  $13 = $1 * .9;
  $11 = $13;
  $13 = Math_floor($13);
  $3 = Math_fround($11 - $13);
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
  $14 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
  $11 = $1 * 2.7;
  $20 = $11;
  $11 = Math_floor($11);
  $3 = Math_fround($20 - $11);
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
  $15 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
  $21 = (~~($13 - Math_floor($13 * 2.3283064365386963e-10) * 4294967296.0) >>> 0) + 983055 | 0;
  $22 = (~~($11 - Math_floor($11 * 2.3283064365386963e-10) * 4294967296.0) >>> 0) + 589833 | 0;
  $17 = $0 + 3111748 | 0;
  $10 = $0 + 2671408 | 0;
  $27 = $0 + 3111744 | 0;
  $23 = HEAP32[($0 + 2761400 | 0) >> 2];
  $4 = 0;
  $24 = 1;
  label2 : while (1) {
   $6 = $4 << 8 | 0;
   $2 = $6 + $27 | 0;
   HEAP32[($2 + 248 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 252 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 240 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 244 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 232 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 236 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 224 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 228 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 216 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 220 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 208 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 212 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 200 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 204 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 192 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 196 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 184 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 188 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 176 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 180 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 168 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 172 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 160 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 164 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 152 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 156 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 144 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 148 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 136 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 140 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 128 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 132 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 120 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 124 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 112 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 116 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 104 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 108 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 96 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 100 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 88 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 92 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 80 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 84 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 72 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 76 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 64 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 68 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 56 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 60 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 48 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 52 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 40 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 44 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 32 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 36 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 24 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 28 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 16 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 20 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 8 | 0) >> 2] = 1014350479;
   HEAP32[($2 + 12 | 0) >> 2] = 1014350479;
   HEAP32[$2 >> 2] = 1014350479;
   HEAP32[($2 + 4 | 0) >> 2] = 1014350479;
   $16 = $6 + $17 | 0;
   $18 = ($4 << 1 | 0) + 15 | 0;
   $25 = $23 + Math_imul($4, 13) | 0;
   $13 = 0.0;
   $6 = 0;
   label1 : while (1) {
    $4 = 1;
    $2 = Math_imul(Math_imul($6, 23) + $25 | 0, 65537);
    $20 = $1 * ($13 * .14 + .84);
    $11 = Math_floor($20);
    $5 = $2 + (~~($11 - Math_floor($11 * 2.3283064365386963e-10) * 4294967296.0) >>> 0) | 0;
    $9 = $5 + 1 | 0;
    $9 = Math_imul(($9 >>> 16 | 0) ^ $9 | 0, 2146121005);
    $9 = Math_imul(($9 >>> 15 | 0) ^ $9 | 0, -2073254261);
    $5 = Math_imul($5 ^ ($5 >>> 16 | 0) | 0, 2146121005);
    $5 = Math_imul(($5 >>> 15 | 0) ^ $5 | 0, -2073254261);
    $7 = Math_fround(Math_fround((($5 >>> 16 | 0) ^ ($5 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $3 = Math_fround($20 - $11);
    $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
    $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
    $19 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($9 >>> 16 | 0) ^ ($9 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $7) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))) + $7) * Math_fround(.6800000071525574)) + Math_fround(.28999999165534973));
    $20 = $1 * ($13 * .4 + 5.6);
    $11 = Math_floor($20);
    $5 = (~~($11 - Math_floor($11 * 2.3283064365386963e-10) * 4294967296.0) >>> 0) + $2 | 0;
    $9 = $5 + 2752555 | 0;
    $9 = Math_imul(($9 >>> 16 | 0) ^ $9 | 0, 2146121005);
    $9 = Math_imul(($9 >>> 15 | 0) ^ $9 | 0, -2073254261);
    $5 = $5 + 2752554 | 0;
    $5 = Math_imul(($5 >>> 16 | 0) ^ $5 | 0, 2146121005);
    $5 = Math_imul(($5 >>> 15 | 0) ^ $5 | 0, -2073254261);
    $7 = Math_fround(Math_fround((($5 >>> 16 | 0) ^ ($5 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $3 = Math_fround($20 - $11);
    $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
    $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
    $7 = Math_fround($19 * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($9 >>> 16 | 0) ^ ($9 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $7) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))) + $7) * Math_fround(1.3200000524520874)) + Math_fround(.3199999928474426)));
    $5 = $2 + $21 | 0;
    $9 = $5 + 1 | 0;
    $9 = Math_imul(($9 >>> 16 | 0) ^ $9 | 0, 2146121005);
    $9 = Math_imul(($9 >>> 15 | 0) ^ $9 | 0, -2073254261);
    $5 = Math_imul($5 ^ ($5 >>> 16 | 0) | 0, 2146121005);
    $5 = Math_imul(($5 >>> 15 | 0) ^ $5 | 0, -2073254261);
    $3 = Math_fround(Math_fround((($5 >>> 16 | 0) ^ ($5 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $12 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($9 >>> 16 | 0) ^ ($9 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $3) * $14) + $3) * Math_fround(2.799999952316284)) + Math_fround(2.0999999046325684));
    $2 = $2 + $22 | 0;
    $5 = $2 + 1 | 0;
    $5 = Math_imul(($5 >>> 16 | 0) ^ $5 | 0, 2146121005);
    $5 = Math_imul(($5 >>> 15 | 0) ^ $5 | 0, -2073254261);
    $2 = Math_imul($2 ^ ($2 >>> 16 | 0) | 0, 2146121005);
    $2 = Math_imul(($2 >>> 15 | 0) ^ $2 | 0, -2073254261);
    $3 = Math_fround(Math_fround((($2 >>> 16 | 0) ^ ($2 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $8 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($5 >>> 16 | 0) ^ ($5 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $3) * $15) + $3) + Math_fround(-.5)) * Math_fround(2.200000047683716)) + Math_fround((Math_imul($6, 10) + $18 | 0) >>> 0));
    $2 = $16;
    label : while (1) {
     $3 = Math_fround(Math_fround(Math_fround($4 >>> 0) - $8) / $12);
     $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
     HEAPF32[$2 >> 2] = Math_fround(Math_fround($7 * HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $10 | 0) >> 2]) + HEAPF32[$2 >> 2]);
     $2 = $2 + 4 | 0;
     $4 = $4 + 1 | 0;
     if (($4 | 0) != (63 | 0)) {
      continue label
     }
     break label;
    };
    $13 = $13 + 1.0;
    $6 = $6 + 1 | 0;
    if (($6 | 0) != (4 | 0)) {
     continue label1
    }
    break label1;
   };
   $4 = 1;
   $2 = $24 & 1 | 0;
   $24 = 0;
   if ($2) {
    continue label2
   }
   break label2;
  };
  $17 = Math_imul($23, 65537);
  $11 = $1 * .72;
  $13 = Math_floor($11);
  $2 = $17 + (~~($13 + Math_floor($13 * 2.3283064365386963e-10) * -4294967296.0) >>> 0) | 0;
  $4 = $2 + 1 | 0;
  $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
  $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
  $2 = Math_imul($2 ^ ($2 >>> 16 | 0) | 0, 2146121005);
  $2 = Math_imul(($2 >>> 15 | 0) ^ $2 | 0, -2073254261);
  $7 = Math_fround(Math_fround((($2 >>> 16 | 0) ^ ($2 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
  $3 = Math_fround($11 - $13);
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
  $28 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $7) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))) + $7) + Math_fround(-.5)) * Math_fround(.49000000953674316));
  $14 = Math_fround($28 * Math_fround(.03500000014901161));
  $22 = $0 + 2982720 | 0;
  $24 = $0 + 2961216 | 0;
  $21 = $0;
  $23 = 1;
  label4 : while (1) {
   $8 = Math_fround($23 >>> 0);
   $6 = 0;
   $5 = 1;
   label3 : while (1) {
    $2 = $6 + $21 | 0;
    $3 = Math_fround($8 - HEAPF32[($2 + 2982980 | 0) >> 2]);
    $3 = $3 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $3;
    $7 = $3 > Math_fround(82.98999786376953) ? Math_fround(82.98999786376953) : $3;
    $9 = ~~$7;
    $16 = $9 << 8 | 0;
    $3 = Math_fround(Math_fround($5 >>> 0) - HEAPF32[($2 + 2961476 | 0) >> 2]);
    $3 = $3 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $3;
    $3 = $3 > Math_fround(62.9900016784668) ? Math_fround(62.9900016784668) : $3;
    $18 = ~~$3;
    $25 = $18 << 2 | 0;
    $4 = ($16 + $24 | 0) + $25 | 0;
    $12 = HEAPF32[($4 + 256 | 0) >> 2];
    $3 = Math_fround($3 - Math_fround($18 | 0));
    $19 = Math_fround(Math_fround(Math_fround(HEAPF32[($4 + 260 | 0) >> 2] - $12) * $3) + $12);
    $12 = HEAPF32[$4 >> 2];
    $12 = Math_fround(Math_fround(Math_fround(HEAPF32[($4 + 4 | 0) >> 2] - $12) * $3) + $12);
    $7 = Math_fround($7 - Math_fround($9 | 0));
    HEAPF32[($2 + 3004484 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($19 - $12) * $7) + $12) * Math_fround(.9300000071525574)) + $14);
    $4 = $25 + ($16 + $22 | 0) | 0;
    $12 = HEAPF32[($4 + 256 | 0) >> 2];
    $19 = Math_fround(Math_fround(Math_fround(HEAPF32[($4 + 260 | 0) >> 2] - $12) * $3) + $12);
    $12 = HEAPF32[$4 >> 2];
    $3 = Math_fround(Math_fround(Math_fround(HEAPF32[($4 + 4 | 0) >> 2] - $12) * $3) + $12);
    HEAPF32[($2 + 3025988 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($19 - $3) * $7) + $3) * Math_fround(.9300000071525574)) + Math_fround(HEAPF32[($2 + 3090500 | 0) >> 2] * Math_fround(.3799999952316284))) + Math_fround(.014000000432133675));
    $5 = $5 + 1 | 0;
    $6 = $6 + 4 | 0;
    if (($6 | 0) != (248 | 0)) {
     continue label3
    }
    break label3;
   };
   $21 = $21 + 256 | 0;
   $23 = $23 + 1 | 0;
   if (($23 | 0) != (83 | 0)) {
    continue label4
   }
   break label4;
  };
  $20 = Math_floor($1 * 10.0);
  $13 = $20 + -5.0;
  if ($13 <= $20) {
   $24 = $0 + 3025728 | 0;
   $25 = $17 + 196611 | 0;
   $21 = $17 + 65537 | 0;
   $22 = $17 + 983055 | 0;
   $18 = $17 + 458759 | 0;
   label8 : while (1) {
    $11 = Math_floor($13);
    $4 = ~~($11 + Math_floor($11 * 2.3283064365386963e-10) * -4294967296.0) >>> 0;
    $2 = $4 + $18 | 0;
    $6 = $2 + 1 | 0;
    $6 = Math_imul(($6 >>> 16 | 0) ^ $6 | 0, 2146121005);
    $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
    $2 = Math_imul($2 ^ ($2 >>> 16 | 0) | 0, 2146121005);
    $2 = Math_imul(($2 >>> 15 | 0) ^ $2 | 0, -2073254261);
    $7 = Math_fround(Math_fround((($2 >>> 16 | 0) ^ ($2 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
    $3 = Math_fround($13 - $11);
    $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
    $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
    $8 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
    $11 = $1 + (+Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $7) * $8) + $7) * .48 + $13) / -10.0;
    block1 : {
     if ($11 < -7.006492321624085e-46) {
      break block1
     }
     if ($11 > .5300000011920929) {
      break block1
     }
     $7 = Math_fround($11);
     $12 = Math_fround(Math_fround($7 * Math_fround(7.0)) + Math_fround(2.4000000953674316));
     $14 = Math_fround($12 + $12);
     $2 = $4 + $25 | 0;
     $6 = $2 + 1 | 0;
     $6 = Math_imul(($6 >>> 16 | 0) ^ $6 | 0, 2146121005);
     $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
     $2 = Math_imul($2 ^ ($2 >>> 16 | 0) | 0, 2146121005);
     $2 = Math_imul(($2 >>> 15 | 0) ^ $2 | 0, -2073254261);
     $3 = Math_fround(Math_fround((($2 >>> 16 | 0) ^ ($2 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
     $29 = Math_fround(Math_fround($7 * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $3) * $8) + $3) * Math_fround(39.0)) + Math_fround(85.0))) + Math_fround(3.0));
     $3 = Math_fround($14 + $29);
     $30 = $3 > Math_fround(83.0) ? Math_fround(83.0) : $3;
     $3 = Math_fround($29 - $14);
     $9 = ~~($3 < Math_fround(1.0) ? Math_fround(1.0) : $3);
     $3 = Math_fround($9 | 0);
     if (!($30 > $3)) {
      break block1
     }
     $2 = $4 + $22 | 0;
     $6 = $2 + 1 | 0;
     $6 = Math_imul(($6 >>> 16 | 0) ^ $6 | 0, 2146121005);
     $6 = Math_imul(($6 >>> 15 | 0) ^ $6 | 0, -2073254261);
     $2 = Math_imul($2 ^ ($2 >>> 16 | 0) | 0, 2146121005);
     $2 = Math_imul(($2 >>> 15 | 0) ^ $2 | 0, -2073254261);
     $15 = Math_fround(Math_fround((($2 >>> 16 | 0) ^ ($2 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
     $26 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($6 >>> 16 | 0) ^ ($6 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $15) * $8) + $15) > Math_fround(.5) ? Math_fround(1.0) : Math_fround(-1.0);
     $2 = $4 + $21 | 0;
     $4 = $2 + 1 | 0;
     $4 = Math_imul(($4 >>> 16 | 0) ^ $4 | 0, 2146121005);
     $4 = Math_imul(($4 >>> 15 | 0) ^ $4 | 0, -2073254261);
     $2 = Math_imul($2 ^ ($2 >>> 16 | 0) | 0, 2146121005);
     $2 = Math_imul(($2 >>> 15 | 0) ^ $2 | 0, -2073254261);
     $15 = Math_fround(Math_fround((($2 >>> 16 | 0) ^ ($2 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
     $15 = Math_fround(Math_fround(Math_fround($26 * $7) * Math_fround(8.0)) + Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($4 >>> 16 | 0) ^ ($4 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $15) * $8) + $15) * Math_fround(40.0)) + Math_fround(12.0)));
     $8 = Math_fround($14 + $15);
     $31 = $8 > Math_fround(63.0) ? Math_fround(63.0) : $8;
     $8 = Math_fround($15 - $14);
     $2 = ~~($8 < Math_fround(1.0) ? Math_fround(1.0) : $8);
     $19 = Math_fround($2 | 0);
     if (!($31 > $19)) {
      $2 = $9 + 1 | 0;
      label5 : while (1) {
       $3 = Math_fround($2 | 0);
       $2 = $2 + 1 | 0;
       if ($3 < $30) {
        continue label5
       }
       break label5;
      };
      break block1;
     }
     $8 = Math_fround($7 / Math_fround(.04500000178813934));
     $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
     $8 = $8 > Math_fround(1.0) ? Math_fround(1.0) : $8;
     $7 = Math_fround(Math_fround($7 + Math_fround(-.25999999046325684)) / Math_fround(.26999998092651367));
     $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
     $7 = $7 > Math_fround(1.0) ? Math_fround(1.0) : $7;
     $26 = Math_fround(Math_fround(Math_fround($26 * Math_fround(.9800000190734863)) * Math_fround(Math_fround($8 * $8) * Math_fround(Math_fround(3.0) - Math_fround($8 + $8)))) * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($7 * $7) * Math_fround(Math_fround(3.0) - Math_fround($7 + $7)))));
     $5 = (($9 << 8 | 0) + ($2 << 2 | 0) | 0) + $24 | 0;
     $16 = $2 + 1 | 0;
     label7 : while (1) {
      $3 = Math_fround(Math_fround($3 - $29) / $12);
      $8 = Math_fround(-$3);
      $14 = Math_fround($3 * $3);
      $2 = $5;
      $4 = $16;
      $3 = $19;
      label6 : while (1) {
       $6 = $2 - 21504 | 0;
       $3 = Math_fround(Math_fround($3 - $15) / $12);
       $7 = Math_fround(Math_fround(Math_fround($3 * $3) + $14) * Math_fround(256.0));
       $7 = Math_fround($26 * HEAPF32[((~~($7 > Math_fround(4096.0) ? Math_fround(4096.0) : $7) << 2 | 0) + $10 | 0) >> 2]);
       HEAPF32[$6 >> 2] = Math_fround(Math_fround($8 * $7) + HEAPF32[$6 >> 2]);
       HEAPF32[$2 >> 2] = Math_fround(Math_fround($3 * $7) + HEAPF32[$2 >> 2]);
       $2 = $2 + 4 | 0;
       $3 = Math_fround($4 | 0);
       $4 = $4 + 1 | 0;
       if ($3 < $31) {
        continue label6
       }
       break label6;
      };
      $5 = $5 + 256 | 0;
      $9 = $9 + 1 | 0;
      $3 = Math_fround($9 | 0);
      if ($3 < $30) {
       continue label7
      }
      break label7;
     };
    }
    $13 = $13 + 1.0;
    if ($20 >= $13) {
     continue label8
    }
    break label8;
   };
  }
  $9 = $0 + 2875200 | 0;
  $4 = 0;
  label9 : while (1) {
   $2 = $0 + $4 | 0;
   HEAPF32[($2 + 3004228 | 0) >> 2] = $28;
   HEAPF32[($2 + 3004232 | 0) >> 2] = $28;
   $16 = $2 + 3046724 | 0;
   $5 = HEAP32[$16 >> 2];
   $16 = HEAP32[($16 + 4 | 0) >> 2];
   $10 = $2 + 3046980 | 0;
   HEAP32[$10 >> 2] = $5;
   HEAP32[($10 + 4 | 0) >> 2] = $16;
   HEAPF32[($2 + 3025732 | 0) >> 2] = Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3111748 | 0) >> 2] + HEAPF32[($2 + 3112004 | 0) >> 2]) * Math_fround(1.600000023841858)) + Math_fround(.800000011920929));
   HEAPF32[($2 + 3025736 | 0) >> 2] = Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3111752 | 0) >> 2] + HEAPF32[($2 + 3112008 | 0) >> 2]) * Math_fround(1.600000023841858)) + Math_fround(.800000011920929));
   $4 = $4 + 8 | 0;
   if (($4 | 0) != (248 | 0)) {
    continue label9
   }
   break label9;
  };
  $10 = $0;
  $6 = 1;
  label11 : while (1) {
   $4 = 0;
   label10 : while (1) {
    $2 = $4 + $10 | 0;
    HEAPF32[($2 + 3068996 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3004488 | 0) >> 2] - HEAPF32[($2 + 3004480 | 0) >> 2]) + HEAPF32[($2 + 3026244 | 0) >> 2]) - HEAPF32[($2 + 3025732 | 0) >> 2]) * Math_fround(-.5));
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label10
    }
    break label10;
   };
   $10 = $10 + 256 | 0;
   $6 = $6 + 1 | 0;
   if (($6 | 0) != (83 | 0)) {
    continue label11
   }
   break label11;
  };
  $6 = 0;
  $10 = $0;
  $5 = 1;
  label13 : while (1) {
   $3 = HEAPF32[((($6 << 8 | 0) + $0 | 0) + 3047488 | 0) >> 2];
   $4 = 0;
   label12 : while (1) {
    $2 = $4 + $10 | 0;
    $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3068996 | 0) >> 2] + $3) + HEAPF32[($2 + 3047496 | 0) >> 2]) + HEAPF32[($2 + 3047236 | 0) >> 2]) + HEAPF32[($2 + 3047748 | 0) >> 2]) * Math_fround(.25));
    HEAPF32[($2 + 3047492 | 0) >> 2] = $3;
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label12
    }
    break label12;
   };
   $10 = $10 + 256 | 0;
   $6 = $6 + 1 | 0;
   $5 = $5 + 1 | 0;
   if (($5 | 0) != (83 | 0)) {
    continue label13
   }
   break label13;
  };
  $6 = 0;
  $10 = $0;
  $5 = 1;
  label15 : while (1) {
   $3 = HEAPF32[((($6 << 8 | 0) + $0 | 0) + 3047488 | 0) >> 2];
   $4 = 0;
   label14 : while (1) {
    $2 = $4 + $10 | 0;
    $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3068996 | 0) >> 2] + $3) + HEAPF32[($2 + 3047496 | 0) >> 2]) + HEAPF32[($2 + 3047236 | 0) >> 2]) + HEAPF32[($2 + 3047748 | 0) >> 2]) * Math_fround(.25));
    HEAPF32[($2 + 3047492 | 0) >> 2] = $3;
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label14
    }
    break label14;
   };
   $10 = $10 + 256 | 0;
   $6 = $6 + 1 | 0;
   $5 = $5 + 1 | 0;
   if (($5 | 0) != (83 | 0)) {
    continue label15
   }
   break label15;
  };
  $6 = 0;
  $10 = $0;
  $5 = 1;
  label17 : while (1) {
   $3 = HEAPF32[((($6 << 8 | 0) + $0 | 0) + 3047488 | 0) >> 2];
   $4 = 0;
   label16 : while (1) {
    $2 = $4 + $10 | 0;
    $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3068996 | 0) >> 2] + $3) + HEAPF32[($2 + 3047496 | 0) >> 2]) + HEAPF32[($2 + 3047236 | 0) >> 2]) + HEAPF32[($2 + 3047748 | 0) >> 2]) * Math_fround(.25));
    HEAPF32[($2 + 3047492 | 0) >> 2] = $3;
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label16
    }
    break label16;
   };
   $10 = $10 + 256 | 0;
   $6 = $6 + 1 | 0;
   $5 = $5 + 1 | 0;
   if (($5 | 0) != (83 | 0)) {
    continue label17
   }
   break label17;
  };
  $6 = 0;
  $10 = $0;
  $5 = 1;
  label19 : while (1) {
   $3 = HEAPF32[((($6 << 8 | 0) + $0 | 0) + 3047488 | 0) >> 2];
   $4 = 0;
   label18 : while (1) {
    $2 = $4 + $10 | 0;
    $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3068996 | 0) >> 2] + $3) + HEAPF32[($2 + 3047496 | 0) >> 2]) + HEAPF32[($2 + 3047236 | 0) >> 2]) + HEAPF32[($2 + 3047748 | 0) >> 2]) * Math_fround(.25));
    HEAPF32[($2 + 3047492 | 0) >> 2] = $3;
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label18
    }
    break label18;
   };
   $10 = $10 + 256 | 0;
   $6 = $6 + 1 | 0;
   $5 = $5 + 1 | 0;
   if (($5 | 0) != (83 | 0)) {
    continue label19
   }
   break label19;
  };
  $6 = 0;
  $10 = $0;
  $5 = 1;
  label21 : while (1) {
   $3 = HEAPF32[((($6 << 8 | 0) + $0 | 0) + 3047488 | 0) >> 2];
   $4 = 0;
   label20 : while (1) {
    $2 = $4 + $10 | 0;
    $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3068996 | 0) >> 2] + $3) + HEAPF32[($2 + 3047496 | 0) >> 2]) + HEAPF32[($2 + 3047236 | 0) >> 2]) + HEAPF32[($2 + 3047748 | 0) >> 2]) * Math_fround(.25));
    HEAPF32[($2 + 3047492 | 0) >> 2] = $3;
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label20
    }
    break label20;
   };
   $10 = $10 + 256 | 0;
   $6 = $6 + 1 | 0;
   $5 = $5 + 1 | 0;
   if (($5 | 0) != (83 | 0)) {
    continue label21
   }
   break label21;
  };
  $2 = HEAP32[($0 + 3176776 | 0) >> 2];
  $27 = 1 - $2 | 0;
  $21 = Math_imul($2, -43008) + $0 | 0;
  $24 = Math_imul($2, 43008) + $9 | 0;
  $23 = $24 + 21504 | 0;
  $22 = $0;
  $17 = 1;
  label23 : while (1) {
   $12 = Math_fround($17 >>> 0);
   $4 = 0;
   $5 = $17 >>> 0 > 3 >>> 0;
   $6 = 1;
   label22 : while (1) {
    $2 = $4 + $22 | 0;
    $9 = $2 + 2961476 | 0;
    $3 = Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3047496 | 0) >> 2] - HEAPF32[($2 + 3047488 | 0) >> 2]) * Math_fround(-.5)) + HEAPF32[($2 + 3004484 | 0) >> 2]);
    $3 = $3 < Math_fround(-2.799999952316284) ? Math_fround(-2.799999952316284) : $3;
    $3 = $3 > Math_fround(2.799999952316284) ? Math_fround(2.799999952316284) : $3;
    HEAPF32[$9 >> 2] = $3;
    $7 = Math_fround(Math_fround(Math_fround(HEAPF32[($2 + 3047748 | 0) >> 2] - HEAPF32[($2 + 3047236 | 0) >> 2]) * Math_fround(-.5)) + HEAPF32[($2 + 3025988 | 0) >> 2]);
    $7 = $7 < Math_fround(-.44999998807907104) ? Math_fround(-.44999998807907104) : $7;
    $7 = $7 > Math_fround(5.5) ? Math_fround(5.5) : $7;
    HEAPF32[($2 + 2982980 | 0) >> 2] = $7;
    $8 = Math_fround($12 + Math_fround($7 * Math_fround(-.9399999976158142)));
    $8 = $8 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $8;
    $8 = $8 > Math_fround(82.98999786376953) ? Math_fround(82.98999786376953) : $8;
    $16 = ~~$8;
    $14 = Math_fround($6 >>> 0);
    $3 = Math_fround(Math_fround($14 - $3) + Math_fround(-.13500000536441803));
    $3 = $3 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $3;
    $3 = $3 > Math_fround(62.9900016784668) ? Math_fround(62.9900016784668) : $3;
    $18 = ~~$3;
    $10 = (($16 << 8 | 0) + $24 | 0) + ($18 << 2 | 0) | 0;
    $15 = HEAPF32[($10 + 256 | 0) >> 2];
    $3 = Math_fround($3 - Math_fround($18 | 0));
    $19 = Math_fround(Math_fround(Math_fround(HEAPF32[($10 + 260 | 0) >> 2] - $15) * $3) + $15);
    $15 = HEAPF32[$10 >> 2];
    $3 = Math_fround(Math_fround(Math_fround(HEAPF32[($10 + 4 | 0) >> 2] - $15) * $3) + $15);
    $3 = Math_fround(Math_fround(Math_fround($19 - $3) * Math_fround($8 - Math_fround($16 | 0))) + $3);
    $7 = Math_fround(-$7);
    $16 = $0 + $4 | 0;
    if (!$5) {
     $8 = HEAPF32[($16 + 3111748 | 0) >> 2];
     $8 = $8 > Math_fround(1.2999999523162842) ? Math_fround(1.2999999523162842) : $8;
     $3 = $3 > $8 ? $3 : $8;
    }
    $18 = $4 + $21 | 0;
    $8 = Math_fround(Math_fround(Math_fround($3 * Math_fround(4.849999904632568)) + Math_fround(1.159999966621399)) * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(1.0) - ($3 > Math_fround(1.0) ? Math_fround(1.0) : $3)) * Math_fround(.7300000190734863)) + Math_fround(.27000001072883606)) * Math_fround(.019999999552965164)));
    $8 = $3 < $8 ? $3 : $8;
    HEAPF32[($18 + 2918468 | 0) >> 2] = Math_fround($3 - $8);
    $3 = Math_fround(Math_fround($7 * Math_fround(1.059999942779541)) + $12);
    $3 = $3 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $3;
    $3 = $3 > Math_fround(82.98999786376953) ? Math_fround(82.98999786376953) : $3;
    $25 = ~~$3;
    $7 = Math_fround(Math_fround($14 - HEAPF32[$9 >> 2]) + Math_fround(.13500000536441803));
    $7 = $7 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $7;
    $7 = $7 > Math_fround(62.9900016784668) ? Math_fround(62.9900016784668) : $7;
    $9 = ~~$7;
    $10 = (($25 << 8 | 0) + $23 | 0) + ($9 << 2 | 0) | 0;
    $14 = HEAPF32[($10 + 256 | 0) >> 2];
    $7 = Math_fround($7 - Math_fround($9 | 0));
    $19 = Math_fround(Math_fround(Math_fround(HEAPF32[($10 + 260 | 0) >> 2] - $14) * $7) + $14);
    $14 = HEAPF32[$10 >> 2];
    $7 = Math_fround(Math_fround(Math_fround(HEAPF32[($10 + 4 | 0) >> 2] - $14) * $7) + $14);
    $3 = Math_fround(Math_fround(Math_fround($19 - $7) * Math_fround($3 - Math_fround($25 | 0))) + $7);
    $7 = Math_fround($8 + Math_fround(0.0));
    if (!$5) {
     $8 = HEAPF32[($16 + 3112004 | 0) >> 2];
     $8 = $8 > Math_fround(1.2999999523162842) ? Math_fround(1.2999999523162842) : $8;
     $3 = $3 > $8 ? $3 : $8;
    }
    $8 = Math_fround(Math_fround(Math_fround($3 * Math_fround(4.849999904632568)) + Math_fround(1.159999966621399)) * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(1.0) - ($3 > Math_fround(1.0) ? Math_fround(1.0) : $3)) * Math_fround(.7300000190734863)) + Math_fround(.27000001072883606)) * Math_fround(.019999999552965164)));
    $8 = $3 < $8 ? $3 : $8;
    HEAPF32[($18 + 2939972 | 0) >> 2] = Math_fround($3 - $8);
    $2 = $2 + 3090500 | 0;
    $3 = Math_fround(Math_fround(HEAPF32[$2 >> 2] * Math_fround(.7900000214576721)) + Math_fround(Math_fround($7 + $8) * Math_fround(3.5)));
    HEAPF32[$2 >> 2] = $3 > Math_fround(1.5) ? Math_fround(1.5) : $3;
    $6 = $6 + 1 | 0;
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label22
    }
    break label22;
   };
   $22 = $22 + 256 | 0;
   $21 = $21 + 256 | 0;
   $17 = $17 + 1 | 0;
   if (($17 | 0) != (83 | 0)) {
    continue label23
   }
   break label23;
  };
  HEAP32[($0 + 3176776 | 0) >> 2] = $27;
 }

 function expose($0) {
  var $1 = Math_fround(0), $2 = Math_fround(0), $3 = 0, $4 = 0, $5 = 0, $6 = Math_fround(0), $7 = Math_fround(0), $8 = Math_fround(0), $9 = 0, $10 = Math_fround(0), $11 = Math_fround(0), $12 = 0, $13 = 0, $14 = 0, $15 = 0, $16 = Math_fround(0), $17 = Math_fround(0), $18 = Math_fround(0);
  $13 = Math_imul(HEAP32[($0 + 301576 | 0) >> 2], 43008) + $0 | 0;
  $14 = 0;
  $15 = $0;
  $10 = Math_fround(0.0);
  $16 = Math_fround(0.0);
  $12 = 1;
  label1 : while (1) {
   $2 = Math_fround(Math_fround($12 - 12 | 0 | 0) / Math_fround(34.0));
   $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
   $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
   $7 = Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2)));
   $8 = HEAPF32[((($14 << 8 | 0) + $0 | 0) + 258816 | 0) >> 2];
   $4 = 0;
   $5 = 1;
   label : while (1) {
    $9 = $4 + $13 | 0;
    $2 = Math_fround(HEAPF32[($9 + 260 | 0) >> 2] + HEAPF32[($9 + 21764 | 0) >> 2]);
    $1 = Math_fround($2 * Math_fround(1.7200000286102295));
    $2 = Math_fround(Math_fround($2 + Math_fround(-.029999999329447746)) / Math_fround(.5100000500679016));
    $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
    $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
    $2 = Math_fround(($1 > Math_fround(1.5499999523162842) ? Math_fround(1.5499999523162842) : $1) * Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2))));
    $3 = $4 + $15 | 0;
    $1 = HEAPF32[($3 + 237056 | 0) >> 2];
    $6 = HEAPF32[($3 + 237064 | 0) >> 2];
    $1 = Math_fround(Math_fround(Math_fround(($1 < $6 ? $1 : $6) * Math_fround(.2199999988079071)) + HEAPF32[($3 + 237060 | 0) >> 2]) * Math_fround(1.0549999475479126));
    $11 = $1;
    $1 = Math_fround(Math_fround($2 + Math_fround(-.4399999976158142)) / Math_fround(.5600000023841858));
    $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
    $1 = $1 > Math_fround(1.0) ? Math_fround(1.0) : $1;
    $1 = Math_fround($11 + Math_fround(Math_fround(Math_fround($1 * $1) * Math_fround(Math_fround(3.0) - Math_fround($1 + $1))) * Math_fround(.33000001311302185)));
    $2 = Math_fround(Math_fround(Math_fround(($1 > $2 ? $2 : $1) - $2) * $7) + $2);
    HEAPF32[($3 + 237316 | 0) >> 2] = $2;
    $1 = Math_fround(Math_fround($2 + Math_fround(-.012000000104308128)) / Math_fround(.14800000190734863));
    $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
    $1 = $1 > Math_fround(1.0) ? Math_fround(1.0) : $1;
    $8 = Math_fround(Math_fround($8 + Math_fround(1.0)) * Math_fround(Math_fround($1 * $1) * Math_fround(Math_fround(3.0) - Math_fround($1 + $1))));
    HEAPF32[($3 + 258820 | 0) >> 2] = $8;
    $10 = Math_fround($10 + $2);
    $16 = Math_fround(Math_fround(Math_fround($5 >>> 0) * $2) + $16);
    $5 = $5 + 1 | 0;
    $4 = $4 + 4 | 0;
    if (($4 | 0) != (248 | 0)) {
     continue label
    }
    break label;
   };
   $15 = $15 + 256 | 0;
   $13 = $13 + 256 | 0;
   $14 = $14 + 1 | 0;
   $12 = $12 + 1 | 0;
   if (($12 | 0) != (83 | 0)) {
    continue label1
   }
   break label1;
  };
  $9 = $0 + 258296 | 0;
  $5 = 82;
  label3 : while (1) {
   $2 = Math_fround(Math_fround(Math_fround($5 >>> 0) + Math_fround(-10.0)) / Math_fround(21.0));
   $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
   $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
   $17 = Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2)));
   $4 = 63;
   $3 = $9;
   $2 = Math_fround(0.0);
   label2 : while (1) {
    $1 = HEAPF32[($3 + 43264 | 0) >> 2];
    $11 = Math_fround(($1 > Math_fround(18.0) ? Math_fround(18.0) : $1) + Math_fround(1.0));
    $8 = HEAPF32[$3 >> 2];
    $1 = Math_fround(Math_fround($8 + Math_fround(-.012000000104308128)) / Math_fround(.14800000190734863));
    $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
    $1 = $1 > Math_fround(1.0) ? Math_fround(1.0) : $1;
    $6 = Math_fround(Math_fround($1 * $1) * Math_fround(Math_fround(3.0) - Math_fround($1 + $1)));
    $7 = Math_fround($11 * $6);
    HEAPF32[($3 + 43008 | 0) >> 2] = $7;
    $1 = HEAPF32[($3 + 21504 | 0) >> 2];
    $2 = Math_fround(Math_fround($2 + Math_fround(1.0)) * $6);
    $18 = $1 < $2 ? $1 : $2;
    $1 = Math_fround(Math_fround($1 + $2) * Math_fround(.5));
    $11 = $1;
    $1 = Math_fround($1 * Math_fround(2.5999999046325684));
    $1 = $1 < Math_fround(4.0) ? Math_fround(4.0) : $1;
    $1 = Math_fround($7 / ($1 > Math_fround(16.0) ? Math_fround(16.0) : $1));
    $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
    $1 = $1 > Math_fround(1.0) ? Math_fround(1.0) : $1;
    $6 = Math_fround($17 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($1 * $1) * Math_fround(Math_fround(3.0) - Math_fround($1 + $1)))));
    $1 = Math_fround(Math_fround($11 * $6) * Math_fround(.9700000286102295));
    $7 = Math_fround($1 + Math_fround(-.800000011920929));
    $1 = Math_fround(Math_fround($18 - $7) / Math_fround(Math_fround($1 + Math_fround(.800000011920929)) - $7));
    $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
    $1 = $1 > Math_fround(1.0) ? Math_fround(1.0) : $1;
    HEAPF32[$3 >> 2] = Math_fround($8 * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($1 * $1) * Math_fround(Math_fround(3.0) - Math_fround($1 + $1))) + Math_fround(-1.0)) * $6) + Math_fround(1.0)));
    $3 = $3 - 4 | 0;
    $4 = $4 - 1 | 0;
    if ($4 >>> 0 > 1 >>> 0) {
     continue label2
    }
    break label2;
   };
   $9 = $9 - 256 | 0;
   $3 = $5 >>> 0 > 1 >>> 0;
   $5 = $5 - 1 | 0;
   if ($3) {
    continue label3
   }
   break label3;
  };
  HEAPF32[($0 + 301572 | 0) >> 2] = Math_fround(Math_fround(Math_fround($16 / ($10 < Math_fround(1.0) ? Math_fround(1.0) : $10)) * Math_fround(.015625)) + Math_fround(-.5));
  $2 = Math_fround($10 / Math_fround(365.0));
  $2 = $2 < Math_fround(.3499999940395355) ? Math_fround(.3499999940395355) : $2;
  HEAPF32[($0 + 301568 | 0) >> 2] = $2 > Math_fround(1.4500000476837158) ? Math_fround(1.4500000476837158) : $2;
 }

 function stamp($0, $1, $2, $3, $4, $5, $6, $7) {
  var $8 = Math_fround(0), $9 = Math_fround(0), $10 = Math_fround(0), $11 = Math_fround(0), $12 = 0, $13 = 0, $14 = Math_fround(0), $15 = 0, $16 = 0, $17 = 0, $18 = 0, $19 = 0, $20 = Math_fround(0), $21 = 0, $22 = Math_fround(0), $23 = 0, $24 = Math_fround(0), $25 = Math_fround(0), $26 = Math_fround(0), $27 = Math_fround(0), $28 = Math_fround(0), $29 = 0, $30 = 0, $31 = 0, $32 = Math_fround(0), $33 = Math_fround(0), $34 = Math_fround(0), $35 = 0, $36 = Math_fround(0);
  $18 = ~~HEAPF32[($1 + 1588 | 0) >> 2];
  $11 = Math_fround($18 | 0);
  $19 = ~~HEAPF32[($1 + 1592 | 0) >> 2];
  $10 = Math_fround($19 | 0);
  $8 = Math_fround(Math_fround($4 * ($11 > $10 ? $11 : $10)) * Math_fround(.6200000047683716));
  $9 = Math_fround($3 + $8);
  $26 = $9 > Math_fround(432.0) ? Math_fround(432.0) : $9;
  $15 = HEAP32[($0 + 2761416 | 0) >> 2];
  $9 = Math_fround($3 - $8);
  $21 = (($15 + ~~($9 < Math_fround(0.0) ? Math_fround(0.0) : $9) | 0) - 1 | 0) & (0 - $15 | 0) | 0;
  $9 = Math_fround($21 | 0);
  if ($26 > $9) {
   $22 = Math_fround($2 + $8);
   $27 = $22 > Math_fround(768.0) ? Math_fround(768.0) : $22;
   $8 = Math_fround($2 - $8);
   $29 = ~~($8 < Math_fround(0.0) ? Math_fround(0.0) : $8) - 1 | 0;
   $30 = $0 + 1327104 | 0;
   $31 = $0 + 2687796 | 0;
   $24 = Math_fround($19 - 1 | 0 | 0);
   $25 = Math_fround($18 - 1 | 0 | 0);
   $32 = Math_fround(-$6);
   $33 = Math_fround($10 * Math_fround(.5));
   $34 = Math_fround($11 * Math_fround(.5049999952316284));
   label1 : while (1) {
    $19 = ($15 + $29 | 0) & (0 - $15 | 0) | 0;
    $8 = Math_fround($19 | 0);
    if ($27 > $8) {
     $35 = Math_imul($21, 3072) + $30 | 0;
     $22 = Math_fround(Math_fround($9 - $3) / $4);
     label : while (1) {
      $9 = Math_fround(Math_fround($8 - $2) / $4);
      $8 = Math_fround(Math_fround($22 * $5) + Math_fround($33 + Math_fround($9 * $32)));
      $13 = HEAP32[($1 + 20 | 0) >> 2] + $31 | 0;
      block5 : {
       block4 : {
        block3 : {
         block2 : {
          $9 = Math_fround(Math_fround($22 * $6) + Math_fround($34 + Math_fround($5 * $9)));
          if ($9 < Math_fround(0.0)) {
           break block2
          }
          if ($8 < Math_fround(0.0)) {
           break block2
          }
          if ($9 >= $25) {
           break block2
          }
          if ($8 >= $24) {
           break block2
          }
          $17 = ~~$9;
          $16 = ~~$8;
          $12 = $17 + (Math_imul($18, $16) + $13 | 0) | 0;
          $23 = $18 + $12 | 0;
          $11 = Math_fround(HEAPU8[$23 >> 0] >>> 0);
          $10 = Math_fround($9 - Math_fround($17 | 0));
          $14 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($23 + 1 | 0) >> 0] >>> 0) - $11) * $10) + $11);
          $11 = Math_fround(HEAPU8[$12 >> 0] >>> 0);
          $11 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($12 + 1 | 0) >> 0] >>> 0) - $11) * $10) + $11);
          $11 = Math_fround(Math_fround(Math_fround(Math_fround($14 - $11) * Math_fround($8 - Math_fround($16 | 0))) + $11) / Math_fround(255.0));
          if ($7) {
           break block3
          }
          $13 = -13753545;
          if ($11 > Math_fround(.009999999776482582)) {
           break block4
          }
          break block5;
         }
         $11 = Math_fround(0.0);
         if (!$7) {
          break block5
         }
        }
        $28 = Math_fround(0.0);
        $14 = Math_fround($9 + Math_fround(-1.149999976158142));
        $10 = Math_fround(0.0);
        block6 : {
         if ($14 < Math_fround(0.0)) {
          break block6
         }
         $20 = Math_fround($8 + Math_fround(-.9100000262260437));
         $10 = Math_fround(0.0);
         if ($20 < Math_fround(0.0)) {
          break block6
         }
         $10 = Math_fround(0.0);
         if ($14 >= $25) {
          break block6
         }
         $10 = Math_fround(0.0);
         if ($24 <= $20) {
          break block6
         }
         $17 = ~~$14;
         $16 = ~~$20;
         $12 = $17 + (Math_imul($18, $16) + $13 | 0) | 0;
         $23 = $18 + $12 | 0;
         $10 = Math_fround(HEAPU8[$23 >> 0] >>> 0);
         $14 = Math_fround($14 - Math_fround($17 | 0));
         $36 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($23 + 1 | 0) >> 0] >>> 0) - $10) * $14) + $10);
         $10 = Math_fround(HEAPU8[$12 >> 0] >>> 0);
         $10 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($12 + 1 | 0) >> 0] >>> 0) - $10) * $14) + $10);
         $10 = Math_fround(Math_fround(Math_fround(Math_fround($36 - $10) * Math_fround($20 - Math_fround($16 | 0))) + $10) / Math_fround(255.0));
        }
        $9 = Math_fround($9 + Math_fround(1.149999976158142));
        block7 : {
         if ($9 < Math_fround(0.0)) {
          break block7
         }
         $8 = Math_fround($8 + Math_fround(.9100000262260437));
         if ($8 < Math_fround(0.0)) {
          break block7
         }
         if ($9 >= $25) {
          break block7
         }
         if ($8 >= $24) {
          break block7
         }
         $16 = ~~$9;
         $12 = ~~$8;
         $13 = $16 + (Math_imul($18, $12) + $13 | 0) | 0;
         $17 = $18 + $13 | 0;
         $14 = Math_fround(HEAPU8[$17 >> 0] >>> 0);
         $9 = Math_fround($9 - Math_fround($16 | 0));
         $20 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($17 + 1 | 0) >> 0] >>> 0) - $14) * $9) + $14);
         $14 = Math_fround(HEAPU8[$13 >> 0] >>> 0);
         $9 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($13 + 1 | 0) >> 0] >>> 0) - $14) * $9) + $14);
         $28 = Math_fround(Math_fround(Math_fround(Math_fround($20 - $9) * Math_fround($8 - Math_fround($12 | 0))) + $9) / Math_fround(255.0));
        }
        $8 = Math_fround(Math_fround($11 * Math_fround(.46000000834465027)) + Math_fround(Math_fround($10 + $28) * Math_fround(.27000001072883606)));
        if (!($8 > Math_fround(.009999999776482582))) {
         break block5
        }
        $11 = Math_fround($8 * Math_fround(.7300000190734863));
        $13 = -13622463;
       }
       $15 = ($19 << 2 | 0) + $35 | 0;
       $17 = $15;
       $15 = HEAP32[$15 >> 2];
       $12 = ($15 >>> 8 | 0) & 255 | 0;
       $8 = Math_fround(Math_fround(Math_fround(35 - $12 | 0 | 0) * $11) + Math_fround($12 >>> 0));
       $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
       $16 = ~~($8 > Math_fround(255.0) ? Math_fround(255.0) : $8) >>> 0 << 8 | 0;
       $12 = $15 & 255 | 0;
       $8 = Math_fround(Math_fround(Math_fround(($13 & 119 | 0) - $12 | 0 | 0) * $11) + Math_fround($12 >>> 0));
       $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
       $12 = $16 | ~~($8 > Math_fround(255.0) ? Math_fround(255.0) : $8) >>> 0 | 0;
       $16 = ($13 >>> 16 | 0) & 62 | 0;
       $13 = ($15 >>> 16 | 0) & 255 | 0;
       $8 = Math_fround(Math_fround(Math_fround($16 - $13 | 0 | 0) * $11) + Math_fround($13 >>> 0));
       $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
       HEAP32[$17 >> 2] = $12 | (~~($8 > Math_fround(255.0) ? Math_fround(255.0) : $8) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $15 = HEAP32[($0 + 2761416 | 0) >> 2];
      }
      $19 = $15 + $19 | 0;
      $8 = Math_fround($19 | 0);
      if ($8 < $27) {
       continue label
      }
      break label;
     };
    }
    $21 = $15 + $21 | 0;
    $9 = Math_fround($21 | 0);
    if ($9 < $26) {
     continue label1
    }
    break label1;
   };
  }
 }

 function sampleReflection($0, $1, $2) {
  var $3 = 0, $4 = 0, $5 = 0, $6 = 0, $7 = 0, $8 = Math_fround(0), $9 = Math_fround(0), $10 = 0;
  $3 = HEAP32[($0 + 2761416 | 0) >> 2];
  if (($3 | 0) == (1 | 0)) {
   return sample($0 + 1327104 | 0, $1, $2)
  }
  $8 = Math_fround(Math_fround((432 | 0) / ($3 | 0) | 0 | 0) + Math_fround(-1.0010000467300415));
  $9 = Math_fround($3 | 0);
  $2 = Math_fround($2 / $9);
  $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
  $8 = $2 > $8 ? $8 : $2;
  $10 = ~~$8;
  $2 = Math_fround(Math_fround((768 | 0) / ($3 | 0) | 0 | 0) + Math_fround(-1.0010000467300415));
  $1 = Math_fround($1 / $9);
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $2 = $1 > $2 ? $2 : $1;
  $4 = ~~$2;
  $0 = ((Math_imul($3, Math_imul($10, 768) + $4 | 0) << 2 | 0) + $0 | 0) + 1327104 | 0;
  $5 = HEAP32[($0 + Math_imul($3, 3076) | 0) >> 2];
  $7 = HEAP32[(Math_imul($3, 3072) + $0 | 0) >> 2];
  $6 = ($7 >>> 16 | 0) & 255 | 0;
  $2 = Math_fround($2 - Math_fround($4 | 0));
  $1 = Math_fround(Math_fround(Math_fround((($5 >>> 16 | 0) & 255 | 0) - $6 | 0 | 0) * $2) + Math_fround($6 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $6 = ~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0 << 16 | 0;
  $4 = ($7 >>> 8 | 0) & 255 | 0;
  $1 = Math_fround(Math_fround(Math_fround((($5 >>> 8 | 0) & 255 | 0) - $4 | 0 | 0) * $2) + Math_fround($4 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $4 = $6 | (~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0 << 8 | 0) | 0;
  $6 = $5 & 255 | 0;
  $5 = $7 & 255 | 0;
  $1 = Math_fround(Math_fround(Math_fround($6 - $5 | 0 | 0) * $2) + Math_fround($5 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $5 = ~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0;
  $7 = $4 | $5 | 0;
  $3 = HEAP32[(($3 << 2 | 0) + $0 | 0) >> 2];
  $0 = HEAP32[$0 >> 2];
  $4 = ($0 >>> 16 | 0) & 255 | 0;
  $1 = Math_fround(Math_fround(Math_fround((($3 >>> 16 | 0) & 255 | 0) - $4 | 0 | 0) * $2) + Math_fround($4 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $6 = ~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0 << 16 | 0;
  $4 = ($0 >>> 8 | 0) & 255 | 0;
  $1 = Math_fround(Math_fround(Math_fround((($3 >>> 8 | 0) & 255 | 0) - $4 | 0 | 0) * $2) + Math_fround($4 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $4 = $3 & 255 | 0;
  $3 = $0 & 255 | 0;
  $2 = Math_fround(Math_fround(Math_fround($4 - $3 | 0 | 0) * $2) + Math_fround($3 >>> 0));
  $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
  $3 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0;
  $0 = $6 | (~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0 << 8 | 0) | 0 | $3 | 0;
  $4 = ($0 >>> 8 | 0) & 255 | 0;
  $2 = Math_fround($8 - Math_fround($10 | 0));
  $1 = Math_fround(Math_fround(Math_fround((($7 >>> 8 | 0) & 255 | 0) - $4 | 0 | 0) * $2) + Math_fround($4 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $4 = ~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0 << 8 | 0;
  $3 = $3 & 255 | 0;
  $1 = Math_fround(Math_fround(Math_fround(($5 & 255 | 0) - $3 | 0 | 0) * $2) + Math_fround($3 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $3 = ($0 >>> 16 | 0) & 255 | 0;
  $2 = Math_fround(Math_fround(Math_fround((($7 >>> 16 | 0) & 255 | 0) - $3 | 0 | 0) * $2) + Math_fround($3 >>> 0));
  $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
  return $4 | ~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0 | 0 | (~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
 }

 function fl_draw_sampled($0, $1, $2) {
  $0 = $0 | 0;
  $1 = +$1;
  $2 = $2 | 0;
  var $3 = 0, $4 = 0, $5 = 0, $6 = 0, $7 = 0, $8 = 0;
  HEAP32[($0 + 2761416 | 0) >> 2] = ($2 | 0) == (8 | 0) ? $2 : ($2 | 0) == (2 | 0) ? $2 : ($2 | 0) != (4 | 0) ? 1 : $2;
  $5 = fl_draw($0, $1);
  if ((HEAP32[($0 + 2761416 | 0) >> 2] | 0) >= (2 | 0)) {
   $3 = 0;
   $6 = 0;
   label1 : while (1) {
    $2 = ($6 << 2 | 0) + $5 | 0;
    $8 = Math_imul($3, 3072) + $5 | 0;
    $4 = 0;
    label : while (1) {
     HEAP32[$2 >> 2] = HEAP32[(($4 << 2 | 0) + $8 | 0) >> 2];
     $2 = $2 + 4 | 0;
     $6 = $6 + 1 | 0;
     $7 = HEAP32[($0 + 2761416 | 0) >> 2];
     $4 = $4 + $7 | 0;
     if (($4 | 0) < (768 | 0)) {
      continue label
     }
     break label;
    };
    $3 = $3 + $7 | 0;
    if (($3 | 0) < (432 | 0)) {
     continue label1
    }
    break label1;
   };
  }
  HEAP32[($0 + 2761416 | 0) >> 2] = 1;
  return $5 | 0;
 }

 function sample($0, $1, $2) {
  var $3 = Math_fround(0), $4 = 0, $5 = 0, $6 = 0, $7 = 0, $8 = 0, $9 = 0;
  $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
  $2 = $2 > Math_fround(430.9989929199219) ? Math_fround(430.9989929199219) : $2;
  $8 = ~~$2;
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $1 = $1 > Math_fround(766.9990234375) ? Math_fround(766.9990234375) : $1;
  $6 = ~~$1;
  $0 = (Math_imul($8, 3072) + $0 | 0) + ($6 << 2 | 0) | 0;
  $5 = HEAP32[($0 + 3076 | 0) >> 2];
  $7 = HEAP32[($0 + 3072 | 0) >> 2];
  $4 = ($7 >>> 16 | 0) & 255 | 0;
  $1 = Math_fround($1 - Math_fround($6 | 0));
  $3 = Math_fround(Math_fround(Math_fround((($5 >>> 16 | 0) & 255 | 0) - $4 | 0 | 0) * $1) + Math_fround($4 >>> 0));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $4 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0;
  $6 = ($7 >>> 8 | 0) & 255 | 0;
  $3 = Math_fround(Math_fround(Math_fround((($5 >>> 8 | 0) & 255 | 0) - $6 | 0 | 0) * $1) + Math_fround($6 >>> 0));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $4 = $4 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0) | 0;
  $6 = $5 & 255 | 0;
  $5 = $7 & 255 | 0;
  $3 = Math_fround(Math_fround(Math_fround($6 - $5 | 0 | 0) * $1) + Math_fround($5 >>> 0));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $7 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
  $6 = $4 | $7 | 0;
  $5 = HEAP32[($0 + 4 | 0) >> 2];
  $0 = HEAP32[$0 >> 2];
  $4 = ($0 >>> 16 | 0) & 255 | 0;
  $3 = Math_fround(Math_fround(Math_fround((($5 >>> 16 | 0) & 255 | 0) - $4 | 0 | 0) * $1) + Math_fround($4 >>> 0));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $9 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0;
  $4 = ($0 >>> 8 | 0) & 255 | 0;
  $3 = Math_fround(Math_fround(Math_fround((($5 >>> 8 | 0) & 255 | 0) - $4 | 0 | 0) * $1) + Math_fround($4 >>> 0));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $0 = $0 & 255 | 0;
  $1 = Math_fround(Math_fround(Math_fround(($5 & 255 | 0) - $0 | 0 | 0) * $1) + Math_fround($0 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  $0 = ~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0;
  $5 = $9 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0) | 0 | $0 | 0;
  $4 = ($5 >>> 8 | 0) & 255 | 0;
  $1 = Math_fround($2 - Math_fround($8 | 0));
  $2 = Math_fround(Math_fround(Math_fround((($6 >>> 8 | 0) & 255 | 0) - $4 | 0 | 0) * $1) + Math_fround($4 >>> 0));
  $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
  $4 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 8 | 0;
  $0 = $0 & 255 | 0;
  $2 = Math_fround(Math_fround(Math_fround(($7 & 255 | 0) - $0 | 0 | 0) * $1) + Math_fround($0 >>> 0));
  $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
  $0 = ($5 >>> 16 | 0) & 255 | 0;
  $1 = Math_fround(Math_fround(Math_fround((($6 >>> 16 | 0) & 255 | 0) - $0 | 0 | 0) * $1) + Math_fround($0 >>> 0));
  $1 = $1 < Math_fround(0.0) ? Math_fround(0.0) : $1;
  return $4 | ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 | 0 | (~~($1 > Math_fround(255.0) ? Math_fround(255.0) : $1) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
 }

 bufferView = HEAPU8;
 initActiveSegments(imports);
 function __wasm_memory_size() {
  return buffer.byteLength / 65536 | 0;
 }

 function __wasm_memory_grow(pagesToAdd) {
  pagesToAdd = pagesToAdd | 0;
  var oldPages = __wasm_memory_size() | 0;
  var newPages = oldPages + pagesToAdd | 0;
  if ((oldPages < newPages) && (newPages < 65536)) {
   var newBuffer = new ArrayBuffer(Math_imul(newPages, 65536));
   var newHEAP8 = new Int8Array(newBuffer);
   newHEAP8.set(HEAP8);
   HEAP8 = new Int8Array(newBuffer);
   HEAP16 = new Int16Array(newBuffer);
   HEAP32 = new Int32Array(newBuffer);
   HEAPU8 = new Uint8Array(newBuffer);
   HEAPU16 = new Uint16Array(newBuffer);
   HEAPU32 = new Uint32Array(newBuffer);
   HEAPF32 = new Float32Array(newBuffer);
   HEAPF64 = new Float64Array(newBuffer);
   buffer = newBuffer;
   bufferView = HEAPU8;
  }
  return oldPages;
 }

 return {
  "memory": Object.create(Object.prototype, {
   "grow": {
    "value": __wasm_memory_grow
   },
   "buffer": {
    "get": function () {
     return buffer;
    }

   }
  }),
  "fl_instance": fl_instance,
  "fl_plate": fl_plate,
  "fl_parameters": fl_parameters,
  "fl_mask": fl_mask,
  "fl_configure": fl_configure,
  "fl_add": fl_add,
  "fl_draw": fl_draw,
  "fl_draw_sampled": fl_draw_sampled
 };
}
var module, triedModule = false;
return function () {
 var imports = {env: {sinf: Math.sin, cosf: Math.cos, expf: Math.exp, logf: Math.log}};
 if (!triedModule) {
  triedModule = true;
  if (typeof WebAssembly !== 'undefined') try {
   var data = new Uint8Array(35627);
   base64DecodeToExistingUint8Array(data, 0, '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AAD/////AL4CBG5hbWUADw5maXJlbGlnaHQud2FzbQGFAhwABGV4cGYBBGxvZ2YCBHNpbmYDBGNvc2YEC2ZsX2luc3RhbmNlBQhmbF9wbGF0ZQYNZmxfcGFyYW1ldGVycwcHZmxfbWFzawgMZmxfY29uZmlndXJlCQZmbF9hZGQKB2ZsX2RyYXcLB2FkdmFuY2UMCmlsbHVtaW5hdGUNBWZsYW1lDgZzcGFya3MPBmN1dG91dBAFZ2xhc3MRBXdhdGVyEghkaXNwbGFjZRMFZ2xpbnQUCGNvbnRvdXJzFQd3b29kY3V0FgRzdGVwFwZleHBvc2UYBXN0YW1wGRBzYW1wbGVSZWZsZWN0aW9uGg9mbF9kcmF3X3NhbXBsZWQbBnNhbXBsZQcSAQAPX19zdGFja19wb2ludGVyCQoBAAcucm9kYXRhAC8JcHJvZHVjZXJzAQxwcm9jZXNzZWQtYnkBDkhvbWVicmV3IGNsYW5nBjIyLjEuOACUAQ90YXJnZXRfZmVhdHVyZXMIKwtidWxrLW1lbW9yeSsPYnVsay1tZW1vcnktb3B0KxZjYWxsLWluZGlyZWN0LW92ZXJsb25nKwptdWx0aXZhbHVlKw9tdXRhYmxlLWdsb2JhbHMrE25vbnRyYXBwaW5nLWZwdG9pbnQrD3JlZmVyZW5jZS10eXBlcysIc2lnbi1leHQ=');
   module = new WebAssembly.Module(data);
  } catch (e) {}
 }
 if (module) try { return new WebAssembly.Instance(module, imports).exports; } catch (e) {}
 return asmFunc(imports);
};
}());

// Adapt sender-authored scene JSON to the native / browser compositor's passes.
var PortageFirelight = (function () {
  'use strict';
  var width = 768, height = 432, fps = 24;
  function check(condition) { if (!condition) throw Error('Invalid firelight scene'); }
  function vector(values, size) {
    check(Array.isArray(values) && values.length === size && values.every(function(value) {
      return typeof value === 'number' && isFinite(value) && Math.abs(value) <= 1024;
    }));
    return values;
  }
  function plan(scene) {
    try {
      check(scene.version === 2 && typeof scene.seed === 'number' && scene.seed % 1 === 0 &&
        scene.seed >= 0 && scene.seed <= 65535 && typeof scene.exposure === 'number' &&
        scene.exposure >= .25 && scene.exposure <= 1.5 &&
        Array.isArray(scene.effects) && scene.effects.length > 0 && scene.effects.length <= 16);
      var commands = scene.effects.map(function(op) {
        var args, kind, mask = '';
        switch(op.kind) {
          case 'light': case 'embers':
            kind = op.kind === 'light' ? 0 : 1;
            args = vector(op.area,4).concat(vector(op.color,3)); break;
          case 'flame': kind = 2; args = vector(op.lip,2); break;
          case 'sparks':
            kind = 3; args = vector(op.area,4).concat(vector([op.count],1));
            if (op.radius !== undefined) args = args.concat(vector([op.radius],1));
            break;
          case 'cutout':
            kind = 4;
            args = vector(op.center,2).concat(vector(op.light,2),vector(op.scale,2),vector(op.maskSize,2));
            check(typeof op.mask === 'string' && op.mask.length <= 16000);
            mask = op.mask; break;
          case 'glass': kind = 5; args = vector(op.area,4).concat(vector([op.floor],1)); break;
          case 'water':
            kind = 6; args = vector(op.center,2).slice();
            check(Array.isArray(op.shore) && op.shore.length >= 2 && op.shore.length <= 32);
            op.shore.forEach(function(point) { args.push.apply(args,vector(point,2)); });
            break;
          case 'displace':
            check(op.motion === 'breath' || op.motion === 'twitch');
            kind = op.motion === 'breath' ? 7 : 8;
            args = vector(op.area,4).concat(vector(op.travel,2)); break;
          case 'glint': kind = 9; args = vector(op.area,4); break;
          case 'contours': kind = 10; args = vector(op.area,4); break;
          case 'woodcut':
            kind = 11;
            check(Array.isArray(op.inks) && op.inks.length === 3);
            check(Array.isArray(op.tongues) && op.tongues.length >= 1 && op.tongues.length <= 10);
            args = [];
            op.inks.forEach(function(ink) { args.push.apply(args,vector(ink,3)); });
            op.tongues.forEach(function(tongue) {
              args.push.apply(args,vector(tongue.root,2));
              args.push.apply(args,vector([tongue.height,tongue.width,tongue.lean,tongue.phase],4));
            });
            break;
          default: return check(false);
        }
        return {kind:kind, args:args, mask:mask};
      });
      return {commands:commands, burner:scene.burner ? vector(scene.burner,4) : [], seed:scene.seed, exposure:scene.exposure};
    } catch (e) { return null; }
  }
  function bytes(s, limit) {
    check(typeof s === 'string' && s.length > 0 && s.length <= limit && s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s));
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', lookup = new Uint8Array(128);
    for (var i = 0; i < 64; i++) lookup[alphabet.charCodeAt(i)] = i;
    var n = s.indexOf('='); if (n < 0) n = s.length;
    var out = new Uint8Array(n*6 >> 3), bits = 0, word = 0, at = 0;
    for (i = 0; i < n; i++) {
      word = word << 6 | lookup[s.charCodeAt(i)]; bits += 6;
      if (bits >= 8) { bits -= 8; out[at++] = word >> bits; }
    }
    return out;
  }
  function create(scene) {
    try {
      var layout = plan(scene); check(layout);
      var plate = PortageFireplaceJPEG(bytes(scene.artwork, 128*1024),width,height);
      var core = PortageFirelightCore(), state = core.fl_instance(), memory = core.memory.buffer;
      var backdrop = new Uint32Array(memory,core.fl_plate(state),width*height);
      backdrop.set(plate);
      var args = new Float32Array(memory,core.fl_parameters(state),72);
      args.set(layout.burner);
      check(core.fl_configure(state,layout.seed,layout.exposure,layout.burner.length ? 1 : 0));
      layout.commands.forEach(function(command) {
        args.set(command.args);
        var runs = command.mask ? bytes(command.mask,16000) : new Uint8Array(0);
        new Uint8Array(memory,core.fl_mask(state),16000).set(runs);
        check(core.fl_add(state,command.kind,command.args.length,runs.length));
      });
      var views = {};
      return {width:width,height:height,fps:fps,period:fps*16,score:scene.score,plate:backdrop,draw:function(frame, stride) {
        stride = stride === 2 || stride === 4 || stride === 8 ? stride : 1;
        var address = stride === 1 ? core.fl_draw(state,Math.floor(frame)) : core.fl_draw_sampled(state,Math.floor(frame),stride);
        if (!views[stride]) views[stride] = new Uint32Array(memory,address,width*height/(stride*stride));
        return views[stride];
      }};
    } catch (e) { return null; }
  }
  return {create:create,plan:plan};
}());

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
    if (scene && scene.version === 2) return typeof PortageFirelight === 'undefined' ? null : PortageFirelight.create(scene);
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
    return {draw:draw, pixels:pixels, score:scene.score, width:width, height:height, fps:fps, period:period};
  }
  return {create:create, surface:surface, width:width, height:height, fps:fps, period:period};
}());
