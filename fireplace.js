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
  base64DecodeToExistingUint8Array(bufferView, 65536, "BwAAAAcAAAACAAAA/////wgAAAAFAAAA/////wYAAAAGAAAABAAAAAQAAAD/////j8L1PhSuRz8AAIA/uB5FP4/C9T4=");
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
  return 65608 | 0;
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
  var $4 = Math_fround(0), $5 = 0, $6 = Math_fround(0), $7 = Math_fround(0), $8 = 0, wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
  $8 = 0;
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
   $1 = 0;
   label : while (1) {
    $5 = $0 + $1 | 0;
    HEAPF32[($5 + 2655008 | 0) >> 2] = HEAPF32[($5 + 2654720 | 0) >> 2];
    $1 = $1 + 4 | 0;
    if (($1 | 0) != (16 | 0)) {
     continue label
    }
    break label;
   };
   if ($3) {
    $8 = 0;
    $4 = HEAPF32[($0 + 2654720 | 0) >> 2];
    if (!($4 >= Math_fround(0.0))) {
     break block
    }
    if (!($4 <= Math_fround(768.0))) {
     break block
    }
    $4 = HEAPF32[($0 + 2654724 | 0) >> 2];
    if (!($4 >= Math_fround(0.0))) {
     break block
    }
    if (!($4 <= Math_fround(432.0))) {
     break block
    }
    $4 = HEAPF32[($0 + 2654728 | 0) >> 2];
    if (!($4 >= Math_fround(8.0))) {
     break block
    }
    if (!($4 <= Math_fround(240.0))) {
     break block
    }
    $4 = HEAPF32[($0 + 2654732 | 0) >> 2];
    if (!($4 >= Math_fround(16.0))) {
     break block
    }
    if (!($4 <= Math_fround(250.0))) {
     break block
    }
   }
   $1 = 0;
   label1 : while (1) {
    $5 = $0 + $1 | 0;
    $3 = $5;
    $5 = HEAP32[$5 >> 2];
    $4 = Math_fround($2 * +((($5 >>> 8 | 0) & 255 | 0) >>> 0));
    $8 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
    $4 = Math_fround($2 * +(($5 & 255 | 0) >>> 0));
    $8 = $8 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0;
    $4 = Math_fround($2 * +((($5 >>> 16 | 0) & 255 | 0) >>> 0));
    HEAP32[$3 >> 2] = $8 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
    $1 = $1 + 4 | 0;
    if (($1 | 0) != (1327104 | 0)) {
     continue label1
    }
    break label1;
   };
   $1 = $0 + 2671408 | 0;
   $5 = 0;
   label2 : while (1) {
    (wasm2js_i32$0 = $1, wasm2js_f32$0 = Math_fround(expf(Math_fround(Math_fround(Math_fround($5 | 0) * Math_fround(.00390625)))))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
    $1 = $1 + 4 | 0;
    $5 = $5 - 1 | 0;
    if (($5 | 0) != (-4097 | 0)) {
     continue label2
    }
    break label2;
   };
   $5 = $0 + 2655024 | 0;
   $1 = 0;
   label3 : while (1) {
    (wasm2js_i32$0 = $1 + $5 | 0, wasm2js_f32$0 = Math_fround(Math_fround(logf(Math_fround(Math_fround(Math_fround(Math_fround($1 >>> 0) * Math_fround(.0009765625)) + Math_fround(1.0))))) * Math_fround(9.5))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
    $1 = $1 + 4 | 0;
    if (($1 | 0) != (16384 | 0)) {
     continue label3
    }
    break label3;
   };
   $1 = $0 + 2654208 | 0;
   $5 = 0;
   label4 : while (1) {
    $6 = Math_fround(Math_fround($5 >>> 0) / Math_fround(127.0));
    $4 = Math_fround(Math_fround($6 + Math_fround(-.019999999552965164)) / Math_fround(.5800000429153442));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
    $4 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
    $7 = Math_fround(Math_fround($4 * Math_fround(-25.0)) + Math_fround(87.0));
    $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
    $3 = ~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 16 | 0;
    $7 = Math_fround(Math_fround($4 * Math_fround(86.0)) + Math_fround(46.0));
    $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
    $4 = Math_fround(Math_fround($4 * Math_fround(61.0)) + Math_fround(194.0));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    $0 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
    $8 = $3 | (~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 8 | 0) | 0 | $0 | 0;
    $3 = ($8 >>> 8 | 0) & 255 | 0;
    $4 = Math_fround(Math_fround($6 + Math_fround(-.550000011920929)) / Math_fround(.44999998807907104));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
    $4 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
    $6 = Math_fround(Math_fround(Math_fround(238 - $3 | 0 | 0) * $4) + Math_fround($3 >>> 0));
    $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
    $3 = ~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 8 | 0;
    $0 = $0 & 255 | 0;
    $6 = Math_fround(Math_fround(Math_fround(($0 ^ 255 | 0) >>> 0) * $4) + Math_fround($0 >>> 0));
    $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
    $0 = ($8 >>> 16 | 0) & 255 | 0;
    $4 = Math_fround(Math_fround(Math_fround(167 - $0 | 0 | 0) * $4) + Math_fround($0 >>> 0));
    $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
    HEAP32[$1 >> 2] = $3 | ~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 | 0 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
    $1 = $1 + 4 | 0;
    $8 = 1;
    $5 = $5 + 1 | 0;
    if (($5 | 0) != (128 | 0)) {
     continue label4
    }
    break label4;
   };
  }
  return $8 | 0;
 }

 function fl_add($0, $1, $2, $3) {
  $0 = $0 | 0;
  $1 = $1 | 0;
  $2 = $2 | 0;
  $3 = $3 | 0;
  var $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = Math_fround(0), $8 = Math_fround(0), $9 = 0, $10 = 0, $11 = Math_fround(0), $12 = 0, $13 = Math_fround(0), $14 = 0, $15 = 0, $16 = Math_fround(0), $17 = 0, $18 = 0, $19 = 0, $20 = 0;
  block : {
   if (($2 - 73 | 0) >>> 0 < -72 >>> 0) {
    break block
   }
   if ($1 >>> 0 > 11 >>> 0) {
    break block
   }
   $9 = HEAP32[($0 + 2761412 | 0) >> 2];
   if (($9 | 0) > (15 | 0)) {
    break block
   }
   if (((1 << $1 | 0) & 1975 | 0 | 0) != (0 | 0) & (HEAP32[(($1 << 2 | 0) + 65536 | 0) >> 2] | 0) != ($2 | 0) | 0) {
    break block
   }
   $12 = $0 + 2654720 | 0;
   $5 = $12;
   $6 = $2;
   label : while (1) {
    if (!(Math_fround(Math_abs(HEAPF32[$5 >> 2])) <= Math_fround(1024.0))) {
     break block
    }
    $5 = $5 + 4 | 0;
    $6 = $6 - 1 | 0;
    if ($6) {
     continue label
    }
    break label;
   };
   $9 = Math_imul($9, 1852);
   $10 = ($9 + $0 | 0) + 2761416 | 0;
   HEAP32[$10 >> 2] = $1;
   $5 = $12;
   $6 = $2;
   label1 : while (1) {
    HEAPF32[(($5 + $9 | 0) + 108260 | 0) >> 2] = HEAPF32[$5 >> 2];
    $5 = $5 + 4 | 0;
    $6 = $6 - 1 | 0;
    if ($6) {
     continue label1
    }
    break label1;
   };
   block10 : {
    block9 : {
     block11 : {
      block7 : {
       block6 : {
        block5 : {
         block4 : {
          switch ($1 - 2 | 0 | 0) {
          case 0:
           $14 = 0;
           if (HEAP32[($0 + 2761404 | 0) >> 2]) {
            break block9
           }
           break block10;
          case 9:
           if (($2 | 0) < (15 | 0)) {
            break block
           }
           $5 = $2 - 9 | 0;
           $3 = ($5 >>> 0) / (6 >>> 0) | 0;
           if ($5 - Math_imul($3, 6) | 0) {
            break block
           }
           $14 = 0;
           $5 = 0;
           label2 : while (1) {
            $4 = HEAPF32[($5 + $12 | 0) >> 2];
            if ($4 < Math_fround(0.0)) {
             break block10
            }
            if ($4 > Math_fround(255.0)) {
             break block10
            }
            $5 = $5 + 4 | 0;
            if (($5 | 0) != (36 | 0)) {
             continue label2
            }
            break label2;
           };
           $6 = 432;
           HEAP32[($10 + 12 | 0) >> 2] = 432;
           $9 = 768;
           HEAP32[($10 + 4 | 0) >> 2] = 768;
           HEAP32[($10 + 24 | 0) >> 2] = $3;
           $5 = $0 + 2654776 | 0;
           $3 = 9;
           label3 : while (1) {
            $4 = HEAPF32[($5 - 12 | 0) >> 2];
            if ($4 <= Math_fround(0.0)) {
             break block10
            }
            if ($4 > Math_fround(432.0)) {
             break block10
            }
            $7 = HEAPF32[($5 - 8 | 0) >> 2];
            if ($7 <= Math_fround(0.0)) {
             break block10
            }
            if ($7 > Math_fround(768.0)) {
             break block10
            }
            $13 = HEAPF32[$5 >> 2];
            if ($13 < Math_fround(0.0)) {
             break block10
            }
            if ($13 > Math_fround(1.0)) {
             break block10
            }
            $11 = HEAPF32[($5 - 4 | 0) >> 2];
            $13 = HEAPF32[($5 - 20 | 0) >> 2];
            $8 = Math_fround($6 | 0);
            $16 = Math_fround($4 * Math_fround(-1.7999999523162842));
            $4 = HEAPF32[($5 - 16 | 0) >> 2];
            $16 = Math_fround($16 + $4);
            $8 = $8 < $16 ? $8 : $16;
            $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
            $6 = ~~($8 > Math_fround(432.0) ? Math_fround(432.0) : $8);
            HEAP32[($10 + 12 | 0) >> 2] = $6;
            $8 = Math_fround(HEAP32[($10 + 16 | 0) >> 2] | 0);
            $4 = Math_fround($4 + Math_fround(1.0));
            $4 = $4 < $8 ? $8 : $4;
            $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
            HEAP32[($10 + 16 | 0) >> 2] = ~~($4 > Math_fround(432.0) ? Math_fround(432.0) : $4);
            $4 = Math_fround($9 | 0);
            $7 = Math_fround(Math_fround(Math_fround($7 * Math_fround(1.2000000476837158)) + Math_fround(Math_abs($11))) + Math_fround(45.0));
            $11 = Math_fround($13 - $7);
            $4 = $4 < $11 ? $4 : $11;
            $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
            $9 = ~~($4 > Math_fround(768.0) ? Math_fround(768.0) : $4);
            HEAP32[($10 + 4 | 0) >> 2] = $9;
            $4 = Math_fround(HEAP32[($10 + 8 | 0) >> 2] | 0);
            $7 = Math_fround(Math_fround($13 + $7) + Math_fround(1.0));
            $4 = $4 > $7 ? $4 : $7;
            $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
            HEAP32[($10 + 8 | 0) >> 2] = ~~($4 > Math_fround(768.0) ? Math_fround(768.0) : $4);
            $5 = $5 + 24 | 0;
            $3 = $3 + 6 | 0;
            if (($2 | 0) > ($3 | 0)) {
             continue label3
            }
            break label3;
           };
           HEAP32[($0 + 2761408 | 0) >> 2] = 1;
           break block7;
          case 1:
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
            break block9
           }
           $4 = HEAPF32[($0 + 2654740 | 0) >> 2];
           if ($4 < Math_fround(.5)) {
            break block
           }
           $14 = 0;
           if (!($4 > Math_fround(3.0))) {
            break block9
           }
           break block10;
          case 2:
           break block4;
          case 3:
           break block5;
          case 4:
           break block6;
          default:
           break block7;
          };
         }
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
         $7 = HEAPF32[($0 + 2654748 | 0) >> 2];
         if (!($7 >= Math_fround(2.0))) {
          break block
         }
         if (!($7 <= Math_fround(240.0))) {
          break block
         }
         if ($3 & 1 | 0) {
          break block
         }
         if (($3 - 2 | 0) >>> 0 > 15998 >>> 0) {
          break block
         }
         $17 = Math_imul(~~$7, ~~$4);
         $5 = HEAP32[($0 + 2761396 | 0) >> 2];
         if (($17 | 0) > (57600 - $5 | 0 | 0)) {
          break block
         }
         HEAP32[($10 + 20 | 0) >> 2] = $5;
         $19 = $0 + 2687796 | 0;
         $20 = $0 + 2745396 | 0;
         $14 = 0;
         $18 = 0;
         $15 = 0;
         label5 : while (1) {
          $9 = $18 + $20 | 0;
          $6 = HEAPU8[$9 >> 0];
          if (!$6) {
           break block10
          }
          if (($6 | 0) > ($17 - $15 | 0 | 0)) {
           break block10
          }
          $5 = $15 + $19 | 0;
          $15 = $6 + $15 | 0;
          $9 = HEAPU8[($9 + 1 | 0) >> 0];
          label4 : while (1) {
           HEAP8[(HEAP32[($10 + 20 | 0) >> 2] + $5 | 0) >> 0] = $9;
           $5 = $5 + 1 | 0;
           $6 = $6 - 1 | 0;
           if ($6) {
            continue label4
           }
           break label4;
          };
          $18 = $18 + 2 | 0;
          if (($3 | 0) > ($18 | 0)) {
           continue label5
          }
          break label5;
         };
         if (($15 | 0) != ($17 | 0)) {
          break block10
         }
         HEAP32[($0 + 2761396 | 0) >> 2] = $17 + HEAP32[($0 + 2761396 | 0) >> 2] | 0;
         switch ($1 - 5 | 0 | 0) {
         case 0:
          break block5;
         case 1:
          break block6;
         default:
          break block7;
         };
        }
        $5 = 0;
        $4 = HEAPF32[($0 + 2654736 | 0) >> 2];
        if (!($4 >= Math_fround(1.0))) {
         break block
        }
        $14 = 0;
        if ($4 < Math_fround(432.0)) {
         break block11
        }
        break block10;
       }
       if (($2 | 0) < (6 | 0)) {
        break block
       }
       if ($2 >>> 0 > 66 >>> 0) {
        break block
       }
       if ($2 & 1 | 0) {
        break block
       }
       $5 = 2;
       label6 : while (1) {
        $4 = HEAPF32[($12 + 12 | 0) >> 2];
        if ($4 < Math_fround(0.0)) {
         break block
        }
        if ($4 >= Math_fround(432.0)) {
         break block
        }
        if ($5 >>> 0 >= 3 >>> 0) {
         if (HEAPF32[($12 + 8 | 0) >> 2] <= HEAPF32[$12 >> 2]) {
          break block
         }
        }
        $12 = $12 + 8 | 0;
        $5 = $5 + 2 | 0;
        if (($2 | 0) > ($5 | 0)) {
         continue label6
        }
        break label6;
       };
       $14 = $10 + 28 | 0;
       $12 = 0;
       $3 = 4;
       label8 : while (1) {
        $5 = $3 - 2 | 0;
        $6 = ($3 << 2 | 0) + $0 | 0;
        $7 = Math_fround($12 >>> 0);
        label7 : while (1) {
         block13 : {
          $3 = $5 + 2 | 0;
          $9 = $6 + 8 | 0;
          $4 = HEAPF32[($6 + 2654720 | 0) >> 2];
          if (($2 | 0) <= ($5 + 4 | 0 | 0)) {
           break block13
          }
          $5 = $3;
          $6 = $9;
          if ($4 < $7) {
           continue label7
          }
         }
         break label7;
        };
        $13 = HEAPF32[($9 + 2654708 | 0) >> 2];
        $11 = HEAPF32[($9 + 2654704 | 0) >> 2];
        $4 = Math_fround(Math_fround($7 - $11) / Math_fround($4 - $11));
        $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
        HEAP16[(($12 << 1 | 0) + $14 | 0) >> 1] = ~~Math_fround(Math_fround(Math_fround(HEAPF32[($9 + 2654716 | 0) >> 2] - $13) * ($4 > Math_fround(1.0) ? Math_fround(1.0) : $4)) + $13) >>> 0;
        $12 = $12 + 1 | 0;
        if (($12 | 0) != (768 | 0)) {
         continue label8
        }
        break label8;
       };
      }
      if ($1 >>> 0 > 10 >>> 0) {
       break block9
      }
      if (!((1 << $1 | 0) & 1955 | 0)) {
       break block9
      }
      $5 = ($1 | 0) == (9 | 0);
     }
     $4 = HEAPF32[($0 + 2654728 | 0) >> 2];
     if (!($4 > Math_fround(0.0))) {
      break block
     }
     $14 = 0;
     $7 = HEAPF32[($0 + 2654732 | 0) >> 2];
     if (!($7 > Math_fround(0.0))) {
      break block10
     }
     $13 = HEAPF32[($0 + 2654720 | 0) >> 2];
     $11 = $5 ? Math_fround(1.0) : Math_fround(2.0);
     $4 = Math_fround($4 * $11);
     $8 = Math_fround($13 - $4);
     $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
     HEAP32[($10 + 4 | 0) >> 2] = ~~($8 > Math_fround(768.0) ? Math_fround(768.0) : $8);
     $8 = HEAPF32[($0 + 2654724 | 0) >> 2];
     $7 = Math_fround($7 * $11);
     $11 = Math_fround($8 - $7);
     $11 = $11 < Math_fround(0.0) ? Math_fround(0.0) : $11;
     HEAP32[($10 + 12 | 0) >> 2] = ~~($11 > Math_fround(432.0) ? Math_fround(432.0) : $11);
     $4 = Math_fround(Math_fround($4 + $13) + Math_fround(1.0));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     HEAP32[($10 + 8 | 0) >> 2] = ~~($4 > Math_fround(768.0) ? Math_fround(768.0) : $4);
     $4 = Math_fround(Math_fround($7 + $8) + Math_fround(1.0));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     HEAP32[($10 + 16 | 0) >> 2] = ~~($4 > Math_fround(432.0) ? Math_fround(432.0) : $4);
    }
    $14 = 1;
    HEAP32[($0 + 2761412 | 0) >> 2] = HEAP32[($0 + 2761412 | 0) >> 2] + 1 | 0;
   }
   return $14 | 0;
  }
  return 0 | 0;
 }

 function fl_draw($0, $1) {
  $0 = $0 | 0;
  $1 = +$1;
  var $2 = 0, $3 = 0.0, $4 = Math_fround(0), $5 = Math_fround(0), $6 = Math_fround(0), $7 = Math_fround(0), $8 = 0, $9 = Math_fround(0), $10 = Math_fround(0), $11 = Math_fround(0), $12 = 0, wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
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
   $4 = Math_fround($3 - Math_floor($3));
   $5 = Math_fround(Math_fround($4 + Math_fround(-.5600000023841858)) / Math_fround(.03799999877810478));
   $5 = Math_fround(Math_fround($5 * $5) * Math_fround(256.0));
   $5 = HEAPF32[($2 + (~~($5 > Math_fround(4096.0) ? Math_fround(4096.0) : $5) << 2 | 0) | 0) >> 2];
   $6 = Math_fround(Math_fround($4 + Math_fround(-.1899999976158142)) / Math_fround(.03200000151991844));
   $6 = Math_fround(Math_fround($6 * $6) * Math_fround(256.0));
   $6 = HEAPF32[((~~($6 > Math_fround(4096.0) ? Math_fround(4096.0) : $6) << 2 | 0) + $2 | 0) >> 2];
   $7 = Math_fround(Math_fround($4 + Math_fround(-.8500000238418579)) / Math_fround(.028999999165534973));
   $7 = Math_fround(Math_fround($7 * $7) * Math_fround(256.0));
   $7 = HEAPF32[((~~($7 > Math_fround(4096.0) ? Math_fround(4096.0) : $7) << 2 | 0) + $2 | 0) >> 2];
   $3 = +Math_fround(Math_fround($4 * Math_fround(3.0)) + Math_fround(-.07000000029802322));
   $9 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465)))));
   $3 = +Math_fround(Math_fround($4 * Math_fround(8.0)) + Math_fround(.4000000059604645));
   $10 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465)))));
   $3 = +Math_fround($4 * Math_fround(23.0));
   $11 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465)))));
   $3 = +Math_fround($4 * Math_fround(41.0));
   (wasm2js_i32$0 = $0, wasm2js_f32$0 = Math_fround(Math_fround(Math_fround(Math_fround($7 * Math_fround(.5699999928474426)) + Math_fround($6 + Math_fround($5 * Math_fround(.8999999761581421)))) * Math_fround(.38999998569488525)) + Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 - Math_floor($3)) * Math_fround(6.2831854820251465))))) * Math_fround(.032999999821186066)) + Math_fround(Math_fround($11 * Math_fround(.06499999761581421)) + Math_fround(Math_fround($10 * Math_fround(.12999999523162842)) + Math_fround(Math_fround($9 * Math_fround(.15000000596046448)) + Math_fround(.5))))))), HEAPF32[(wasm2js_i32$0 + 3176768 | 0) >> 2] = wasm2js_f32$0;
  }
  $12 = $0 + 1327104 | 0;
  $2 = 0;
  label : while (1) {
   $8 = $0 + $2 | 0;
   HEAP32[($8 + 1327104 | 0) >> 2] = HEAP32[$8 >> 2];
   $2 = $2 + 4 | 0;
   if (($2 | 0) != (1327104 | 0)) {
    continue label
   }
   break label;
  };
  if ((HEAP32[($0 + 2761412 | 0) >> 2] | 0) > (0 | 0)) {
   $2 = $0 + 2761416 | 0;
   $8 = 0;
   label1 : while (1) {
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
    $8 = $8 + 1 | 0;
    if (($8 | 0) < (HEAP32[($0 + 2761412 | 0) >> 2] | 0)) {
     continue label1
    }
    break label1;
   };
  }
  return $12 | 0;
 }

 function advance($0, $1) {
  var $2 = 0.0, $3 = 0, $4 = 0;
  $4 = $0 + 2875200 | 0;
  $2 = $1 + $1;
  block1 : {
   block2 : {
    block : {
     if (!HEAP32[($0 + 3176780 | 0) >> 2]) {
      break block
     }
     $1 = HEAPF64[($0 + 3176784 | 0) >> 3];
     if ($1 == $2) {
      break block1
     }
     if ($1 > $2) {
      break block
     }
     if (!($2 - $1 > 48.0)) {
      break block2
     }
    }
    $3 = 0;
    label : while (1) {
     HEAP8[($3 + $4 | 0) >> 0] = 0;
     $3 = $3 + 1 | 0;
     if (($3 | 0) != (301592 | 0)) {
      continue label
     }
     break label;
    };
    HEAP32[($0 + 3176780 | 0) >> 2] = 1;
    $1 = $2 + -36.0;
    HEAPF64[($0 + 3176784 | 0) >> 3] = $1;
   }
   if ($1 < $2) {
    label1 : while (1) {
     $1 = $1 + 1.0;
     HEAPF64[($0 + 3176784 | 0) >> 3] = $1;
     step($0, +(HEAP32[($0 + 2761400 | 0) >> 2] | 0) * .13 + $1 / 48.0);
     $1 = HEAPF64[($0 + 3176784 | 0) >> 3];
     if ($2 > $1) {
      continue label1
     }
     break label1;
    }
   }
   expose($4);
  }
 }

 function illuminate($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = Math_fround(0), $7 = 0, $8 = 0, $9 = 0, $10 = 0, $11 = 0, $12 = 0, $13 = 0, $14 = 0, $15 = Math_fround(0), $16 = Math_fround(0), $17 = 0, $18 = 0, $19 = 0, $20 = 0, $21 = 0, $22 = Math_fround(0), $23 = Math_fround(0), $24 = Math_fround(0);
  $15 = HEAPF32[($1 + 1564 | 0) >> 2];
  $7 = HEAP32[($0 + 2761400 | 0) >> 2] + ~~$15 | 0;
  $3 = noise($2 * .52, $7);
  block2 : {
   if (HEAP32[($0 + 2761404 | 0) >> 2] | HEAP32[($0 + 2761408 | 0) >> 2] | 0) {
    $16 = HEAPF32[($0 + 3176768 | 0) >> 2];
    break block2;
   }
   $16 = Math_fround(Math_fround(noise($2 * 2.7, $7 + 7 | 0) * Math_fround(.20999999344348907)) + Math_fround(Math_fround($3 * Math_fround(.8600000143051147)) + Math_fround(.25)));
  }
  $10 = HEAP32[($1 + 12 | 0) >> 2];
  $8 = HEAP32[($1 + 16 | 0) >> 2];
  if (($10 | 0) < ($8 | 0)) {
   $4 = Math_fround(Math_fround($3 * Math_fround(162.0)) + Math_fround(66.0));
   $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
   $7 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
   $3 = Math_fround(Math_fround($3 * Math_fround(51.0)) + Math_fround(15.0));
   $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
   $19 = (($7 << 8 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0) >>> 16 | 0) & 255 | 0;
   $20 = $7 & 255 | 0;
   $13 = Math_imul($10, 768);
   $21 = $0 + 2671408 | 0;
   $5 = HEAP32[($1 + 8 | 0) >> 2];
   label1 : while (1) {
    $7 = HEAP32[($1 + 4 | 0) >> 2];
    if (($7 | 0) < ($5 | 0)) {
     $8 = (($7 + $13 | 0) << 2 | 0) + $0 | 0;
     $3 = Math_fround(Math_fround(Math_fround($10 | 0) - HEAPF32[($1 + 1568 | 0) >> 2]) / HEAPF32[($1 + 1576 | 0) >> 2]);
     $22 = Math_fround($3 * $3);
     $23 = HEAPF32[($1 + 1572 | 0) >> 2];
     label : while (1) {
      $3 = Math_fround(Math_fround(Math_fround($7 | 0) - $15) / $23);
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $22) * Math_fround(256.0));
      $4 = HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $21 | 0) >> 2];
      if (!($4 < Math_fround(.010999999940395355))) {
       $11 = HEAP32[$8 >> 2];
       $17 = ($11 >>> 8 | 0) & 255 | 0;
       $12 = $11 & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(Math_fround(($17 + $12 | 0) >>> 0) * Math_fround(.5)) + Math_fround(-10.0)) / Math_fround(115.0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($16 * Math_fround($4 * Math_fround(Math_fround(Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))) * Math_fround(.7799999713897705)) + Math_fround(.2199999988079071))));
       $9 = $8 + 1327104 | 0;
       $5 = HEAP32[$9 >> 2];
       $6 = Math_fround(Math_fround(HEAPF32[($1 + 1588 | 0) >> 2] * $3) + Math_fround((($5 >>> 16 | 0) & 255 | 0) >>> 0));
       $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
       $14 = ~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 16 | 0;
       $6 = Math_fround(Math_fround(HEAPF32[($1 + 1584 | 0) >> 2] * $3) + Math_fround((($5 >>> 8 | 0) & 255 | 0) >>> 0));
       $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
       $3 = Math_fround(Math_fround(HEAPF32[($1 + 1580 | 0) >> 2] * $3) + Math_fround(($5 & 255 | 0) >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $18 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
       $5 = $14 | (~~($6 > Math_fround(255.0) ? Math_fround(255.0) : $6) >>> 0 << 8 | 0) | 0 | $18 | 0;
       $14 = $9;
       if ((HEAP32[$1 >> 2] | 0) == (1 | 0)) {
        $9 = ($5 >>> 8 | 0) & 255 | 0;
        $6 = Math_fround(($12 + 1 | 0) >>> 0);
        $3 = Math_fround(Math_fround(Math_fround(Math_fround(1.0) - Math_fround(Math_fround($17 >>> 0) / $6)) + Math_fround(-.3199999928474426)) / Math_fround(.2200000286102295));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $24 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
        $3 = Math_fround(Math_fround($12 - 89 | 0 | 0) / Math_fround(119.0));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $4 = Math_fround($4 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
        $3 = Math_fround(Math_fround(Math_fround(Math_fround($12 - (($11 >>> 16 | 0) & 255 | 0) | 0 | 0) / $6) + Math_fround(-.550000011920929)) / Math_fround(.26999998092651367));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $3 = Math_fround(Math_fround($24 * Math_fround($4 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))))) * Math_fround(.9300000071525574));
        $4 = Math_fround(Math_fround(Math_fround($20 - $9 | 0 | 0) * $3) + Math_fround($9 >>> 0));
        $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
        $9 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
        $11 = $18 & 255 | 0;
        $4 = Math_fround(Math_fround(Math_fround(($11 ^ 255 | 0) >>> 0) * $3) + Math_fround($11 >>> 0));
        $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
        $5 = ($5 >>> 16 | 0) & 255 | 0;
        $3 = Math_fround(Math_fround(Math_fround($19 - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $5 = $9 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0;
       }
       HEAP32[$14 >> 2] = $5 | -16777216 | 0;
       $5 = HEAP32[($1 + 8 | 0) >> 2];
      }
      $8 = $8 + 4 | 0;
      $7 = $7 + 1 | 0;
      if (($5 | 0) > ($7 | 0)) {
       continue label
      }
      break label;
     };
     $8 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $13 = $13 + 768 | 0;
    $10 = $10 + 1 | 0;
    if (($8 | 0) > ($10 | 0)) {
     continue label1
    }
    break label1;
   };
  }
 }

 function flame($0, $1) {
  var $2 = Math_fround(0), $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = Math_fround(0), $7 = 0, $8 = 0, $9 = 0, $10 = 0, $11 = 0, $12 = Math_fround(0), $13 = Math_fround(0), $14 = 0, $15 = 0, $16 = 0, $17 = 0, $18 = 0, $19 = Math_fround(0), $20 = Math_fround(0), $21 = Math_fround(0), $22 = Math_fround(0), $23 = Math_fround(0), $24 = Math_fround(0), $25 = Math_fround(0), $26 = Math_fround(0), $27 = Math_fround(0), $28 = 0, $29 = 0, $30 = Math_fround(0), $31 = Math_fround(0), $32 = Math_fround(0), $33 = Math_fround(0), $34 = Math_fround(0), $35 = 0, $36 = Math_fround(0), $37 = Math_fround(0);
  $13 = HEAPF32[($0 + 2655012 | 0) >> 2];
  $22 = $13 > Math_fround(432.0) ? Math_fround(432.0) : $13;
  $23 = HEAPF32[($0 + 2655020 | 0) >> 2];
  $3 = Math_fround($13 - $23);
  $11 = ~~($3 < Math_fround(0.0) ? Math_fround(0.0) : $3);
  $12 = Math_fround($11 | 0);
  if ($22 > $12) {
   $28 = $0 + 2671408 | 0;
   $29 = $0 + 3112256 | 0;
   $18 = ($0 + Math_imul($11, 3072) | 0) + 1327104 | 0;
   label1 : while (1) {
    $4 = Math_fround(Math_fround(Math_fround($13 - $12) / $23) * Math_fround(83.0));
    block1 : {
     if ($4 >= Math_fround(83.0)) {
      break block1
     }
     $19 = HEAPF32[($0 + 2655016 | 0) >> 2];
     $20 = HEAPF32[($0 + 2655008 | 0) >> 2];
     $3 = Math_fround(Math_fround($19 * Math_fround(.5)) + $20);
     $24 = $3 > Math_fround(768.0) ? Math_fround(768.0) : $3;
     $3 = Math_fround(Math_fround($19 * Math_fround(-.5)) + $20);
     $10 = ~~($3 < Math_fround(0.0) ? Math_fround(0.0) : $3);
     $3 = Math_fround($10 | 0);
     if (!($24 > $3)) {
      break block1
     }
     $6 = Math_fround(Math_fround($4 + Math_fround(-7.0)) / Math_fround(46.0));
     $6 = $6 < Math_fround(0.0) ? Math_fround(0.0) : $6;
     $6 = $6 > Math_fround(1.0) ? Math_fround(1.0) : $6;
     $6 = Math_fround(Math_fround($6 * $6) * Math_fround(Math_fround(3.0) - Math_fround($6 + $6)));
     $30 = Math_fround($6 * Math_fround(.5799999833106995));
     $31 = Math_fround(Math_fround($6 * Math_fround(-1.4199999570846558)) + Math_fround(3.25));
     $32 = Math_fround(Math_fround($6 * Math_fround(-.9100000262260437)) + Math_fround(1.0));
     $33 = Math_fround(Math_fround($6 * Math_fround(-.8299999833106995)) + Math_fround(1.0));
     $4 = $4 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $4;
     $4 = $4 > Math_fround(82.98999786376953) ? Math_fround(82.98999786376953) : $4;
     $9 = ~~$4;
     $34 = Math_fround($4 - Math_fround($9 | 0));
     $35 = ($9 << 8 | 0) + $29 | 0;
     $5 = $10 + 1 | 0;
     $9 = ($10 << 2 | 0) + $18 | 0;
     $6 = HEAPF32[($1 + 1568 | 0) >> 2];
     $36 = HEAPF32[($1 + 1564 | 0) >> 2];
     label : while (1) {
      $10 = $5;
      $3 = Math_fround($3 - $20);
      block2 : {
       if ($12 > Math_fround(Math_fround($3 * $6) + $36)) {
        break block2
       }
       $3 = Math_fround(Math_fround(Math_fround($3 / $19) + Math_fround(.5)) * Math_fround(63.0));
       $3 = $3 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $3;
       $3 = $3 > Math_fround(62.9900016784668) ? Math_fround(62.9900016784668) : $3;
       $7 = ~~$3;
       $5 = ($7 << 2 | 0) + $35 | 0;
       $4 = HEAPF32[($5 + 256 | 0) >> 2];
       $3 = Math_fround($3 - Math_fround($7 | 0));
       $2 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 260 | 0) >> 2] - $4) * $3) + $4);
       $4 = HEAPF32[$5 >> 2];
       $3 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 4 | 0) >> 2] - $4) * $3) + $4);
       $3 = Math_fround(Math_fround(Math_fround($2 - $3) * $34) + $3);
       if ($3 < Math_fround(.012000000104308128)) {
        break block2
       }
       $5 = HEAP32[$9 >> 2];
       $7 = ($5 >>> 16 | 0) & 255 | 0;
       $25 = Math_fround($7 >>> 0);
       $8 = ($5 >>> 8 | 0) & 255 | 0;
       $26 = Math_fround($8 >>> 0);
       $5 = $5 & 255 | 0;
       $27 = Math_fround($5 >>> 0);
       $4 = Math_fround(Math_fround($31 * $3) * Math_fround(256.0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $4 = Math_fround(Math_fround(1.0) - HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $28 | 0) >> 2]);
       $2 = Math_fround(Math_fround(Math_fround($4 * Math_fround(($7 ^ 255 | 0) >>> 0)) * Math_fround(.15000000596046448)) + $25);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $14 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 16 | 0;
       $2 = Math_fround(Math_fround(Math_fround($4 * Math_fround(($8 ^ 255 | 0) >>> 0)) * Math_fround(.699999988079071)) + $26);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $15 = $14 | (~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 8 | 0) | 0;
       $2 = Math_fround(Math_fround(Math_fround(($5 ^ 255 | 0) >>> 0) * $4) + $27);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $14 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0;
       $15 = $15 | $14 | 0;
       $2 = Math_fround(Math_fround($3 + Math_fround(-.75)) / Math_fround(.75));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
       $37 = Math_fround(Math_fround(Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2))) * Math_fround(117.0)) * $32);
       $2 = Math_fround(Math_fround($3 + Math_fround(-.07999999821186066)) / Math_fround(.7599999904632568));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
       $21 = Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2)));
       $2 = Math_fround($37 + Math_fround(Math_fround($21 * Math_fround(35.0)) + Math_fround(33.0)));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $16 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 16 | 0;
       $2 = Math_fround(Math_fround($3 + Math_fround(-.6499999761581421)) / Math_fround(.7799999713897705));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
       $2 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2))) * Math_fround(57.0)) * $33) + Math_fround(Math_fround($21 * Math_fround(73.0)) + Math_fround(112.0)));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $17 = $16 | (~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 8 | 0) | 0;
       $2 = Math_fround(Math_fround($21 * Math_fround(5.0)) + Math_fround(250.0));
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $16 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0;
       $17 = $17 | $16 | 0;
       $2 = Math_fround(Math_fround(Math_fround((($17 >>> 16 | 0) & 255 | 0) - $7 | 0 | 0) * $4) + $25);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $7 = ~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 16 | 0;
       $2 = Math_fround(Math_fround(Math_fround((($17 >>> 8 | 0) & 255 | 0) - $8 | 0 | 0) * $4) + $26);
       $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
       $4 = Math_fround(Math_fround(Math_fround(($16 & 255 | 0) - $5 | 0 | 0) * $4) + $27);
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
       $7 = $7 | (~~($2 > Math_fround(255.0) ? Math_fround(255.0) : $2) >>> 0 << 8 | 0) | 0 | $5 | 0;
       $8 = ($7 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround($3 + Math_fround(-.25)) / Math_fround(.6800000071525574));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($30 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))));
       $4 = Math_fround(Math_fround(Math_fround((($15 >>> 8 | 0) & 255 | 0) - $8 | 0 | 0) * $3) + Math_fround($8 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $8 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $5 = $5 & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround(($14 & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = ($7 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround((($15 >>> 16 | 0) & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       HEAP32[$9 >> 2] = $8 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
      }
      $9 = $9 + 4 | 0;
      $5 = $10 + 1 | 0;
      $3 = Math_fround($10 | 0);
      if ($3 < $24) {
       continue label
      }
      break label;
     };
    }
    $18 = $18 + 3072 | 0;
    $11 = $11 + 1 | 0;
    $12 = Math_fround($11 | 0);
    if ($12 < $22) {
     continue label1
    }
    break label1;
   };
  }
 }

 function sparks($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = 0, $8 = Math_fround(0), $9 = 0, $10 = 0, $11 = Math_fround(0), $12 = Math_fround(0), $13 = 0, $14 = 0, $15 = 0.0, $16 = Math_fround(0), $17 = 0, $18 = Math_fround(0), $19 = Math_fround(0), $20 = Math_fround(0), $21 = Math_fround(0), $22 = 0, $23 = 0, $24 = 0, $25 = 0.0, $26 = Math_fround(0), $27 = 0, $28 = Math_fround(0), $29 = 0;
  if ((~~HEAPF32[($1 + 1580 | 0) >> 2] | 0) > (0 | 0)) {
   $23 = $0 + 1327104 | 0;
   $24 = $0 + 2671408 | 0;
   $18 = HEAPF32[($1 + 1584 | 0) >> 2];
   $14 = 0;
   label2 : while (1) {
    $5 = 0;
    $15 = +($14 >>> 0);
    $25 = $2 * (+noise($15, 56) * .29 + .21) + +noise($15, 21);
    $15 = Math_floor($25);
    $5 = (HEAP32[($0 + 2761400 | 0) >> 2] + Math_imul($14, 47) | 0) + ($18 != Math_fround(0.0) ? ~~HEAPF32[($1 + 1564 | 0) >> 2] : $5) | 0;
    $8 = noise($15, $5);
    block2 : {
     if ($8 < Math_fround(.3799999952316284)) {
      break block2
     }
     $3 = Math_fround($25 - $15);
     $4 = Math_fround($3 / Math_fround(.07999999821186066));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
     $19 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
     $4 = Math_fround(Math_fround($3 + Math_fround(-.3400000035762787)) / Math_fround(.5700000524520874));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
     $11 = Math_fround($19 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)))));
     if ($11 < Math_fround(.019999999552965164)) {
      break block2
     }
     $4 = HEAPF32[($1 + 1564 | 0) >> 2];
     $21 = HEAPF32[($1 + 1572 | 0) >> 2];
     $12 = noise($15, $5 + 7 | 0);
     $16 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($3 * Math_fround(6.0)) + Math_fround($14 >>> 0)))));
     $20 = Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - Math_fround(Math_fround($3 * HEAPF32[($1 + 1576 | 0) >> 2]) * Math_fround(Math_fround($8 * Math_fround(.550000011920929)) + Math_fround(.44999998807907104))));
     $16 = Math_fround(Math_fround($3 * Math_fround(Math_fround($16 * Math_fround(9.0)) + Math_fround(Math_fround($8 + Math_fround(-.5)) * Math_fround(12.0)))) + Math_fround($4 + Math_fround($21 * Math_fround($12 + Math_fround(-.5)))));
     $18 = HEAPF32[($1 + 1584 | 0) >> 2];
     if ($18 != Math_fround(0.0)) {
      $12 = Math_fround(Math_fround(Math_fround($3 * Math_fround(-.3499999940395355)) + Math_fround(1.0)) * Math_fround(Math_fround(Math_fround($8 * Math_fround(.44999998807907104)) + Math_fround(.550000011920929)) * $18));
      $3 = Math_fround(Math_fround(Math_fround($12 * Math_fround(3.0)) + $20) + Math_fround(1.0));
      $26 = $3 > Math_fround(432.0) ? Math_fround(432.0) : $3;
      $3 = Math_fround(Math_fround($12 * Math_fround(-3.0)) + $20);
      $17 = ~~($3 < Math_fround(0.0) ? Math_fround(0.0) : $3);
      $3 = Math_fround($17 | 0);
      if (!($26 > $3)) {
       break block2
      }
      $4 = Math_fround(Math_fround($11 * Math_fround(110.0)) + Math_fround(118.0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $5 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
      $4 = Math_fround(Math_fround($11 * Math_fround(68.0)) + Math_fround(50.0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $10 = (($5 << 8 | 0 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0) >>> 16 | 0) & 255 | 0;
      $27 = $5 & 255 | 0;
      $4 = Math_fround($12 + $12);
      $8 = Math_fround(Math_fround($4 + $16) + Math_fround(1.0));
      $8 = $8 > Math_fround(768.0) ? Math_fround(768.0) : $8;
      $4 = Math_fround($16 - $4);
      $5 = ~~($4 < Math_fround(0.0) ? Math_fround(0.0) : $4);
      $13 = $5 + 1 | 0;
      $22 = (Math_imul($17, 3072) + ($5 << 2 | 0) | 0) + $23 | 0;
      $19 = Math_fround($5 | 0);
      $28 = Math_fround($12 * Math_fround(1.399999976158142));
      label1 : while (1) {
       if ($8 > $19) {
        $3 = Math_fround(Math_fround($3 - $20) / $28);
        $21 = Math_fround($3 * $3);
        $5 = $22;
        $6 = $13;
        $3 = $19;
        label : while (1) {
         $7 = HEAP32[$5 >> 2];
         $9 = ($7 >>> 8 | 0) & 255 | 0;
         $3 = Math_fround(Math_fround($3 - $16) / $12);
         $3 = Math_fround($21 + Math_fround($3 * $3));
         $4 = Math_fround(Math_fround($3 * Math_fround(1.899999976158142)) * Math_fround(256.0));
         $3 = Math_fround(Math_fround($3 * Math_fround(.550000011920929)) * Math_fround(256.0));
         $3 = Math_fround($11 * Math_fround(Math_fround(HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $24 | 0) >> 2] * Math_fround(.7799999713897705)) + Math_fround(HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $24 | 0) >> 2] * Math_fround(.2199999988079071))));
         $4 = Math_fround(Math_fround(Math_fround($27 - $9 | 0 | 0) * $3) + Math_fround($9 >>> 0));
         $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
         $29 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
         $9 = $7 & 255 | 0;
         $4 = Math_fround(Math_fround(Math_fround(($9 ^ 255 | 0) >>> 0) * $3) + Math_fround($9 >>> 0));
         $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
         $7 = ($7 >>> 16 | 0) & 255 | 0;
         $3 = Math_fround(Math_fround(Math_fround($10 - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
         $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
         HEAP32[$5 >> 2] = $29 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
         $5 = $5 + 4 | 0;
         $3 = Math_fround($6 | 0);
         $6 = $6 + 1 | 0;
         if ($3 < $8) {
          continue label
         }
         break label;
        };
       }
       $22 = $22 + 3072 | 0;
       $17 = $17 + 1 | 0;
       $3 = Math_fround($17 | 0);
       if ($3 < $26) {
        continue label1
       }
       break label1;
      };
      break block2;
     }
     $5 = ~~$16;
     if (($5 - 767 | 0) >>> 0 < -766 >>> 0) {
      break block2
     }
     $6 = ~~$20;
     if (($6 - 430 | 0) >>> 0 < -429 >>> 0) {
      break block2
     }
     $3 = Math_fround(Math_fround($8 * Math_fround(85.0)) + Math_fround(132.0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $7 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
     $9 = $7 & 255 | 0;
     $5 = (Math_imul($6, 3072) + $23 | 0) + ($5 << 2 | 0) | 0;
     $6 = HEAP32[$5 >> 2];
     $10 = ($6 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($9 - $10 | 0 | 0) * $11) + Math_fround($10 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $13 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0;
     $10 = $6 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(($10 ^ 255 | 0) >>> 0) * $11) + Math_fround($10 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $13 = $13 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0;
     $7 = ($7 >>> 8 | 0) & 189 | 0 | 66 | 0;
     $6 = ($6 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($7 - $6 | 0 | 0) * $11) + Math_fround($6 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[$5 >> 2] = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0 | $13 | 0 | -16777216 | 0;
     $6 = HEAP32[($5 + 3072 | 0) >> 2];
     $10 = ($6 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround($11 * Math_fround(.5600000023841858));
     $4 = Math_fround(Math_fround(Math_fround($9 - $10 | 0 | 0) * $3) + Math_fround($10 >>> 0));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     $13 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
     $9 = $6 & 255 | 0;
     $4 = Math_fround(Math_fround(Math_fround(($9 ^ 255 | 0) >>> 0) * $3) + Math_fround($9 >>> 0));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     $6 = ($6 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($7 - $6 | 0 | 0) * $3) + Math_fround($6 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[($5 + 3072 | 0) >> 2] = $13 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
    }
    $14 = $14 + 1 | 0;
    if (($14 | 0) < (~~HEAPF32[($1 + 1580 | 0) >> 2] | 0)) {
     continue label2
    }
    break label2;
   };
  }
 }

 function cutout($0, $1, $2) {
  var $3 = Math_fround(0), $4 = 0, $5 = Math_fround(0), $6 = Math_fround(0), $7 = 0.0, $8 = 0, $9 = Math_fround(0), $10 = Math_fround(0), $11 = Math_fround(0), $12 = 0, $13 = 0, $14 = Math_fround(0), $15 = Math_fround(0), $16 = 0, $17 = 0;
  $3 = HEAPF32[($1 + 1564 | 0) >> 2];
  $7 = $2 * .113;
  $6 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($7 - Math_floor($7)) * Math_fround(6.2831854820251465)))));
  $5 = HEAPF32[($1 + 1568 | 0) >> 2];
  $7 = $2 * .164 + .11;
  $10 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($7 - Math_floor($7)) * Math_fround(6.2831854820251465)))));
  $7 = $2 * .167 + .064;
  $2 = $2 * .059;
  $9 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($7 - Math_floor($7)) * Math_fround(6.2831854820251465))))) * Math_fround(.026000000536441803)) + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.03999999910593033)));
  $14 = Math_fround(cosf(Math_fround($9)));
  $9 = Math_fround(sinf(Math_fround($9)));
  $11 = Math_fround($3 + Math_fround($6 * Math_fround(2.5)));
  $6 = Math_fround(Math_fround(HEAPF32[($0 + 3176772 | 0) >> 2] * Math_fround(100.0)) + HEAPF32[($1 + 1572 | 0) >> 2]);
  $3 = HEAPF32[($1 + 1584 | 0) >> 2];
  $15 = Math_fround(Math_fround(Math_fround($11 - $6) * $3) + $6);
  $6 = Math_fround($5 + Math_fround($10 * Math_fround(1.399999976158142)));
  $5 = Math_fround(HEAPF32[($1 + 1576 | 0) >> 2] + Math_fround(HEAPF32[($0 + 3176768 | 0) >> 2] * Math_fround(-9.0)));
  stamp($0, $1, $15, Math_fround(Math_fround(Math_fround($6 - $5) * $3) + $5), Math_fround($3 * HEAPF32[($1 + 1580 | 0) >> 2]), $14, $9, 1);
  $3 = Math_fround(51.0);
  $5 = Math_fround($6 + Math_fround(-12.0));
  $5 = $5 > Math_fround(432.0) ? Math_fround(432.0) : $5;
  if ($5 > Math_fround(51.0)) {
   $12 = $0 + 1483776 | 0;
   $10 = Math_fround($11 + Math_fround(-9.0));
   $13 = 52;
   label : while (1) {
    $4 = ~~Math_fround(Math_fround(Math_fround($3 - $6) * Math_fround(.023000000044703484)) + $10);
    if ($4 >>> 0 <= 767 >>> 0) {
     $4 = ($4 << 2 | 0) + $12 | 0;
     $16 = $4;
     $4 = HEAP32[$4 >> 2];
     $8 = ($4 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(38 - $8 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($8 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $17 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0;
     $8 = $4 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(65 - $8 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($8 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $8 = $17 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0;
     $4 = ($4 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(44 - $4 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($4 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[$16 >> 2] = $8 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
    }
    $12 = $12 + 3072 | 0;
    $3 = Math_fround($13 >>> 0);
    $13 = $13 + 1 | 0;
    if ($3 < $5) {
     continue label
    }
    break label;
   };
  }
  stamp($0, $1, $11, $6, HEAPF32[($1 + 1580 | 0) >> 2], $14, $9, 0);
 }

 function glass($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = Math_fround(0), $6 = 0, $7 = 0, $8 = 0, $9 = Math_fround(0), $10 = 0, $11 = 0, $12 = Math_fround(0), $13 = 0, $14 = 0, $15 = 0, $16 = Math_fround(0), $17 = 0, $18 = 0, $19 = Math_fround(0), $20 = Math_fround(0), $21 = Math_fround(0), $22 = 0.0, $23 = Math_fround(0), $24 = 0.0, $25 = Math_fround(0), $26 = Math_fround(0), $27 = 0.0, $28 = 0.0;
  $14 = ~~HEAPF32[($1 + 1580 | 0) >> 2];
  $6 = ($14 + 7 | 0 | 0) / (8 | 0) | 0;
  $7 = Math_imul($6, 97) + 97 | 0;
  if (($7 | 0) > (0 | 0)) {
   $11 = $0 + 2791048 | 0;
   label : while (1) {
    HEAP32[$11 >> 2] = 0;
    $11 = $11 + 4 | 0;
    $7 = $7 - 1 | 0;
    if ($7) {
     continue label
    }
    break label;
   };
  }
  $8 = 0;
  $10 = ($6 | 0) > (0 | 0) ? $6 : 0;
  $17 = $0 + 2791048 | 0;
  $6 = $0 + 2671408 | 0;
  $27 = $2 * .67;
  $21 = Math_fround($14 - 22 | 0 | 0);
  $24 = 0.0;
  $28 = $2 * .10663;
  $18 = ($14 | 0) < (-14 | 0);
  label3 : while (1) {
   $4 = HEAPF32[($1 + 1564 | 0) >> 2];
   $12 = HEAPF32[($1 + 1572 | 0) >> 2];
   $22 = $2 * (+(($8 & 1 | 0) >>> 0) * .036 + .13) + $24 * .237;
   $3 = Math_fround($22 - Math_floor($22));
   $19 = Math_fround($8 >>> 0);
   $22 = $28 + +Math_fround(Math_fround($3 * Math_fround(5.0)) + $19) / 6.2831853;
   $23 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($22 - Math_floor($22)) * Math_fround(6.2831854820251465)))));
   $9 = noise($27, $8 + 9 | 0);
   if (!$18) {
    $5 = Math_fround(Math_fround($3 + Math_fround(-.6700000166893005)) / Math_fround(.32999998331069946));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
    $16 = Math_fround(Math_fround(1.0) - Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5))));
    $5 = Math_fround($3 / Math_fround(.12999999523162842));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
    $9 = Math_fround($16 * Math_fround(Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5))) * Math_fround($9 + Math_fround(.6000000238418579))));
    $4 = Math_fround(Math_fround(Math_fround($3 * Math_fround(28.0)) * $23) + Math_fround(Math_fround(Math_fround(Math_fround($19 + Math_fround(-2.5)) * $12) * Math_fround(.23999999463558197)) + $4));
    $12 = Math_fround($21 - Math_fround($3 * Math_fround((Math_imul($8 >>> 0 < 3 >>> 0 ? $8 : $8 - 3 | 0, 29) + 160 | 0) >>> 0)));
    $13 = 0;
    $15 = $17;
    label2 : while (1) {
     $3 = Math_fround(Math_fround(Math_fround(($13 << 3 | 0) >>> 0) - $12) / Math_fround(72.0));
     $5 = Math_fround($3 * $3);
     $11 = $15;
     $7 = 0;
     label1 : while (1) {
      $3 = Math_fround(Math_fround(Math_fround($7 >>> 0) - $4) / Math_fround(43.0));
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $5) * Math_fround(256.0));
      HEAPF32[$11 >> 2] = Math_fround(Math_fround($9 * HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $6 | 0) >> 2]) + HEAPF32[$11 >> 2]);
      $11 = $11 + 4 | 0;
      $7 = $7 + 8 | 0;
      if (($7 | 0) != (776 | 0)) {
       continue label1
      }
      break label1;
     };
     $15 = $15 + 388 | 0;
     $11 = ($10 | 0) == ($13 | 0);
     $13 = $13 + 1 | 0;
     if (!$11) {
      continue label2
     }
     break label2;
    };
   }
   $24 = $24 + 1.0;
   $8 = $8 + 1 | 0;
   if (($8 | 0) != (6 | 0)) {
    continue label3
   }
   break label3;
  };
  $20 = Math_fround($14 | 0);
  $7 = HEAP32[($1 + 16 | 0) >> 2];
  $3 = Math_fround($7 | 0);
  $12 = $3 > $20 ? $20 : $3;
  $10 = HEAP32[($1 + 12 | 0) >> 2];
  $3 = Math_fround($10 | 0);
  if ($12 > $3) {
   $8 = ($0 + Math_imul($10, 3072) | 0) + 1327104 | 0;
   $13 = HEAP32[($1 + 8 | 0) >> 2];
   label5 : while (1) {
    $11 = HEAP32[($1 + 4 | 0) >> 2];
    if (($11 | 0) < ($13 | 0)) {
     $7 = ($11 << 2 | 0) + $8 | 0;
     $15 = Math_imul($10 >> 3 | 0, 388) + $17 | 0;
     $25 = Math_fround(Math_fround(($10 & 7 | 0) >>> 0) * Math_fround(.125));
     $3 = Math_fround(Math_fround($3 - HEAPF32[($1 + 1568 | 0) >> 2]) / HEAPF32[($1 + 1576 | 0) >> 2]);
     $19 = Math_fround($3 * $3);
     $23 = HEAPF32[($1 + 1572 | 0) >> 2];
     $21 = HEAPF32[($1 + 1564 | 0) >> 2];
     label4 : while (1) {
      $6 = HEAP32[$7 >> 2];
      $3 = Math_fround(($6 & 255 | 0) >>> 0);
      $5 = Math_fround((($6 >>> 8 | 0) & 255 | 0) >>> 0);
      $9 = Math_fround((($6 >>> 16 | 0) & 255 | 0) >>> 0);
      $4 = $5 > $9 ? $5 : $9;
      $12 = $3 > $4 ? $3 : $4;
      $4 = Math_fround(Math_fround($12 + Math_fround(-17.0)) / Math_fround(46.0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
      $16 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
      $4 = Math_fround(Math_fround(Math_fround($11 | 0) - $21) / $23);
      $4 = Math_fround(Math_fround(Math_fround(Math_fround($4 * $4) + $19) + Math_fround(-.949999988079071)) / Math_fround(.06999999284744263));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
      $16 = Math_fround($16 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)))));
      $4 = $5 < $9 ? $5 : $9;
      $4 = Math_fround(Math_fround(Math_fround(Math_fround($12 - ($3 < $4 ? $3 : $4)) / Math_fround($12 + Math_fround(1.0))) + Math_fround(-.12999999523162842)) / Math_fround(.3700000047683716));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
      $4 = Math_fround($16 * Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4))));
      if (!($4 <= Math_fround(0.0))) {
       $12 = Math_fround($4 * Math_fround(.9599999785423279));
       $6 = (($11 >> 3 | 0) << 2 | 0) + $15 | 0;
       $4 = HEAPF32[($6 + 388 | 0) >> 2];
       $16 = $12;
       $12 = Math_fround(Math_fround(($11 & 7 | 0) >>> 0) * Math_fround(.125));
       $26 = Math_fround(Math_fround(Math_fround(HEAPF32[($6 + 392 | 0) >> 2] - $4) * $12) + $4);
       $4 = HEAPF32[$6 >> 2];
       $4 = Math_fround(Math_fround(Math_fround(HEAPF32[($6 + 4 | 0) >> 2] - $4) * $12) + $4);
       $4 = Math_fround(Math_fround($16 * Math_fround(Math_fround(Math_fround($26 - $4) * $25) + $4)) + Math_fround(1.0));
       $5 = Math_fround($4 * $5);
       $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
       $3 = Math_fround($4 * $3);
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $6 = ~~($5 > Math_fround(255.0) ? Math_fround(255.0) : $5) >>> 0 << 8 | 0 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0;
       $3 = Math_fround($4 * $9);
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       HEAP32[$7 >> 2] = $6 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $13 = HEAP32[($1 + 8 | 0) >> 2];
      }
      $7 = $7 + 4 | 0;
      $11 = $11 + 1 | 0;
      if (($13 | 0) > ($11 | 0)) {
       continue label4
      }
      break label4;
     };
     $7 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $8 = $8 + 3072 | 0;
    $3 = Math_fround($7 | 0);
    $12 = $3 > $20 ? $20 : $3;
    $10 = $10 + 1 | 0;
    $3 = Math_fround($10 | 0);
    if ($12 > $3) {
     continue label5
    }
    break label5;
   };
  }
  if (($14 | 0) <= (431 | 0)) {
   $15 = $0 + 1327104 | 0;
   $0 = $15 + Math_imul($14, 3072) | 0;
   $16 = Math_fround($14 - 12 | 0 | 0);
   $26 = Math_fround((432 - $14 | 0) >>> 0);
   $17 = $14;
   label7 : while (1) {
    $3 = Math_fround(Math_fround($17 - $14 | 0 | 0) / $26);
    $9 = Math_fround($3 * Math_fround(-.2199999988079071));
    $5 = Math_fround($3 / Math_fround(.07999999821186066));
    $5 = $5 < Math_fround(0.0) ? Math_fround(0.0) : $5;
    $5 = $5 > Math_fround(1.0) ? Math_fround(1.0) : $5;
    $19 = Math_fround(Math_fround($9 + Math_fround(.47999998927116394)) * Math_fround(Math_fround($5 * $5) * Math_fround(Math_fround(3.0) - Math_fround($5 + $5))));
    $12 = Math_fround($16 + Math_fround($3 * Math_fround(-158.0)));
    $5 = Math_fround(Math_fround($3 * Math_fround(9.0)) + Math_fround(2.0));
    $23 = Math_fround($12 - $5);
    $21 = Math_fround($12 + $5);
    $25 = Math_fround(Math_fround($17 | 0) * Math_fround(.1599999964237213));
    $20 = Math_fround($9 + Math_fround(1.0));
    $13 = 0;
    $11 = $0;
    label6 : while (1) {
     $3 = HEAPF32[($1 + 1564 | 0) >> 2];
     $9 = Math_fround($13 >>> 0);
     $4 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($9 * Math_fround(.04699999839067459)) + $25))));
     $3 = Math_fround(Math_fround($4 + $4) + Math_fround($3 + Math_fround(Math_fround($9 - $3) * $20)));
     $7 = sample($15, $3, $12);
     $6 = sample($15, Math_fround($5 + $3), $21);
     $10 = sample($15, Math_fround($3 - $5), $23);
     $8 = ($6 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($10 >>> 16 | 0) & 255 | 0) - $8 | 0 | 0) * Math_fround(.5)) + Math_fround($8 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $18 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0;
     $8 = ($6 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($10 >>> 8 | 0) & 255 | 0) - $8 | 0 | 0) * Math_fround(.5)) + Math_fround($8 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $8 = $18 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0) | 0;
     $6 = $6 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(($10 & 255 | 0) - $6 | 0 | 0) * Math_fround(.5)) + Math_fround($6 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $6 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
     $10 = $8 | $6 | 0;
     $8 = ($7 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($10 >>> 16 | 0) & 255 | 0) - $8 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($8 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $8 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0;
     $18 = ($10 >>> 8 | 0) & 255 | 0;
     $10 = ($7 >>> 8 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround($18 - $10 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($10 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $10 = $8 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0) | 0;
     $7 = $7 & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround(($6 & 255 | 0) - $7 | 0 | 0) * Math_fround(.6499999761581421)) + Math_fround($7 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $8 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
     $18 = $10 | $8 | 0;
     $7 = HEAP32[$11 >> 2];
     $6 = ($7 >>> 8 | 0) & 255 | 0;
     $10 = $7 & 255 | 0;
     $3 = Math_fround(Math_fround(($6 + $10 | 0) - 2 | 0 | 0) / Math_fround(18.0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
     $3 = Math_fround($19 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
     $9 = Math_fround(Math_fround(Math_fround((($18 >>> 8 | 0) & 255 | 0) - $6 | 0 | 0) * $3) + Math_fround($6 >>> 0));
     $9 = $9 < Math_fround(0.0) ? Math_fround(0.0) : $9;
     $6 = ~~($9 > Math_fround(255.0) ? Math_fround(255.0) : $9) >>> 0 << 8 | 0;
     $9 = Math_fround(Math_fround(Math_fround(($8 & 255 | 0) - $10 | 0 | 0) * $3) + Math_fround($10 >>> 0));
     $9 = $9 < Math_fround(0.0) ? Math_fround(0.0) : $9;
     $7 = ($7 >>> 16 | 0) & 255 | 0;
     $3 = Math_fround(Math_fround(Math_fround((($18 >>> 16 | 0) & 255 | 0) - $7 | 0 | 0) * $3) + Math_fround($7 >>> 0));
     $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
     HEAP32[$11 >> 2] = $6 | ~~($9 > Math_fround(255.0) ? Math_fround(255.0) : $9) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
     $11 = $11 + 4 | 0;
     $13 = $13 + 1 | 0;
     if (($13 | 0) != (768 | 0)) {
      continue label6
     }
     break label6;
    };
    $0 = $0 + 3072 | 0;
    $17 = $17 + 1 | 0;
    if (($17 | 0) != (432 | 0)) {
     continue label7
    }
    break label7;
   };
  }
 }

 function water($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0.0, $7 = Math_fround(0), $8 = Math_fround(0), $9 = 0, $10 = 0, $11 = 0, $12 = 0, $13 = 0, $14 = 0, $15 = Math_fround(0), $16 = 0, $17 = Math_fround(0), $18 = 0, $19 = 0, $20 = Math_fround(0), $21 = 0, $22 = 0, $23 = 0, $24 = 0, $25 = 0.0, $26 = 0.0, $27 = 0.0, $28 = 0.0, $29 = 0.0, $30 = 0.0, $31 = Math_fround(0), $32 = 0.0, $33 = Math_fround(0), $34 = 0.0, $35 = Math_fround(0), $36 = Math_fround(0), $37 = Math_fround(0), $38 = Math_fround(0), $39 = Math_fround(0), $40 = Math_fround(0), $41 = Math_fround(0);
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
  $9 = 28;
  $21 = $1 + 28 | 0;
  $10 = 432;
  label : while (1) {
   $13 = HEAPU16[($1 + $9 | 0) >> 1];
   $10 = $10 >>> 0 < $13 >>> 0 ? $10 : $13;
   $9 = $9 + 2 | 0;
   if (($9 | 0) != (1564 | 0)) {
    continue label
   }
   break label;
  };
  if ($10 >>> 0 <= 431 >>> 0) {
   $4 = Math_fround(Math_fround(($3 > Math_fround(1.2999999523162842) ? Math_fround(1.2999999523162842) : $3) * Math_fround(61.0)) + Math_fround(132.0));
   $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
   $9 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
   $22 = $9 & 255 | 0;
   $23 = ($9 >>> 8 | 0) & 198 | 0 | 57 | 0;
   $19 = $0 + 1327104 | 0;
   $16 = $19 + Math_imul($10, 3072) | 0;
   $24 = $0 + 2671408 | 0;
   $25 = $2 * -.44723;
   $26 = $2 * .31831;
   $27 = $2 * -.17348;
   $28 = $2 * -.23714;
   $29 = $2 * .27056;
   $30 = $2 * -.17507;
   $20 = Math_fround(($10 - 1 | 0) >>> 0);
   $31 = Math_fround((432 - $10 | 0) >>> 0);
   $2 = -$2;
   $32 = $2 * .33104;
   $33 = Math_fround($3 * Math_fround(8.0));
   $34 = $2 * .17507;
   $14 = $10;
   label2 : while (1) {
    $2 = +($14 >>> 0);
    $6 = $2 * .03358 + $30;
    $4 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($6 - Math_floor($6)) * Math_fround(6.2831854820251465)))));
    $6 = $2 * .07639 + $29;
    $8 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($6 - Math_floor($6)) * Math_fround(6.2831854820251465)))));
    $6 = $2 * .04934 + $28;
    $7 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($6 - Math_floor($6)) * Math_fround(6.2831854820251465)))));
    $15 = HEAPF32[($1 + 1564 | 0) >> 2];
    $6 = $2 * .05252 + $27;
    $17 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($6 - Math_floor($6)) * Math_fround(6.2831854820251465)))));
    $3 = Math_fround(Math_fround(($14 - $10 | 0) >>> 0) / $31);
    $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
    $6 = $2 * .13846 + $26;
    $17 = Math_fround(Math_fround(Math_fround($3 * Math_fround(6.0)) * Math_fround(sinf(Math_fround(Math_fround(Math_fround($6 - Math_floor($6)) * Math_fround(6.2831854820251465)))))) + Math_fround(Math_fround($17 * Math_fround(Math_fround($3 * Math_fround(16.0)) + Math_fround(5.0))) + Math_fround($15 + Math_fround($3 * Math_fround(10.0)))));
    $35 = Math_fround(Math_fround($3 + Math_fround(.36000001430511475)) * Math_fround(Math_fround($4 * Math_fround(2.5999999046325684)) + Math_fround($8 * Math_fround(1.2000000476837158))));
    $15 = Math_fround($14 >>> 0);
    $6 = $32 + +Math_fround(Math_fround(Math_fround($3 * Math_fround(-.18000000715255737)) + Math_fround(1.149999976158142)) * $15) / 6.2831853;
    $2 = $2 * .28011 + $25;
    $36 = Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($6 - Math_floor($6)) * Math_fround(6.2831854820251465))))) + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.47999998927116394)));
    $37 = Math_fround(Math_fround($3 * Math_fround(-.46000000834465027)) + Math_fround(1.0));
    $38 = Math_fround($33 + Math_fround(Math_fround($3 * Math_fround(47.0)) + Math_fround(12.0)));
    $39 = Math_fround($7 * Math_fround(.7099999785423279));
    $40 = Math_fround($15 * Math_fround(.1599999964237213));
    $13 = 0;
    $41 = Math_fround($3 * Math_fround(-54.0));
    $18 = $16;
    $9 = $21;
    label1 : while (1) {
     $5 = $14 - HEAPU16[$9 >> 1] | 0;
     if (($5 | 0) > (0 | 0)) {
      $3 = Math_fround(Math_fround($5 >>> 0) / Math_fround(6.0));
      $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
      $3 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
      $4 = Math_fround($13 >>> 0);
      $5 = sample($0, Math_fround(Math_fround($35 * $3) + $4), Math_fround(Math_fround($39 * $3) + $15));
      $7 = Math_fround($4 - $17);
      $8 = Math_fround($7 / $38);
      block4 : {
       if (!(Math_fround(Math_abs($8)) < Math_fround(2.200000047683716))) {
        break block4
       }
       if (!$10) {
        break block4
       }
       $11 = ($5 >>> 16 | 0) & 255 | 0;
       $8 = Math_fround(Math_fround($8 * $8) * Math_fround(256.0));
       $8 = Math_fround($37 * Math_fround($3 * HEAPF32[((~~($8 > Math_fround(4096.0) ? Math_fround(4096.0) : $8) << 2 | 0) + $24 | 0) >> 2]));
       $3 = Math_fround($41 + Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] + Math_fround(-8.0)));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $12 = Math_imul(~~($3 > $20 ? $20 : $3), 3072) + $19 | 0;
       $3 = Math_fround(Math_fround($7 * Math_fround(.8100000023841858)) + HEAPF32[($1 + 1564 | 0) >> 2]);
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $8 = Math_fround($8 * Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($12 + (~~($3 > Math_fround(767.0) ? Math_fround(767.0) : $3) << 2 | 0) | 0) >> 0] >>> 0) * Math_fround(.4399999976158142)) / Math_fround(255.0)) + Math_fround(.44999998807907104)));
       $2 = $34 + +Math_fround(Math_fround($4 * Math_fround(.027000000700354576)) + $40) / 6.2831853;
       $4 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.3400000035762787)) + $36);
       $3 = Math_fround(Math_fround($4 + Math_fround(.3199999928474426)) / Math_fround(1.1399999856948853));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($8 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
       $7 = Math_fround(Math_fround(Math_fround($23 - $11 | 0 | 0) * $3) + Math_fround($11 >>> 0));
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $12 = ~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 16 | 0;
       $11 = ($5 >>> 8 | 0) & 255 | 0;
       $7 = Math_fround(Math_fround(Math_fround($22 - $11 | 0 | 0) * $3) + Math_fround($11 >>> 0));
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $5 = $5 & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(253 - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $5 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0;
       $11 = $12 | (~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 8 | 0) | 0 | $5 | 0;
       $12 = ($11 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround($4 + Math_fround(-.6700000166893005)) / Math_fround(.5999999642372131));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround(Math_fround($8 * Math_fround(.6299999952316284)) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))));
       $4 = Math_fround(Math_fround(Math_fround(215 - $12 | 0 | 0) * $3) + Math_fround($12 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $12 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $5 = $5 & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround(($5 ^ 255 | 0) >>> 0) * $3) + Math_fround($5 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = ($11 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(132 - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $5 = $12 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
      }
      HEAP32[$18 >> 2] = $5;
     }
     $18 = $18 + 4 | 0;
     $9 = $9 + 2 | 0;
     $13 = $13 + 1 | 0;
     if (($13 | 0) != (768 | 0)) {
      continue label1
     }
     break label1;
    };
    $16 = $16 + 3072 | 0;
    $14 = $14 + 1 | 0;
    if (($14 | 0) != (432 | 0)) {
     continue label2
    }
    break label2;
   };
  }
 }

 function displace($0, $1, $2) {
  var $3 = Math_fround(0), $4 = 0, $5 = Math_fround(0), $6 = 0, $7 = 0, $8 = Math_fround(0), $9 = 0, $10 = 0, $11 = 0.0, $12 = Math_fround(0), $13 = 0, $14 = Math_fround(0), $15 = Math_fround(0), $16 = Math_fround(0), wasm2js_i32$0 = 0, wasm2js_i32$1 = 0;
  block2 : {
   block1 : {
    if ((HEAP32[$1 >> 2] | 0) == (7 | 0)) {
     $11 = $2 * .23714 + -.035;
     $2 = $2 * .47428 + .097;
     $8 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($11 - Math_floor($11)) * Math_fround(6.2831854820251465))))) * Math_fround(.6600000262260437)) + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.27000001072883606)));
     break block1;
    }
    $4 = $0 + 2671408 | 0;
    $2 = $2 * .0625 + .4;
    $3 = Math_fround($2 - Math_floor($2));
    $5 = Math_fround(Math_fround($3 + Math_fround(-.6140000224113464)) / Math_fround(.008999999612569809));
    $5 = Math_fround(Math_fround($5 * $5) * Math_fround(256.0));
    $3 = Math_fround(Math_fround($3 + Math_fround(-.6000000238418579)) / Math_fround(.00800000037997961));
    $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
    $8 = Math_fround(Math_fround(HEAPF32[($4 + (~~($5 > Math_fround(4096.0) ? Math_fround(4096.0) : $5) << 2 | 0) | 0) >> 2] * Math_fround(-.5099999904632568)) + HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $4 | 0) >> 2]);
   }
   if (Math_fround(Math_abs($8)) < Math_fround(.017999999225139618)) {
    break block2
   }
   $7 = HEAP32[($1 + 12 | 0) >> 2];
   $6 = HEAP32[($1 + 16 | 0) >> 2];
   if (($7 | 0) >= ($6 | 0)) {
    break block2
   }
   $13 = $0 + 2671408 | 0;
   $9 = ($0 + Math_imul($7, 3072) | 0) + 1327104 | 0;
   $10 = HEAP32[($1 + 8 | 0) >> 2];
   label1 : while (1) {
    $4 = HEAP32[($1 + 4 | 0) >> 2];
    if (($4 | 0) < ($10 | 0)) {
     $6 = ($4 << 2 | 0) + $9 | 0;
     $12 = Math_fround($7 | 0);
     $3 = Math_fround(Math_fround($12 - HEAPF32[($1 + 1568 | 0) >> 2]) / HEAPF32[($1 + 1576 | 0) >> 2]);
     $14 = Math_fround($3 * $3);
     $15 = HEAPF32[($1 + 1572 | 0) >> 2];
     $16 = HEAPF32[($1 + 1564 | 0) >> 2];
     label : while (1) {
      $5 = Math_fround($4 | 0);
      $3 = Math_fround(Math_fround($5 - $16) / $15);
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $14) * Math_fround(256.0));
      $3 = HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $13 | 0) >> 2];
      if (!($3 < Math_fround(.02500000037252903))) {
       (wasm2js_i32$0 = $6, wasm2js_i32$1 = sample($0, Math_fround(Math_fround(Math_fround($8 * HEAPF32[($1 + 1580 | 0) >> 2]) * $3) + $5), Math_fround(Math_fround(Math_fround($8 * HEAPF32[($1 + 1584 | 0) >> 2]) * $3) + $12))), HEAP32[wasm2js_i32$0 >> 2] = wasm2js_i32$1;
       $10 = HEAP32[($1 + 8 | 0) >> 2];
      }
      $6 = $6 + 4 | 0;
      $4 = $4 + 1 | 0;
      if (($10 | 0) > ($4 | 0)) {
       continue label
      }
      break label;
     };
     $6 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $9 = $9 + 3072 | 0;
    $7 = $7 + 1 | 0;
    if (($6 | 0) > ($7 | 0)) {
     continue label1
    }
    break label1;
   };
  }
 }

 function glint($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = 0, $8 = 0, $9 = 0, $10 = 0.0, $11 = Math_fround(0), $12 = 0, $13 = 0, $14 = Math_fround(0), $15 = Math_fround(0), $16 = Math_fround(0), $17 = Math_fround(0), $18 = Math_fround(0), $19 = Math_fround(0), $20 = Math_fround(0);
  $10 = $2 * .17825;
  $3 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($10 - Math_floor($10)) * Math_fround(6.2831854820251465)))));
  $2 = $2 * .38356;
  $4 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
  if (HEAP32[($0 + 2761404 | 0) >> 2]) {
   $11 = HEAPF32[($0 + 3176768 | 0) >> 2]
  } else {
   $11 = Math_fround(.800000011920929)
  }
  $6 = HEAP32[($1 + 12 | 0) >> 2];
  $5 = HEAP32[($1 + 16 | 0) >> 2];
  if (($6 | 0) < ($5 | 0)) {
   $12 = $0 + 2671408 | 0;
   $9 = ($0 + Math_imul($6, 3072) | 0) + 1327104 | 0;
   $0 = HEAP32[($1 + 8 | 0) >> 2];
   $14 = Math_fround(Math_fround(Math_fround($4 * Math_fround(.5400000214576721)) + $3) * Math_fround(-5.0));
   label1 : while (1) {
    $7 = HEAP32[($1 + 4 | 0) >> 2];
    if (($7 | 0) < ($0 | 0)) {
     $5 = ($7 << 2 | 0) + $9 | 0;
     $3 = Math_fround(Math_fround($6 | 0) - HEAPF32[($1 + 1568 | 0) >> 2]);
     $4 = Math_fround($3 / HEAPF32[($1 + 1576 | 0) >> 2]);
     $15 = Math_fround($4 * $4);
     $16 = HEAPF32[($1 + 1572 | 0) >> 2];
     $17 = HEAPF32[($1 + 1564 | 0) >> 2];
     $18 = Math_fround($3 * Math_fround(-.20999999344348907));
     label : while (1) {
      $4 = Math_fround(Math_fround($7 | 0) - $17);
      $3 = Math_fround(Math_fround($14 + Math_fround($18 + $4)) / Math_fround(3.4000000953674316));
      $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
      $19 = Math_fround(Math_fround(HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $12 | 0) >> 2] * Math_fround(1.399999976158142)) + Math_fround(.15000000596046448));
      $8 = HEAP32[$5 >> 2];
      $0 = $8 & 255 | 0;
      $3 = Math_fround(Math_fround($0 - 65 | 0 | 0) / Math_fround(120.0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
      $20 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
      $3 = Math_fround($4 / $16);
      $3 = Math_fround(Math_fround(Math_fround($3 * $3) + $15) * Math_fround(256.0));
      $4 = HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $12 | 0) >> 2];
      $13 = ($8 >>> 16 | 0) & 255 | 0;
      $3 = Math_fround(Math_fround(Math_fround(Math_fround($0 - $13 | 0 | 0) / Math_fround(($0 + 1 | 0) >>> 0)) + Math_fround(-.36000001430511475)) / Math_fround(.3999999761581421));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
      $3 = Math_fround($19 * Math_fround($11 * Math_fround($20 * Math_fround($4 * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))))));
      $4 = Math_fround(Math_fround($3 * Math_fround(83.0)) + Math_fround((($8 >>> 8 | 0) & 255 | 0) >>> 0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $8 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
      $4 = Math_fround(Math_fround($3 * Math_fround(94.0)) + Math_fround($0 >>> 0));
      $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
      $3 = Math_fround(Math_fround($3 * Math_fround(56.0)) + Math_fround($13 >>> 0));
      $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
      HEAP32[$5 >> 2] = $8 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
      $5 = $5 + 4 | 0;
      $7 = $7 + 1 | 0;
      $0 = HEAP32[($1 + 8 | 0) >> 2];
      if (($7 | 0) < ($0 | 0)) {
       continue label
      }
      break label;
     };
     $5 = HEAP32[($1 + 16 | 0) >> 2];
    }
    $9 = $9 + 3072 | 0;
    $6 = $6 + 1 | 0;
    if (($5 | 0) > ($6 | 0)) {
     continue label1
    }
    break label1;
   };
  }
 }

 function contours($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = Math_fround(0), $8 = Math_fround(0), $9 = Math_fround(0), $10 = 0.0, $11 = 0, $12 = 0, $13 = 0.0, $14 = Math_fround(0), $15 = Math_fround(0), $16 = 0, $17 = 0.0, $18 = 0, $19 = Math_fround(0), $20 = 0, $21 = 0, $22 = 0, $23 = 0, $24 = Math_fround(0), $25 = 0, $26 = 0, $27 = 0, $28 = 0, $29 = 0, $30 = 0.0, $31 = 0.0, $32 = 0.0, $33 = Math_fround(0), $34 = 0, wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
  $23 = __stack_pointer - 176 | 0;
  __stack_pointer = $23;
  $10 = $2 * .0625;
  $17 = $10 + $10;
  $14 = HEAPF32[($1 + 1576 | 0) >> 2];
  $8 = HEAPF32[($1 + 1568 | 0) >> 2];
  $15 = HEAPF32[($1 + 1572 | 0) >> 2];
  $9 = HEAPF32[($1 + 1564 | 0) >> 2];
  $2 = 0.0;
  $11 = 0;
  $5 = 0;
  label : while (1) {
   $4 = HEAPF32[($1 + 1564 | 0) >> 2];
   $3 = HEAPF32[($1 + 1572 | 0) >> 2];
   $6 = $11 + $23 | 0;
   $13 = $17 + $2 * .39;
   (wasm2js_i32$0 = $6, wasm2js_f32$0 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($13 - Math_floor($13)) * Math_fround(6.2831854820251465))))) * Math_fround(18.0)) + Math_fround($4 + Math_fround(Math_fround($3 * Math_fround($5 - 3 | 0 | 0)) * Math_fround(.10999999940395355))))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
   $12 = $5 & 1 | 0;
   $13 = $10 * +(($12 | 2 | 0) >>> 0) + $2 * .391;
   $4 = Math_fround($13 - Math_floor($13));
   HEAPF32[($6 + 4 | 0) >> 2] = Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] + Math_fround(-6.0)) + Math_fround(Math_fround($4 * HEAPF32[($1 + 1576 | 0) >> 2]) * Math_fround(-.8999999761581421)));
   $13 = $2 * .21 + $17;
   (wasm2js_i32$0 = $6 + 8 | 0, wasm2js_f32$0 = Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($13 - Math_floor($13)) * Math_fround(6.2831854820251465))))) * Math_fround(6.0)) + Math_fround(Math_fround($4 * Math_fround(17.0)) + Math_fround(22.0)))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
   $3 = Math_fround($4 / Math_fround(.15000000596046448));
   $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
   $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
   $4 = Math_fround(Math_fround($4 + Math_fround(-.75)) * Math_fround(4.0));
   $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
   $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
   HEAPF32[($6 + 12 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(($12 ? 1 : -1) | 0) * Math_fround(2.25)) * Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))) * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)))));
   $5 = $5 + 1 | 0;
   $2 = $2 + 1.0;
   $11 = $11 + 16 | 0;
   if (($11 | 0) != (112 | 0)) {
    continue label
   }
   break label;
  };
  $4 = HEAPF32[($1 + 1572 | 0) >> 2];
  $2 = 0.0;
  $5 = -2;
  $6 = $23 + 112 | 0;
  $11 = 65584;
  label1 : while (1) {
   HEAPF32[$6 >> 2] = Math_fround(Math_fround(Math_fround($4 * Math_fround($5 | 0)) * Math_fround(.17000000178813934)) + HEAPF32[($1 + 1564 | 0) >> 2]);
   $3 = HEAPF32[($1 + 1576 | 0) >> 2];
   $12 = $5 + 2 | 0;
   $17 = $10 * +((($12 & 1 | 0) + 3 | 0) >>> 0) + $2 * .27;
   $7 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($17 - Math_floor($17)) * Math_fround(6.2831854820251465)))));
   $4 = HEAPF32[($1 + 1572 | 0) >> 2];
   HEAPF32[($6 + 8 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(($12 >>> 0 < 3 >>> 0 ? $12 : $5 - 1 | 0) >>> 0) * Math_fround(.013000000268220901)) + Math_fround(.08799999952316284)) * $4);
   HEAPF32[($6 + 4 | 0) >> 2] = Math_fround(Math_fround($3 * HEAPF32[$11 >> 2]) * Math_fround(Math_fround($7 * Math_fround(.12999999523162842)) + Math_fround(.949999988079071)));
   $11 = $11 + 4 | 0;
   $6 = $6 + 12 | 0;
   $2 = $2 + 1.0;
   $5 = $5 + 1 | 0;
   if (($5 | 0) != (3 | 0)) {
    continue label1
   }
   break label1;
  };
  $4 = Math_fround($15 * Math_fround(.7400000095367432));
  $3 = Math_fround(Math_fround($9 - $4) * Math_fround(.25));
  $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
  $20 = ~~($3 > Math_fround(192.0) ? Math_fround(192.0) : $3);
  $4 = Math_fround(Math_fround(Math_fround($4 + $9) * Math_fround(.25)) + Math_fround(1.0));
  $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
  $25 = ~~($4 > Math_fround(192.0) ? Math_fround(192.0) : $4);
  $4 = Math_fround(Math_fround($8 + Math_fround($14 * Math_fround(-1.1799999475479126))) * Math_fround(.25));
  $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
  $18 = ~~($4 > Math_fround(108.0) ? Math_fround(108.0) : $4);
  $4 = Math_fround(Math_fround(Math_fround($8 + Math_fround(9.0)) * Math_fround(.25)) + Math_fround(1.0));
  $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
  $26 = ~~($4 > Math_fround(108.0) ? Math_fround(108.0) : $4);
  if (($18 | 0) <= ($26 | 0)) {
   $28 = $0 + 2791048 | 0;
   $13 = $10 * -6.0;
   $30 = $10 * -3.0;
   $31 = $10 * -7.0;
   $32 = $10 * -4.0;
   $11 = $0 + 2671408 | 0;
   $21 = $18;
   label5 : while (1) {
    if (($20 | 0) <= ($25 | 0)) {
     $16 = Math_imul($21, 772) + $28 | 0;
     $24 = Math_fround($21 << 2 | 0 | 0);
     $12 = $20;
     label4 : while (1) {
      $27 = $12 << 2 | 0;
      $9 = Math_fround($27 | 0);
      $6 = 0;
      $7 = $24;
      label2 : while (1) {
       $5 = $6 + $23 | 0;
       $14 = HEAPF32[$5 >> 2];
       $4 = Math_fround($9 - $14);
       $15 = HEAPF32[($5 + 4 | 0) >> 2];
       $3 = Math_fround($7 - $15);
       $8 = HEAPF32[($5 + 8 | 0) >> 2];
       $8 = Math_fround(Math_fround(Math_fround($4 * $4) + Math_fround($3 * $3)) / Math_fround($8 * $8));
       if (!($8 > Math_fround(5.5))) {
        $7 = Math_fround($8 * Math_fround(256.0));
        $7 = Math_fround(HEAPF32[($5 + 12 | 0) >> 2] * HEAPF32[((~~($7 > Math_fround(4096.0) ? Math_fround(4096.0) : $7) << 2 | 0) + $11 | 0) >> 2]);
        $8 = Math_fround(sinf(Math_fround($7)));
        $9 = Math_fround(cosf(Math_fround($7)));
        $7 = Math_fround(Math_fround($3 * $9) + Math_fround(Math_fround($4 * $8) + $15));
        $9 = Math_fround(Math_fround(Math_fround($4 * $9) + $14) - Math_fround($3 * $8));
       }
       $6 = $6 + 16 | 0;
       if (($6 | 0) != (112 | 0)) {
        continue label2
       }
       break label2;
      };
      $4 = Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - $7) / HEAPF32[($1 + 1576 | 0) >> 2]);
      $2 = +$4;
      $10 = $2 * 1.12 + $32;
      $3 = Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($10 - Math_floor($10)) * Math_fround(6.2831854820251465))))) * Math_fround(15.0));
      $2 = $2 * 2.15 + $31;
      $9 = Math_fround($9 - Math_fround($4 * Math_fround($3 + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(11.0)))));
      $2 = 0.0;
      $8 = Math_fround(0.0);
      $5 = 0;
      label3 : while (1) {
       $6 = $5 + ($23 + 112 | 0) | 0;
       $4 = Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - $7) / HEAPF32[($6 + 4 | 0) >> 2]);
       block3 : {
        if ($4 <= Math_fround(-.03700000047683716)) {
         break block3
        }
        if ($4 >= Math_fround(1.1200000047683716)) {
         break block3
        }
        $3 = Math_fround(Math_fround($4 + Math_fround(.03799999877810478)) / Math_fround(.07799999415874481));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $19 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
        $3 = Math_fround(Math_fround($4 + Math_fround(-.6600000262260437)) / Math_fround(.4399999976158142));
        $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
        $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
        $3 = Math_fround($19 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)))));
        $14 = HEAPF32[$6 >> 2];
        $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
        $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
        $10 = +$4;
        $17 = $2 * .26 + ($10 * 1.18 + $30);
        $15 = Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($17 - Math_floor($17)) * Math_fround(6.2831854820251465))))) * Math_fround(19.0));
        $19 = $3;
        $10 = $2 * .43 + ($10 * 1.63 + $13);
        $3 = Math_fround(Math_fround($9 - Math_fround(Math_fround(Math_fround($4 * Math_fround(12.0)) * $4) + Math_fround($14 + Math_fround($4 * Math_fround($15 + Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($10 - Math_floor($10)) * Math_fround(6.2831854820251465))))) * Math_fround(13.0))))))) / Math_fround(Math_fround(HEAPF32[($6 + 8 | 0) >> 2] * Math_fround(Math_fround($4 * Math_fround(-.800000011920929)) + Math_fround(1.0))) + Math_fround(1.600000023841858)));
        $3 = Math_fround(Math_fround($3 * $3) * Math_fround(256.0));
        $8 = Math_fround(Math_fround(Math_fround($19 * HEAPF32[((~~($3 > Math_fround(4096.0) ? Math_fround(4096.0) : $3) << 2 | 0) + $11 | 0) >> 2]) * Math_fround(Math_fround($4 * Math_fround(-.6000000238418579)) + Math_fround(1.0))) + $8);
       }
       $2 = $2 + 1.0;
       $5 = $5 + 12 | 0;
       if (($5 | 0) != (60 | 0)) {
        continue label3
       }
       break label3;
      };
      HEAPF32[($16 + $27 | 0) >> 2] = $8;
      $5 = ($12 | 0) == ($25 | 0);
      $12 = $12 + 1 | 0;
      if (!$5) {
       continue label4
      }
      break label4;
     };
    }
    $5 = ($21 | 0) == ($26 | 0);
    $21 = $21 + 1 | 0;
    if (!$5) {
     continue label5
    }
    break label5;
   };
  }
  $22 = $18 << 2 | 0;
  $29 = $26 << 2 | 0;
  if (($22 | 0) < ($29 | 0)) {
   $18 = ($0 + (Math_imul($18, 12288) + ($20 << 4 | 0) | 0) | 0) + 1327104 | 0;
   $21 = $0 + 2671408 | 0;
   $26 = $0 + 2654208 | 0;
   $28 = $0 + 2655024 | 0;
   $0 = $0 + 2791048 | 0;
   $27 = $25 << 2 | 0;
   $20 = $20 << 2 | 0;
   label7 : while (1) {
    if (($20 | 0) < ($27 | 0)) {
     $14 = Math_fround(Math_fround(($22 & 3 | 0) >>> 0) * Math_fround(.25));
     $25 = Math_imul($22 >>> 2 | 0, 772) + $0 | 0;
     $33 = Math_fround($22 | 0);
     $11 = $18;
     $5 = $20;
     label6 : while (1) {
      $6 = ($5 & -4 | 0) + $25 | 0;
      $15 = HEAPF32[($6 + 776 | 0) >> 2];
      $19 = HEAPF32[($6 + 4 | 0) >> 2];
      $8 = HEAPF32[$6 >> 2];
      $9 = Math_fround($19 - $8);
      $7 = Math_fround(Math_fround(($5 & 3 | 0) >>> 0) * Math_fround(.25));
      $4 = Math_fround(Math_fround($9 * $7) + $8);
      $3 = HEAPF32[($6 + 772 | 0) >> 2];
      $24 = Math_fround($15 - $3);
      $4 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($24 * $7) + $3) - $4) * $14) + $4);
      if (!($4 < Math_fround(.007000000216066837))) {
       $9 = Math_fround(Math_fround(Math_fround(Math_fround($24 - $9) * $14) + $9) * Math_fround(.25));
       $3 = Math_fround($3 - $8);
       $3 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($15 - $19) - $3) * $7) + $3) * Math_fround(.25));
       $8 = Math_fround(Math_sqrt(Math_fround(Math_fround($9 * $9) + Math_fround($3 * $3))));
       $3 = Math_fround(Math_fround(Math_fround(Math_fround($9 + Math_fround($3 * Math_fround(-.47999998927116394))) / Math_fround($8 + Math_fround(9.999999747378752e-06))) * Math_fround(.699999988079071)) + Math_fround(.4399999976158142));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = Math_fround(Math_fround(($3 > Math_fround(1.0) ? Math_fround(1.0) : $3) * Math_fround(.4399999976158142)) + Math_fround(Math_fround($4 * Math_fround(.6000000238418579)) + Math_fround(Math_fround(Math_fround(HEAPF32[($1 + 1568 | 0) >> 2] - $33) * Math_fround(.25999999046325684)) / HEAPF32[($1 + 1576 | 0) >> 2])));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $6 = HEAP32[((~~Math_fround(($3 > Math_fround(1.0) ? Math_fround(1.0) : $3) * Math_fround(127.0)) << 2 | 0) + $26 | 0) >> 2];
       $12 = HEAP32[$11 >> 2];
       $16 = ($12 >>> 8 | 0) & 255 | 0;
       $3 = Math_fround($4 * Math_fround(1024.0));
       $7 = HEAPF32[((~~($3 > Math_fround(4095.0) ? Math_fround(4095.0) : $3) << 2 | 0) + $28 | 0) >> 2];
       $3 = Math_fround(Math_fround($7 + Math_fround(-.3199999928474426)) / Math_fround(.6000000238418579));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $24 = Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3)));
       $7 = Math_fround(Math_fround(Math_abs(Math_fround($7 - Math_fround(Math_floor(Math_fround($7 + Math_fround(.5))))))) / Math_fround(Math_fround(Math_fround($8 * Math_fround(38.0)) / Math_fround(Math_fround($4 * Math_fround(4.0)) + Math_fround(1.0))) + Math_fround(9.999999747378752e-05)));
       $3 = Math_fround(Math_fround($7 + Math_fround(-.23000000417232513)) / Math_fround(.6800000071525574));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $19 = Math_fround($4 * Math_fround(.04399999976158142));
       $4 = Math_fround(Math_fround(Math_fround($7 * $7) / Math_fround(6.0)) * Math_fround(256.0));
       $4 = Math_fround(Math_fround(Math_fround($24 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))))) * Math_fround(.9100000262260437)) + Math_fround($19 + Math_fround(HEAPF32[((~~($4 > Math_fround(4096.0) ? Math_fround(4096.0) : $4) << 2 | 0) + $21 | 0) >> 2] * Math_fround(.14000000059604645))));
       $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
       $3 = Math_fround(Math_fround(Math_fround((($6 >>> 8 | 0) & 255 | 0) - $16 | 0 | 0) * $4) + Math_fround($16 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $34 = ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 8 | 0;
       $16 = $12 & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround(($6 & 255 | 0) - $16 | 0 | 0) * $4) + Math_fround($16 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $16 = ($6 >>> 16 | 0) & 255 | 0;
       $6 = ($12 >>> 16 | 0) & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround($16 - $6 | 0 | 0) * $4) + Math_fround($6 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       HEAP32[$11 >> 2] = $34 | ~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 | 0 | (~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
      }
      $11 = $11 + 4 | 0;
      $5 = $5 + 1 | 0;
      if (($5 | 0) != ($27 | 0)) {
       continue label6
      }
      break label6;
     };
    }
    $18 = $18 + 3072 | 0;
    $22 = $22 + 1 | 0;
    if (($29 | 0) != ($22 | 0)) {
     continue label7
    }
    break label7;
   };
  }
  __stack_pointer = $23 + 176 | 0;
 }

 function woodcut($0, $1, $2) {
  var $3 = Math_fround(0), $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = Math_fround(0), $8 = 0, $9 = Math_fround(0), $10 = 0, $11 = 0, $12 = Math_fround(0), $13 = Math_fround(0), $14 = 0, $15 = 0, $16 = 0, $17 = 0, $18 = Math_fround(0), $19 = Math_fround(0), $20 = Math_fround(0), $21 = Math_fround(0), $22 = Math_fround(0), $23 = 0, $24 = 0, $25 = Math_fround(0), $26 = 0, $27 = Math_fround(0), $28 = Math_fround(0), $29 = 0, $30 = 0, wasm2js_i32$0 = 0, wasm2js_f32$0 = Math_fround(0);
  $14 = __stack_pointer - 3120 | 0;
  __stack_pointer = $14;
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
   $6 = $1 + 1620 | 0;
   $5 = 0;
   $10 = $14;
   $7 = Math_fround($9 * Math_fround(7.0));
   $13 = Math_fround($9 * Math_fround(13.0));
   label : while (1) {
    $3 = HEAPF32[($6 - 12 | 0) >> 2];
    $4 = HEAPF32[($0 + 3176768 | 0) >> 2];
    $2 = +Math_fround($7 + HEAPF32[$6 >> 2]);
    $12 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
    $2 = +Math_fround($13 + Math_fround(HEAPF32[$6 >> 2] * Math_fround(3.0)));
    (wasm2js_i32$0 = $10, wasm2js_f32$0 = Math_fround($3 * Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.09000000357627869)) + Math_fround(Math_fround($12 * Math_fround(.17000000178813934)) + Math_fround(Math_fround($4 * Math_fround(.47999998927116394)) + Math_fround(.6200000047683716)))))), HEAPF32[wasm2js_i32$0 >> 2] = wasm2js_f32$0;
    $10 = $10 + 4 | 0;
    $6 = $6 + 24 | 0;
    $5 = $5 + 1 | 0;
    if (($5 | 0) < (HEAP32[($1 + 24 | 0) >> 2] | 0)) {
     continue label
    }
    break label;
   };
  }
  $15 = HEAP32[($1 + 12 | 0) >> 2];
  if (($15 | 0) < (HEAP32[($1 + 16 | 0) >> 2] | 0)) {
   $17 = Math_imul($15, 768);
   $24 = $1 + 1564 | 0;
   $25 = Math_fround($9 * Math_fround(-12.0));
   $21 = Math_fround($9 * Math_fround(-7.0));
   $26 = $1 + 1600 | 0;
   $8 = HEAP32[($1 + 8 | 0) >> 2];
   $27 = Math_fround(Math_fround(Math_fround($20 * Math_fround(.6200000047683716)) + Math_fround(Math_fround($18 * Math_fround(.4399999976158142)) + Math_fround($19 * Math_fround(.23000000417232513)))) * Math_fround(22.399999618530273));
   $28 = Math_fround($9 * Math_fround(7.0));
   label5 : while (1) {
    $11 = HEAP32[($1 + 4 | 0) >> 2];
    if (($8 | 0) > ($11 | 0)) {
     $10 = $8 - $11 | 0;
     $6 = ($14 + 48 | 0) + ($11 << 2 | 0) | 0;
     label1 : while (1) {
      HEAP32[$6 >> 2] = 0;
      $6 = $6 + 4 | 0;
      $10 = $10 - 1 | 0;
      if ($10) {
       continue label1
      }
      break label1;
     };
    }
    if ((HEAP32[($1 + 24 | 0) >> 2] | 0) > (0 | 0)) {
     $18 = Math_fround($15 | 0);
     $5 = 0;
     label3 : while (1) {
      $6 = Math_imul($5, 24) + $26 | 0;
      $4 = Math_fround(Math_fround(HEAPF32[($6 + 4 | 0) >> 2] - $18) / HEAPF32[(($5 << 2 | 0) + $14 | 0) >> 2]);
      block4 : {
       if ($4 < Math_fround(0.0)) {
        break block4
       }
       if ($4 >= Math_fround(1.0)) {
        break block4
       }
       $12 = HEAPF32[$6 >> 2];
       $7 = HEAPF32[($6 + 16 | 0) >> 2];
       $3 = HEAPF32[($6 + 20 | 0) >> 2];
       $2 = +Math_fround(Math_fround(Math_fround($4 * Math_fround(.7699999809265137)) + $21) + $3);
       $13 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $2 = +Math_fround(Math_fround($3 * Math_fround(3.0)) + Math_fround(Math_fround($4 * Math_fround(1.2200000286102295)) + $25));
       $9 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $19 = HEAPF32[($6 + 12 | 0) >> 2];
       $2 = +Math_fround($3 + Math_fround(Math_fround($4 * Math_fround(1.149999976158142)) + $21));
       $20 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $8 = HEAP32[($1 + 8 | 0) >> 2];
       $22 = Math_fround($8 | 0);
       $12 = Math_fround(Math_fround($4 * Math_fround(Math_fround($13 * Math_fround(7.199999809265137)) + Math_fround($9 * Math_fround(4.0)))) + Math_fround($12 + Math_fround(Math_fround($4 * $4) * Math_fround($27 + $7))));
       $3 = Math_fround($4 / Math_fround(.15000000596046448));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $7 = Math_fround(Math_fround(Math_fround($19 * Math_fround(Math_fround(Math_fround(1.0) - $4) * Math_fround(Math_fround(Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))) * Math_fround(.7400000095367432)) + Math_fround(.25999999046325684)))) * Math_fround(Math_fround($20 * Math_fround(.20000000298023224)) + Math_fround(.8999999761581421))) + Math_fround(.23999999463558197));
       $3 = Math_fround(Math_fround($12 + $7) + Math_fround(1.0));
       $13 = $3 > $22 ? $22 : $3;
       $11 = HEAP32[($1 + 4 | 0) >> 2];
       $3 = Math_fround($11 | 0);
       $9 = Math_fround($12 - $7);
       $6 = ~~($3 > $9 ? $3 : $9);
       $3 = Math_fround($6 | 0);
       if (!($13 > $3)) {
        break block4
       }
       $10 = $6 + 1 | 0;
       $9 = Math_fround(Math_fround($4 * Math_fround(-.5899999737739563)) + Math_fround(1.0));
       $6 = ($14 + 48 | 0) + ($6 << 2 | 0) | 0;
       label2 : while (1) {
        $4 = HEAPF32[$6 >> 2];
        $3 = Math_fround($9 * Math_fround(Math_fround(1.0) - Math_fround(Math_fround(Math_abs(Math_fround($3 - $12))) / $7)));
        HEAPF32[$6 >> 2] = $3 < $4 ? $4 : $3;
        $6 = $6 + 4 | 0;
        $3 = Math_fround($10 | 0);
        $10 = $10 + 1 | 0;
        if ($3 < $13) {
         continue label2
        }
        break label2;
       };
      }
      $5 = $5 + 1 | 0;
      if (($5 | 0) < (HEAP32[($1 + 24 | 0) >> 2] | 0)) {
       continue label3
      }
      break label3;
     };
    }
    if (($8 | 0) > ($11 | 0)) {
     $6 = (($11 + $17 | 0) << 2 | 0) + $0 | 0;
     $10 = ($14 + 48 | 0) + ($11 << 2 | 0) | 0;
     $13 = Math_fround(Math_fround($15 | 0) * Math_fround(.17874999344348907));
     label4 : while (1) {
      $3 = HEAPF32[$10 >> 2];
      if (!($3 <= Math_fround(0.0))) {
       $5 = HEAP32[$6 >> 2];
       $4 = Math_fround($11 | 0);
       $2 = +Math_fround($4 * Math_fround(.07750000059604645));
       $2 = +Math_fround(Math_fround(Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465))))) * Math_fround(.18000000715255737)) + Math_fround($28 + Math_fround($13 + Math_fround($4 * Math_fround(.12250000238418579)))));
       $12 = Math_fround(sinf(Math_fround(Math_fround(Math_fround($2 - Math_floor($2)) * Math_fround(6.2831854820251465)))));
       $16 = $6 + 1327104 | 0;
       $29 = $16;
       $8 = (($3 < Math_fround(.2199999988079071) ? 0 : $3 < Math_fround(.5299999713897705) ? 3 : 6) << 2 | 0) + $24 | 0;
       $4 = Math_fround(Math_fround(Math_fround(Math_fround((($5 >>> 16 | 0) & 255 | 0) >>> 0) * Math_fround(.14000000059604645)) + Math_fround(Math_fround(Math_fround(($5 & 255 | 0) >>> 0) * Math_fround(.27000001072883606)) + Math_fround(Math_fround((($5 >>> 8 | 0) & 255 | 0) >>> 0) * Math_fround(.5899999737739563)))) * Math_fround(9.999999747378752e-05));
       $5 = $11 + $17 | 0;
       $5 = Math_imul(($5 >>> 16 | 0) ^ $5 | 0, 2146121005);
       $5 = Math_imul(($5 >>> 15 | 0) ^ $5 | 0, -2073254261);
       $4 = Math_fround($4 + Math_fround(Math_fround(Math_fround(Math_fround((($5 >>> 16 | 0) ^ ($5 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) * Math_fround(.06700000166893005)) + Math_fround(.9100000262260437)));
       $7 = Math_fround(HEAPF32[($8 + 8 | 0) >> 2] * $4);
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $5 = ~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 16 | 0;
       $7 = Math_fround(HEAPF32[($8 + 4 | 0) >> 2] * $4);
       $7 = $7 < Math_fround(0.0) ? Math_fround(0.0) : $7;
       $4 = Math_fround(HEAPF32[$8 >> 2] * $4);
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $8 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0;
       $23 = $5 | (~~($7 > Math_fround(255.0) ? Math_fround(255.0) : $7) >>> 0 << 8 | 0) | 0 | $8 | 0;
       $5 = HEAP32[$16 >> 2];
       $16 = ($5 >>> 8 | 0) & 255 | 0;
       $4 = Math_fround($3 / Math_fround(.09000000357627869));
       $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
       $7 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
       $4 = Math_fround(Math_fround($12 + Math_fround(-.7699999809265137)) / Math_fround(.2200000286102295));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
       $3 = Math_fround(Math_fround($3 + Math_fround(-.11999999731779099)) / Math_fround(.2199999988079071));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       $3 = $3 > Math_fround(1.0) ? Math_fround(1.0) : $3;
       $3 = Math_fround($7 * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4))) * Math_fround(-.699999988079071)) * Math_fround(Math_fround(1.0) - Math_fround(Math_fround($3 * $3) * Math_fround(Math_fround(3.0) - Math_fround($3 + $3))))) + Math_fround(1.0)));
       $4 = Math_fround(Math_fround(Math_fround((($23 >>> 8 | 0) & 255 | 0) - $16 | 0 | 0) * $3) + Math_fround($16 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $16 = ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 << 8 | 0;
       $30 = $8 & 255 | 0;
       $8 = $5 & 255 | 0;
       $4 = Math_fround(Math_fround(Math_fround($30 - $8 | 0 | 0) * $3) + Math_fround($8 >>> 0));
       $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
       $5 = ($5 >>> 16 | 0) & 255 | 0;
       $3 = Math_fround(Math_fround(Math_fround((($23 >>> 16 | 0) & 255 | 0) - $5 | 0 | 0) * $3) + Math_fround($5 >>> 0));
       $3 = $3 < Math_fround(0.0) ? Math_fround(0.0) : $3;
       HEAP32[$29 >> 2] = $16 | ~~($4 > Math_fround(255.0) ? Math_fround(255.0) : $4) >>> 0 | 0 | (~~($3 > Math_fround(255.0) ? Math_fround(255.0) : $3) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
       $8 = HEAP32[($1 + 8 | 0) >> 2];
      }
      $6 = $6 + 4 | 0;
      $10 = $10 + 4 | 0;
      $11 = $11 + 1 | 0;
      if (($8 | 0) > ($11 | 0)) {
       continue label4
      }
      break label4;
     };
    }
    $17 = $17 + 768 | 0;
    $15 = $15 + 1 | 0;
    if (($15 | 0) < (HEAP32[($1 + 16 | 0) >> 2] | 0)) {
     continue label5
    }
    break label5;
   };
  }
  __stack_pointer = $14 + 3120 | 0;
 }

 function step($0, $1) {
  var $2 = Math_fround(0), $3 = 0, $4 = Math_fround(0), $5 = 0, $6 = 0, $7 = Math_fround(0), $8 = 0, $9 = 0, $10 = 0.0, $11 = Math_fround(0), $12 = 0, $13 = 0, $14 = 0, $15 = Math_fround(0), $16 = Math_fround(0), $17 = 0, $18 = 0, $19 = 0, $20 = 0, $21 = 0, $22 = 0, $23 = 0, $24 = 0.0, $25 = 0.0, $26 = Math_fround(0), $27 = Math_fround(0), $28 = Math_fround(0), $29 = Math_fround(0), $30 = 0, $31 = 0, $32 = 0, $33 = Math_fround(0), $34 = Math_fround(0), $35 = 0, $36 = 0, $37 = 0, $38 = 0, $39 = 0, $40 = 0, $41 = 0;
  $18 = $0 + 3111748 | 0;
  $12 = $0 + 2671408 | 0;
  $24 = $1 * .9;
  $25 = $1 * 2.7;
  $30 = $0 + 3111744 | 0;
  $19 = HEAP32[($0 + 2761400 | 0) >> 2];
  $6 = 0;
  $14 = 1;
  label3 : while (1) {
   $8 = $6 << 8 | 0;
   $5 = $8 + $30 | 0;
   $3 = 0;
   label : while (1) {
    HEAP32[($3 + $5 | 0) >> 2] = 1014350479;
    $3 = $3 + 4 | 0;
    if (($3 | 0) != (256 | 0)) {
     continue label
    }
    break label;
   };
   $8 = $8 + $18 | 0;
   $9 = ($6 << 1 | 0) + 15 | 0;
   $13 = $19 + Math_imul($6, 13) | 0;
   $6 = 0;
   $10 = 0.0;
   label2 : while (1) {
    $3 = Math_imul($6, 23) + $13 | 0;
    $2 = noise($25, $3 + 9 | 0);
    $7 = Math_fround(Math_fround(Math_fround(noise($1 * ($10 * .14 + .84), $3) * Math_fround(.6800000071525574)) + Math_fround(.28999999165534973)) * Math_fround(Math_fround(noise($1 * ($10 * .4 + 5.6), $3 + 42 | 0) * Math_fround(1.3200000524520874)) + Math_fround(.3199999928474426)));
    $4 = Math_fround(Math_fround(Math_fround($2 + Math_fround(-.5)) * Math_fround(2.200000047683716)) + Math_fround((Math_imul($6, 10) + $9 | 0) >>> 0));
    $11 = Math_fround(Math_fround(noise($24, $3 + 15 | 0) * Math_fround(2.799999952316284)) + Math_fround(2.0999999046325684));
    $5 = 1;
    $3 = $8;
    label1 : while (1) {
     $2 = Math_fround(Math_fround(Math_fround($5 >>> 0) - $4) / $11);
     $2 = Math_fround(Math_fround($2 * $2) * Math_fround(256.0));
     HEAPF32[$3 >> 2] = Math_fround(Math_fround($7 * HEAPF32[((~~($2 > Math_fround(4096.0) ? Math_fround(4096.0) : $2) << 2 | 0) + $12 | 0) >> 2]) + HEAPF32[$3 >> 2]);
     $3 = $3 + 4 | 0;
     $5 = $5 + 1 | 0;
     if (($5 | 0) != (63 | 0)) {
      continue label1
     }
     break label1;
    };
    $10 = $10 + 1.0;
    $6 = $6 + 1 | 0;
    if (($6 | 0) != (4 | 0)) {
     continue label2
    }
    break label2;
   };
   $6 = 1;
   $3 = $14 & 1 | 0;
   $14 = 0;
   if ($3) {
    continue label3
   }
   break label3;
  };
  $36 = $0 + 3025728 | 0;
  $37 = $0 + 3090240 | 0;
  $38 = $0 + 3004224 | 0;
  $31 = $0 + 2982720 | 0;
  $32 = $0 + 2961216 | 0;
  $33 = Math_fround(Math_fround(noise($1 * .72, $19) + Math_fround(-.5)) * Math_fround(.49000000953674316));
  $15 = Math_fround($33 * Math_fround(.03500000014901161));
  $21 = $0;
  $20 = 1;
  label5 : while (1) {
   $11 = Math_fround($20 >>> 0);
   $6 = 0;
   $8 = 1;
   label4 : while (1) {
    $3 = $6 + $21 | 0;
    $2 = Math_fround($11 - HEAPF32[($3 + 2982980 | 0) >> 2]);
    $2 = $2 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $2;
    $7 = $2 > Math_fround(82.98999786376953) ? Math_fround(82.98999786376953) : $2;
    $9 = ~~$7;
    $13 = $9 << 8 | 0;
    $2 = Math_fround(Math_fround($8 >>> 0) - HEAPF32[($3 + 2961476 | 0) >> 2]);
    $2 = $2 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $2;
    $2 = $2 > Math_fround(62.9900016784668) ? Math_fround(62.9900016784668) : $2;
    $14 = ~~$2;
    $18 = $14 << 2 | 0;
    $5 = ($13 + $32 | 0) + $18 | 0;
    $4 = HEAPF32[($5 + 256 | 0) >> 2];
    $2 = Math_fround($2 - Math_fround($14 | 0));
    $16 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 260 | 0) >> 2] - $4) * $2) + $4);
    $4 = HEAPF32[$5 >> 2];
    $4 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 4 | 0) >> 2] - $4) * $2) + $4);
    $7 = Math_fround($7 - Math_fround($9 | 0));
    HEAPF32[($3 + 3004484 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($16 - $4) * $7) + $4) * Math_fround(.9300000071525574)) + $15);
    $5 = $18 + ($13 + $31 | 0) | 0;
    $4 = HEAPF32[($5 + 256 | 0) >> 2];
    $16 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 260 | 0) >> 2] - $4) * $2) + $4);
    $4 = HEAPF32[$5 >> 2];
    $2 = Math_fround(Math_fround(Math_fround(HEAPF32[($5 + 4 | 0) >> 2] - $4) * $2) + $4);
    HEAPF32[($3 + 3025988 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(Math_fround($16 - $2) * $7) + $2) * Math_fround(.9300000071525574)) + Math_fround(HEAPF32[($3 + 3090500 | 0) >> 2] * Math_fround(.3799999952316284))) + Math_fround(.014000000432133675));
    $8 = $8 + 1 | 0;
    $6 = $6 + 4 | 0;
    if (($6 | 0) != (248 | 0)) {
     continue label4
    }
    break label4;
   };
   $21 = $21 + 256 | 0;
   $20 = $20 + 1 | 0;
   if (($20 | 0) != (83 | 0)) {
    continue label5
   }
   break label5;
  };
  $25 = Math_floor($1 * 10.0);
  $10 = $25 + -5.0;
  if ($10 <= $25) {
   $17 = $0 + 3025728 | 0;
   $18 = $19 + 3 | 0;
   $21 = $19 + 1 | 0;
   $20 = $19 + 15 | 0;
   $14 = $19 + 7 | 0;
   label8 : while (1) {
    $24 = $1 + (+noise($10, $14) * .48 + $10) / -10.0;
    block1 : {
     if ($24 < -7.006492321624085e-46) {
      break block1
     }
     if ($24 > .5300000011920929) {
      break block1
     }
     $26 = noise($10, $20);
     $27 = noise($10, $21);
     $7 = Math_fround($24);
     $11 = Math_fround(Math_fround($7 * Math_fround(7.0)) + Math_fround(2.4000000953674316));
     $15 = Math_fround($11 + $11);
     $28 = Math_fround(Math_fround($7 * Math_fround(Math_fround(noise($10, $18) * Math_fround(39.0)) + Math_fround(85.0))) + Math_fround(3.0));
     $2 = Math_fround($15 + $28);
     $34 = $2 > Math_fround(83.0) ? Math_fround(83.0) : $2;
     $2 = Math_fround($28 - $15);
     $9 = ~~($2 < Math_fround(1.0) ? Math_fround(1.0) : $2);
     $2 = Math_fround($9 | 0);
     if (!($34 > $2)) {
      break block1
     }
     $4 = Math_fround(Math_fround($7 + Math_fround(-.25999999046325684)) / Math_fround(.26999998092651367));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
     $16 = Math_fround(Math_fround(1.0) - Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4))));
     $4 = Math_fround($7 / Math_fround(.04500000178813934));
     $4 = $4 < Math_fround(0.0) ? Math_fround(0.0) : $4;
     $4 = $4 > Math_fround(1.0) ? Math_fround(1.0) : $4;
     $29 = Math_fround(Math_fround($4 * $4) * Math_fround(Math_fround(3.0) - Math_fround($4 + $4)));
     $4 = $26 > Math_fround(.5) ? Math_fround(1.0) : Math_fround(-1.0);
     $29 = Math_fround($16 * Math_fround($29 * Math_fround($4 * Math_fround(.9800000190734863))));
     $27 = Math_fround(Math_fround(Math_fround($4 * $7) * Math_fround(8.0)) + Math_fround(Math_fround($27 * Math_fround(40.0)) + Math_fround(12.0)));
     $7 = Math_fround($15 + $27);
     $4 = $7 > Math_fround(63.0) ? Math_fround(63.0) : $7;
     $7 = Math_fround($27 - $15);
     $3 = ~~($7 < Math_fround(1.0) ? Math_fround(1.0) : $7);
     $13 = $3 + 1 | 0;
     $8 = (($9 << 8 | 0) + ($3 << 2 | 0) | 0) + $17 | 0;
     $16 = Math_fround($3 | 0);
     label7 : while (1) {
      if ($4 > $16) {
       $2 = Math_fround(Math_fround($2 - $28) / $11);
       $15 = Math_fround(-$2);
       $26 = Math_fround($2 * $2);
       $5 = $13;
       $3 = $8;
       $2 = $16;
       label6 : while (1) {
        $6 = $3 - 21504 | 0;
        $2 = Math_fround(Math_fround($2 - $27) / $11);
        $7 = Math_fround(Math_fround(Math_fround($2 * $2) + $26) * Math_fround(256.0));
        $7 = Math_fround($29 * HEAPF32[((~~($7 > Math_fround(4096.0) ? Math_fround(4096.0) : $7) << 2 | 0) + $12 | 0) >> 2]);
        HEAPF32[$6 >> 2] = Math_fround(Math_fround($15 * $7) + HEAPF32[$6 >> 2]);
        HEAPF32[$3 >> 2] = Math_fround(Math_fround($2 * $7) + HEAPF32[$3 >> 2]);
        $3 = $3 + 4 | 0;
        $2 = Math_fround($5 | 0);
        $5 = $5 + 1 | 0;
        if ($2 < $4) {
         continue label6
        }
        break label6;
       };
      }
      $8 = $8 + 256 | 0;
      $9 = $9 + 1 | 0;
      $2 = Math_fround($9 | 0);
      if ($2 < $34) {
       continue label7
      }
      break label7;
     };
    }
    $10 = $10 + 1.0;
    if ($25 >= $10) {
     continue label8
    }
    break label8;
   };
  }
  $13 = $0 + 2875200 | 0;
  $5 = 0;
  label9 : while (1) {
   $3 = $0 + $5 | 0;
   HEAPF32[($3 + 3004228 | 0) >> 2] = $33;
   HEAPF32[($3 + 3046980 | 0) >> 2] = HEAPF32[($3 + 3046724 | 0) >> 2];
   HEAPF32[($3 + 3025732 | 0) >> 2] = Math_fround(Math_fround(Math_fround(HEAPF32[($3 + 3111748 | 0) >> 2] + HEAPF32[($3 + 3112004 | 0) >> 2]) * Math_fround(1.600000023841858)) + Math_fround(.800000011920929));
   $5 = $5 + 4 | 0;
   if (($5 | 0) != (248 | 0)) {
    continue label9
   }
   break label9;
  };
  $12 = $0;
  $6 = 1;
  label11 : while (1) {
   $5 = 0;
   label10 : while (1) {
    $3 = $5 + $12 | 0;
    HEAPF32[($3 + 3068996 | 0) >> 2] = Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($3 + 3004488 | 0) >> 2] - HEAPF32[($3 + 3004480 | 0) >> 2]) + HEAPF32[($3 + 3026244 | 0) >> 2]) - HEAPF32[($3 + 3025732 | 0) >> 2]) * Math_fround(-.5));
    $5 = $5 + 4 | 0;
    if (($5 | 0) != (248 | 0)) {
     continue label10
    }
    break label10;
   };
   $12 = $12 + 256 | 0;
   $6 = $6 + 1 | 0;
   if (($6 | 0) != (83 | 0)) {
    continue label11
   }
   break label11;
  };
  $39 = $0 + 3047232 | 0;
  $9 = 0;
  label14 : while (1) {
   $12 = $0;
   $6 = 0;
   $8 = 1;
   label13 : while (1) {
    $2 = HEAPF32[((($6 << 8 | 0) + $0 | 0) + 3047488 | 0) >> 2];
    $5 = 0;
    label12 : while (1) {
     $3 = $5 + $12 | 0;
     $2 = Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(HEAPF32[($3 + 3068996 | 0) >> 2] + $2) + HEAPF32[($3 + 3047496 | 0) >> 2]) + HEAPF32[($3 + 3047236 | 0) >> 2]) + HEAPF32[($3 + 3047748 | 0) >> 2]) * Math_fround(.25));
     HEAPF32[($3 + 3047492 | 0) >> 2] = $2;
     $5 = $5 + 4 | 0;
     if (($5 | 0) != (248 | 0)) {
      continue label12
     }
     break label12;
    };
    $12 = $12 + 256 | 0;
    $6 = $6 + 1 | 0;
    $8 = $8 + 1 | 0;
    if (($8 | 0) != (83 | 0)) {
     continue label13
    }
    break label13;
   };
   $9 = $9 + 1 | 0;
   if (($9 | 0) != (5 | 0)) {
    continue label14
   }
   break label14;
  };
  $3 = HEAP32[($0 + 3176776 | 0) >> 2];
  $20 = Math_imul($3, 43008) + $13 | 0;
  $35 = 1 - $3 | 0;
  $40 = Math_imul($35, 43008) + $13 | 0;
  $22 = 1;
  label17 : while (1) {
   $41 = $22 << 6 | 0;
   $26 = Math_fround($22 >>> 0);
   $21 = $22 >>> 0 > 3 >>> 0;
   $23 = 1;
   label16 : while (1) {
    $17 = ($23 + $41 | 0) << 2 | 0;
    $13 = $17 + $32 | 0;
    $3 = $17 + $39 | 0;
    $2 = Math_fround(Math_fround(Math_fround(HEAPF32[($3 + 4 | 0) >> 2] - HEAPF32[($3 - 4 | 0) >> 2]) * Math_fround(-.5)) + HEAPF32[($17 + $38 | 0) >> 2]);
    $2 = $2 < Math_fround(-2.799999952316284) ? Math_fround(-2.799999952316284) : $2;
    HEAPF32[$13 >> 2] = $2 > Math_fround(2.799999952316284) ? Math_fround(2.799999952316284) : $2;
    $14 = $17 + $31 | 0;
    $2 = Math_fround(Math_fround(Math_fround(HEAPF32[($3 + 256 | 0) >> 2] - HEAPF32[($3 - 256 | 0) >> 2]) * Math_fround(-.5)) + HEAPF32[($17 + $36 | 0) >> 2]);
    $2 = $2 < Math_fround(-.44999998807907104) ? Math_fround(-.44999998807907104) : $2;
    HEAPF32[$14 >> 2] = $2 > Math_fround(5.5) ? Math_fround(5.5) : $2;
    $19 = ($23 << 2 | 0) + $30 | 0;
    $18 = $17 + $40 | 0;
    $15 = Math_fround($23 >>> 0);
    $7 = Math_fround(0.0);
    $5 = 0;
    $12 = 1;
    label15 : while (1) {
     $6 = Math_imul($5, 21504);
     $2 = Math_fround($5 >>> 0);
     $4 = Math_fround($26 - Math_fround(HEAPF32[$14 >> 2] * Math_fround(Math_fround($2 * Math_fround(.11999999731779099)) + Math_fround(.9399999976158142))));
     $4 = $4 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $4;
     $4 = $4 > Math_fround(82.98999786376953) ? Math_fround(82.98999786376953) : $4;
     $8 = ~~$4;
     $2 = Math_fround(Math_fround(Math_fround($2 + Math_fround(-.5)) * Math_fround(.27000001072883606)) + Math_fround($15 - HEAPF32[$13 >> 2]));
     $2 = $2 < Math_fround(.009999999776482582) ? Math_fround(.009999999776482582) : $2;
     $2 = $2 > Math_fround(62.9900016784668) ? Math_fround(62.9900016784668) : $2;
     $9 = ~~$2;
     $3 = (($6 + $20 | 0) + ($8 << 8 | 0) | 0) + ($9 << 2 | 0) | 0;
     $11 = HEAPF32[($3 + 256 | 0) >> 2];
     $2 = Math_fround($2 - Math_fround($9 | 0));
     $16 = Math_fround(Math_fround(Math_fround(HEAPF32[($3 + 260 | 0) >> 2] - $11) * $2) + $11);
     $11 = HEAPF32[$3 >> 2];
     $2 = Math_fround(Math_fround(Math_fround(HEAPF32[($3 + 4 | 0) >> 2] - $11) * $2) + $11);
     $2 = Math_fround(Math_fround(Math_fround($16 - $2) * Math_fround($4 - Math_fround($8 | 0))) + $2);
     if (!$21) {
      $4 = HEAPF32[(($5 << 8 | 0) + $19 | 0) >> 2];
      $4 = $4 > Math_fround(1.2999999523162842) ? Math_fround(1.2999999523162842) : $4;
      $2 = $2 > $4 ? $2 : $4;
     }
     $4 = Math_fround(Math_fround(Math_fround($2 * Math_fround(4.849999904632568)) + Math_fround(1.159999966621399)) * Math_fround(Math_fround(Math_fround(Math_fround(Math_fround(1.0) - ($2 > Math_fround(1.0) ? Math_fround(1.0) : $2)) * Math_fround(.7300000190734863)) + Math_fround(.27000001072883606)) * Math_fround(.019999999552965164)));
     $4 = $2 < $4 ? $2 : $4;
     HEAPF32[($6 + $18 | 0) >> 2] = Math_fround($2 - $4);
     $7 = Math_fround($7 + $4);
     $5 = 1;
     $3 = $12 & 1 | 0;
     $12 = 0;
     if ($3) {
      continue label15
     }
     break label15;
    };
    $3 = $17 + $37 | 0;
    $2 = Math_fround(Math_fround(HEAPF32[$3 >> 2] * Math_fround(.7900000214576721)) + Math_fround($7 * Math_fround(3.5)));
    HEAPF32[$3 >> 2] = $2 > Math_fround(1.5) ? Math_fround(1.5) : $2;
    $23 = $23 + 1 | 0;
    if (($23 | 0) != (63 | 0)) {
     continue label16
    }
    break label16;
   };
   $22 = $22 + 1 | 0;
   if (($22 | 0) != (83 | 0)) {
    continue label17
   }
   break label17;
  };
  HEAP32[($0 + 3176776 | 0) >> 2] = $35;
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

 function noise($0, $1) {
  var $2 = Math_fround(0), $3 = 0, $4 = 0.0, $5 = Math_fround(0);
  $4 = Math_floor($0);
  $1 = (~~($4 + Math_floor($4 * 2.3283064365386963e-10) * -4294967296.0) >>> 0) + Math_imul($1, 65537) | 0;
  $3 = $1 + 1 | 0;
  $3 = Math_imul(($3 >>> 16 | 0) ^ $3 | 0, 2146121005);
  $3 = Math_imul(($3 >>> 15 | 0) ^ $3 | 0, -2073254261);
  $1 = Math_imul($1 ^ ($1 >>> 16 | 0) | 0, 2146121005);
  $1 = Math_imul(($1 >>> 15 | 0) ^ $1 | 0, -2073254261);
  $5 = Math_fround(Math_fround((($1 >>> 16 | 0) ^ ($1 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0));
  $2 = Math_fround($0 - $4);
  $2 = $2 < Math_fround(0.0) ? Math_fround(0.0) : $2;
  $2 = $2 > Math_fround(1.0) ? Math_fround(1.0) : $2;
  return Math_fround(Math_fround(Math_fround(Math_fround(Math_fround((($3 >>> 16 | 0) ^ ($3 & 65535 | 0) | 0) >>> 0) / Math_fround(65535.0)) - $5) * Math_fround(Math_fround($2 * $2) * Math_fround(Math_fround(3.0) - Math_fround($2 + $2)))) + $5);
 }

 function stamp($0, $1, $2, $3, $4, $5, $6, $7) {
  var $8 = Math_fround(0), $9 = Math_fround(0), $10 = 0, $11 = Math_fround(0), $12 = 0, $13 = Math_fround(0), $14 = 0, $15 = 0, $16 = Math_fround(0), $17 = 0, $18 = 0, $19 = 0, $20 = 0, $21 = Math_fround(0), $22 = Math_fround(0), $23 = 0, $24 = 0, $25 = Math_fround(0), $26 = Math_fround(0), $27 = Math_fround(0), $28 = 0;
  $17 = ~~HEAPF32[($1 + 1588 | 0) >> 2];
  $11 = Math_fround($17 | 0);
  $18 = ~~HEAPF32[($1 + 1592 | 0) >> 2];
  $13 = Math_fround($18 | 0);
  $9 = Math_fround(Math_fround($4 * ($11 > $13 ? $11 : $13)) * Math_fround(.6200000047683716));
  $8 = Math_fround($3 + $9);
  $21 = $8 > Math_fround(432.0) ? Math_fround(432.0) : $8;
  $8 = Math_fround($3 - $9);
  $15 = ~~($8 < Math_fround(0.0) ? Math_fround(0.0) : $8);
  $8 = Math_fround($15 | 0);
  if ($21 > $8) {
   $16 = Math_fround($2 + $9);
   $16 = $16 > Math_fround(768.0) ? Math_fround(768.0) : $16;
   $9 = Math_fround($2 - $9);
   $14 = ~~($9 < Math_fround(0.0) ? Math_fround(0.0) : $9);
   $23 = $14 + 1 | 0;
   $19 = ($0 + (Math_imul($15, 3072) + ($14 << 2 | 0) | 0) | 0) + 1327104 | 0;
   $22 = Math_fround($14 | 0);
   $24 = $0 + 2687796 | 0;
   $25 = Math_fround(-$6);
   $26 = Math_fround($13 * Math_fround(.5));
   $27 = Math_fround($11 * Math_fround(.5049999952316284));
   label1 : while (1) {
    if ($16 > $22) {
     $13 = Math_fround(Math_fround($8 - $3) / $4);
     $0 = $19;
     $10 = $23;
     $8 = $22;
     label : while (1) {
      $14 = $10;
      $10 = HEAP32[($1 + 20 | 0) >> 2] + $24 | 0;
      $8 = Math_fround(Math_fround($8 - $2) / $4);
      $9 = Math_fround(Math_fround($13 * $6) + Math_fround($27 + Math_fround($5 * $8)));
      $11 = Math_fround(Math_fround($13 * $5) + Math_fround($26 + Math_fround($8 * $25)));
      $8 = maskAt($10, $17, $18, $9, $11);
      block4 : {
       block3 : {
        if (!$7) {
         $10 = -13753545;
         if ($8 > Math_fround(.009999999776482582)) {
          break block3
         }
         break block4;
        }
        $8 = Math_fround(Math_fround($8 * Math_fround(.46000000834465027)) + Math_fround(Math_fround(maskAt($10, $17, $18, Math_fround($9 + Math_fround(-1.149999976158142)), Math_fround($11 + Math_fround(-.9100000262260437))) + maskAt($10, $17, $18, Math_fround($9 + Math_fround(1.149999976158142)), Math_fround($11 + Math_fround(.9100000262260437)))) * Math_fround(.27000001072883606)));
        if (!($8 > Math_fround(.009999999776482582))) {
         break block4
        }
        $8 = Math_fround($8 * Math_fround(.7300000190734863));
        $10 = -13622463;
       }
       $20 = HEAP32[$0 >> 2];
       $12 = ($20 >>> 8 | 0) & 255 | 0;
       $9 = Math_fround(Math_fround(Math_fround(35 - $12 | 0 | 0) * $8) + Math_fround($12 >>> 0));
       $9 = $9 < Math_fround(0.0) ? Math_fround(0.0) : $9;
       $28 = ~~($9 > Math_fround(255.0) ? Math_fround(255.0) : $9) >>> 0 << 8 | 0;
       $12 = $20 & 255 | 0;
       $9 = Math_fround(Math_fround(Math_fround(($10 & 119 | 0) - $12 | 0 | 0) * $8) + Math_fround($12 >>> 0));
       $9 = $9 < Math_fround(0.0) ? Math_fround(0.0) : $9;
       $12 = ($10 >>> 16 | 0) & 62 | 0;
       $10 = ($20 >>> 16 | 0) & 255 | 0;
       $8 = Math_fround(Math_fround(Math_fround($12 - $10 | 0 | 0) * $8) + Math_fround($10 >>> 0));
       $8 = $8 < Math_fround(0.0) ? Math_fround(0.0) : $8;
       HEAP32[$0 >> 2] = $28 | ~~($9 > Math_fround(255.0) ? Math_fround(255.0) : $9) >>> 0 | 0 | (~~($8 > Math_fround(255.0) ? Math_fround(255.0) : $8) >>> 0 << 16 | 0) | 0 | -16777216 | 0;
      }
      $0 = $0 + 4 | 0;
      $10 = $14 + 1 | 0;
      $8 = Math_fround($14 | 0);
      if ($8 < $16) {
       continue label
      }
      break label;
     };
    }
    $19 = $19 + 3072 | 0;
    $15 = $15 + 1 | 0;
    $8 = Math_fround($15 | 0);
    if ($8 < $21) {
     continue label1
    }
    break label1;
   };
  }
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

 function maskAt($0, $1, $2, $3, $4) {
  var $5 = Math_fround(0), $6 = 0, $7 = Math_fround(0);
  $5 = Math_fround(0.0);
  block : {
   if ($3 < Math_fround(0.0)) {
    break block
   }
   if ($4 < Math_fround(0.0)) {
    break block
   }
   if ($3 >= Math_fround($1 - 1 | 0 | 0)) {
    return Math_fround(0.0)
   }
   $5 = Math_fround(0.0);
   if (Math_fround($2 - 1 | 0 | 0) <= $4) {
    break block
   }
   $6 = ~~$4;
   $2 = Math_imul($6, $1) + $0 | 0;
   $0 = ~~$3;
   $2 = $2 + $0 | 0;
   $1 = $1 + $2 | 0;
   $5 = Math_fround(HEAPU8[$1 >> 0] >>> 0);
   $3 = Math_fround($3 - Math_fround($0 | 0));
   $7 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($1 + 1 | 0) >> 0] >>> 0) - $5) * $3) + $5);
   $5 = Math_fround(HEAPU8[$2 >> 0] >>> 0);
   $3 = Math_fround(Math_fround(Math_fround(Math_fround(HEAPU8[($2 + 1 | 0) >> 0] >>> 0) - $5) * $3) + $5);
   $5 = Math_fround(Math_fround(Math_fround(Math_fround($7 - $3) * Math_fround($4 - Math_fround($6 | 0))) + $3) / Math_fround(255.0));
  }
  return $5;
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
  "fl_draw": fl_draw
 };
}
var module, triedModule = false;
return function () {
 var imports = {env: {sinf: Math.sin, cosf: Math.cos, expf: Math.exp, logf: Math.log}};
 if (!triedModule) {
  triedModule = true;
  if (typeof WebAssembly !== 'undefined') try {
   var data = new Uint8Array(26726);
   base64DecodeToExistingUint8Array(data, 0, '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QQFqLQAAsyACLQAAsyIFkyADlCAFkiIDkyAEIAayk5QgA5JDAAB/Q5UhBQsgBQsLTAEAQYCABAtEBwAAAAcAAAACAAAA/////wgAAAAFAAAA/////wYAAAAGAAAABAAAAAQAAAD/////j8L1PhSuRz8AAIA/uB5FP4/C9T4AqgIEbmFtZQAPDmZpcmVsaWdodC53YXNtAfEBHAAEZXhwZgEEbG9nZgIEc2luZgMEY29zZgQLZmxfaW5zdGFuY2UFCGZsX3BsYXRlBg1mbF9wYXJhbWV0ZXJzBwdmbF9tYXNrCAxmbF9jb25maWd1cmUJBmZsX2FkZAoHZmxfZHJhdwsHYWR2YW5jZQwKaWxsdW1pbmF0ZQ0FZmxhbWUOBnNwYXJrcw8GY3V0b3V0EAVnbGFzcxEFd2F0ZXISCGRpc3BsYWNlEwVnbGludBQIY29udG91cnMVB3dvb2RjdXQWBHN0ZXAXBmV4cG9zZRgFbm9pc2UZBXN0YW1wGgZzYW1wbGUbBm1hc2tBdAcSAQAPX19zdGFja19wb2ludGVyCQoBAAcucm9kYXRhAC8JcHJvZHVjZXJzAQxwcm9jZXNzZWQtYnkBDkhvbWVicmV3IGNsYW5nBjIyLjEuOACUAQ90YXJnZXRfZmVhdHVyZXMIKwtidWxrLW1lbW9yeSsPYnVsay1tZW1vcnktb3B0KxZjYWxsLWluZGlyZWN0LW92ZXJsb25nKwptdWx0aXZhbHVlKw9tdXRhYmxlLWdsb2JhbHMrE25vbnRyYXBwaW5nLWZwdG9pbnQrD3JlZmVyZW5jZS10eXBlcysIc2lnbi1leHQ=');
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
      new Uint32Array(memory,core.fl_plate(state),width*height).set(plate);
      var args = new Float32Array(memory,core.fl_parameters(state),72);
      args.set(layout.burner);
      check(core.fl_configure(state,layout.seed,layout.exposure,layout.burner.length ? 1 : 0));
      layout.commands.forEach(function(command) {
        args.set(command.args);
        var runs = command.mask ? bytes(command.mask,16000) : new Uint8Array(0);
        new Uint8Array(memory,core.fl_mask(state),16000).set(runs);
        check(core.fl_add(state,command.kind,command.args.length,runs.length));
      });
      var pixels;
      return {width:width,height:height,fps:fps,period:fps*16,score:scene.score,draw:function(frame) {
        var address = core.fl_draw(state,Math.floor(frame));
        if (!pixels) pixels = new Uint32Array(memory,address,width*height);
        return pixels;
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
