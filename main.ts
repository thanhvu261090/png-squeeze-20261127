// PNG squeezer: reads each 1280x720 RGBA screenshot at /input/<id>/image.png and
// rewrites it losslessly as the smallest PNG it can, choosing per image the best
// colour type (palette / grey / grey+alpha / RGB / RGBA), a per-row filter picked
// by a minimum signed-sum or minimum-entropy heuristic, and the smallest zlib
// level-9 stream among a few strategies. Node built-ins only. Deterministic: no clock, no
// randomness, no environment-dependent choices.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------- CRC-32 (PNG's ISO 3309) ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(bytes, start, end) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// ---------- PNG chunk assembly ----------
const SIG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

function pngOf(chunks) {
  let size = SIG.length;
  for (const [, data] of chunks) size += 12 + data.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(SIG, 0);
  let at = SIG.length;
  for (const [type, data] of chunks) {
    view.setUint32(at, data.length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = type.charCodeAt(i);
    out.set(data, at + 8);
    view.setUint32(at + 8 + data.length, crc32(out, at + 4, at + 8 + data.length));
    at += 12 + data.length;
  }
  return out;
}

function ihdrOf(width, height, colourType) {
  const d = new Uint8Array(13);
  const v = new DataView(d.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  d[8] = 8;
  d[9] = colourType;
  return d;
}

// ---------- PNG decoding (to RGBA) ----------
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = SIG.length;
  let width = 0, height = 0, colourType = 6;
  let palette = null, trns = null;
  const idat = [];
  while (at < bytes.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    const data = bytes.subarray(at + 8, at + 8 + len);
    at += 12 + len;
    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, 13);
      width = dv.getUint32(0);
      height = dv.getUint32(4);
      colourType = data[9];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  const bpp = CHANNELS[colourType];
  const stride = width * bpp;
  const raw = inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat));
  const samples = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const o = y * stride;
    const p = o - stride;
    if (ft === 0) {
      samples.set(raw.subarray(src, src + stride), o);
    } else if (ft === 1) {
      for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (i >= bpp ? samples[o + i - bpp] : 0);
    } else if (ft === 2) {
      for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (y > 0 ? samples[p + i] : 0);
    } else if (ft === 3) {
      for (let i = 0; i < stride; i++) {
        samples[o + i] = raw[src + i] + (((i >= bpp ? samples[o + i - bpp] : 0) + (y > 0 ? samples[p + i] : 0)) >> 1);
      }
    } else {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? samples[o + i - bpp] : 0;
        const b = y > 0 ? samples[p + i] : 0;
        const c = y > 0 && i >= bpp ? samples[p + i - bpp] : 0;
        samples[o + i] = raw[src + i] + paeth(a, b, c);
      }
    }
  }
  // Expand whatever colour type the input used into RGBA.
  const n = width * height;
  const rgba = new Uint8Array(n * 4);
  if (colourType === 6) {
    rgba.set(samples);
  } else if (colourType === 2) {
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 3, d += 4) {
      rgba[d] = samples[s]; rgba[d + 1] = samples[s + 1]; rgba[d + 2] = samples[s + 2]; rgba[d + 3] = 255;
    }
  } else if (colourType === 0) {
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const g = samples[i];
      rgba[d] = g; rgba[d + 1] = g; rgba[d + 2] = g; rgba[d + 3] = 255;
    }
  } else if (colourType === 4) {
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 2, d += 4) {
      const g = samples[s];
      rgba[d] = g; rgba[d + 1] = g; rgba[d + 2] = g; rgba[d + 3] = samples[s + 1];
    }
  } else {
    const entries = palette.length / 3;
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const e = samples[i] * 3;
      rgba[d] = palette[e]; rgba[d + 1] = palette[e + 1]; rgba[d + 2] = palette[e + 2];
      rgba[d + 3] = trns !== null && samples[i] < trns.length ? trns[samples[i]] : 255;
    }
  }
  return { width, height, rgba };
}

// ---------- PNG row filtering ----------
function filterRow(type, cur, prev, bpp, out) {
  const n = cur.length;
  if (type === 0) {
    out.set(cur);
  } else if (type === 1) {
    for (let i = 0; i < n; i++) out[i] = cur[i] - (i >= bpp ? cur[i - bpp] : 0);
  } else if (type === 2) {
    for (let i = 0; i < n; i++) out[i] = cur[i] - (prev === null ? 0 : prev[i]);
  } else if (type === 3) {
    for (let i = 0; i < n; i++) out[i] = cur[i] - (((i >= bpp ? cur[i - bpp] : 0) + (prev === null ? 0 : prev[i])) >> 1);
  } else {
    for (let i = 0; i < n; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev === null ? 0 : prev[i];
      const c = prev !== null && i >= bpp ? prev[i - bpp] : 0;
      out[i] = cur[i] - paeth(a, b, c);
    }
  }
}

function signedSum(row) {
  let s = 0;
  for (let i = 0; i < row.length; i++) {
    const v = row[i];
    s += v < 128 ? v : 256 - v;
  }
  return s;
}

// log2 table for the entropy heuristic: a row's filtered bytes have entropy
// log2(len) - sum(c * log2(c)) / len, so the filter maximising sum(c*log2(c))
// minimises the entropy estimate.
const LOG2 = (() => {
  const t = new Float64Array(8192);
  for (let i = 2; i < 8192; i++) t[i] = Math.log2(i);
  return t;
})();

function entropyScore(row) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < row.length; i++) hist[row[i]]++;
  let s = 0;
  for (let v = 0; v < 256; v++) if (hist[v] > 1) s += hist[v] * LOG2[hist[v]];
  return s;
}

// Filter every row. `mode` picks how each row's filter is chosen: 'minsum'
// (smallest signed-sum of the filtered bytes), 'entropy' (lowest estimated
// entropy), or a fixed filter type 0-4. Returns the filtered stream.
function filterImage(samples, width, height, bpp, mode) {
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  const trial = [];
  for (let t = 0; t < 5; t++) trial.push(new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const out = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    let type;
    if (typeof mode === 'number') {
      type = mode;
      filterRow(type, cur, prev, bpp, out);
    } else if (mode === 'entropy') {
      let best = -Infinity;
      type = 0;
      for (let t = 0; t < 5; t++) {
        filterRow(t, cur, prev, bpp, trial[t]);
        const s = entropyScore(trial[t]);
        if (s > best) { best = s; type = t; }
      }
      out.set(trial[type]);
    } else {
      let best = Infinity;
      type = 0;
      for (let t = 0; t < 5; t++) {
        filterRow(t, cur, prev, bpp, trial[t]);
        const s = signedSum(trial[t]);
        if (s < best) { best = s; type = t; }
      }
      out.set(trial[type]);
    }
    raw[y * (stride + 1)] = type;
  }
  return raw;
}

// ---------- Encoding one image ----------
function encode(rgba, width, height) {
  const n = width * height;

  // Analyse: greyscale? alpha range? how many distinct RGBA colours?
  let grey = true;
  let alphaMin = 255, alphaMax = 0;
  const colourSet = new Set();
  let tooMany = false;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2], a = rgba[i * 4 + 3];
    if (r !== g || g !== b) grey = false;
    if (a < alphaMin) alphaMin = a;
    if (a > alphaMax) alphaMax = a;
    if (!tooMany) {
      colourSet.add((r << 24) | (g << 16) | (b << 8) | a);
      if (colourSet.size > 256) tooMany = true;
    }
  }
  const opaque = alphaMin === 255;
  const usePalette = !tooMany;

  // Pick the colour type and build the sample plane.
  let colourType, bpp, samples, plte = null, trns = null;
  if (grey && opaque) {
    colourType = 0; bpp = 1;
    samples = new Uint8Array(n);
    for (let i = 0; i < n; i++) samples[i] = rgba[i * 4];
  } else if (usePalette) {
    colourType = 3; bpp = 1;
    // Palette entries sorted by luminance, then by channel, so neighbouring
    // pixels of similar colour get nearby indices and filter well.
    const entries = [...colourSet].map((key) => [
      (key >>> 24) & 0xff, (key >>> 16) & 0xff, (key >>> 8) & 0xff, key & 0xff,
    ]);
    entries.sort((p, q) => {
      const lp = (p[0] * 77 + p[1] * 150 + p[2] * 29) >> 8;
      const lq = (q[0] * 77 + q[1] * 150 + q[2] * 29) >> 8;
      return lp - lq || p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || p[3] - q[3];
    });
    const indexOf = new Map();
    for (let e = 0; e < entries.length; e++) {
      const [r, g, b, a] = entries[e];
      indexOf.set((r << 24) | (g << 16) | (b << 8) | a, e);
    }
    plte = new Uint8Array(entries.length * 3);
    let trnsLen = 0;
    const alphas = new Uint8Array(entries.length);
    for (let e = 0; e < entries.length; e++) {
      plte[e * 3] = entries[e][0];
      plte[e * 3 + 1] = entries[e][1];
      plte[e * 3 + 2] = entries[e][2];
      alphas[e] = entries[e][3];
      if (entries[e][3] !== 255) trnsLen = e + 1;
    }
    if (trnsLen > 0) trns = alphas.subarray(0, trnsLen);
    samples = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      samples[i] = indexOf.get(
        (rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | rgba[i * 4 + 3],
      );
    }
  } else if (grey) {
    colourType = 4; bpp = 2;
    samples = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) {
      samples[i * 2] = rgba[i * 4];
      samples[i * 2 + 1] = rgba[i * 4 + 3];
    }
  } else if (opaque) {
    colourType = 2; bpp = 3;
    samples = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) {
      samples[i * 3] = rgba[i * 4];
      samples[i * 3 + 1] = rgba[i * 4 + 1];
      samples[i * 3 + 2] = rgba[i * 4 + 2];
    }
  } else {
    colourType = 6; bpp = 4;
    samples = rgba;
  }

  // Candidate filtered streams, each compressed at zlib level 9; keep the
  // smallest. Two per-row filter-choice heuristics (minimum signed sum and
  // minimum estimated entropy), each under the default and filtered zlib
  // strategies, plus fixed Paeth, None and Sub passes: a fixed filter keeps
  // long constant runs (e.g. fully transparent rows) aligned across rows,
  // which the per-row heuristics break, and can win by a wide margin there.
  const candidates = [];
  const minsum = filterImage(samples, width, height, bpp, 'minsum');
  candidates.push(deflateSync(minsum, { level: 9, strategy: 0 }));
  candidates.push(deflateSync(minsum, { level: 9, strategy: 2 }));
  const minent = filterImage(samples, width, height, bpp, 'entropy');
  candidates.push(deflateSync(minent, { level: 9, strategy: 0 }));
  candidates.push(deflateSync(minent, { level: 9, strategy: 2 }));
  const paethOnly = filterImage(samples, width, height, bpp, 4);
  candidates.push(deflateSync(paethOnly, { level: 9, strategy: 0 }));
  candidates.push(deflateSync(paethOnly, { level: 9, strategy: 1 }));
  const noneOnly = filterImage(samples, width, height, bpp, 0);
  candidates.push(deflateSync(noneOnly, { level: 9, strategy: 0 }));
  candidates.push(deflateSync(noneOnly, { level: 9, strategy: 1 }));
  const subOnly = filterImage(samples, width, height, bpp, 1);
  candidates.push(deflateSync(subOnly, { level: 9, strategy: 0 }));
  candidates.push(deflateSync(subOnly, { level: 9, strategy: 1 }));
  const upOnly = filterImage(samples, width, height, bpp, 2);
  candidates.push(deflateSync(upOnly, { level: 9, strategy: 0 }));
  candidates.push(deflateSync(upOnly, { level: 9, strategy: 1 }));
  const avgOnly = filterImage(samples, width, height, bpp, 3);
  candidates.push(deflateSync(avgOnly, { level: 9, strategy: 0 }));
  candidates.push(deflateSync(avgOnly, { level: 9, strategy: 1 }));
  let best = candidates[0];
  for (const c of candidates) if (c.length < best.length) best = c;

  const chunks = [['IHDR', ihdrOf(width, height, colourType)]];
  if (plte !== null) chunks.push(['PLTE', plte]);
  if (trns !== null) chunks.push(['tRNS', trns]);
  chunks.push(['IDAT', new Uint8Array(best)]);
  chunks.push(['IEND', new Uint8Array(0)]);
  return pngOf(chunks);
}

// ---------- Main: every instance in one run ----------
for (const id of readdirSync(INPUT_DIR).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(INPUT_DIR, id, 'image.png'))));
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'image.png'), encode(image.rgba, image.width, image.height));
}
