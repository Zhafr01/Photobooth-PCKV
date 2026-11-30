/**
 * clientFilters.ts
 * Standalone Client-side Mathematical Image Processing Engine (Gonzalez & Woods)
 * Memberikan paritas penuh dengan backend Python (termasuk 2D FFT radix-2) saat offline/lokal.
 */
import type { FilterApiResponse } from "../types";

// ─── Image & Color Space Helpers (ITU-R BT.601) ─────────────────────────────

function loadImage(b64: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`;
  });
}

function rgbToYcbcr(r: number, g: number, b: number): [number, number, number] {
  const y = 16.0 + (65.481 * r + 128.553 * g + 24.966 * b) / 255.0;
  const cb = 128.0 + (-37.797 * r - 74.203 * g + 112.0 * b) / 255.0;
  const cr = 128.0 + (112.0 * r - 93.786 * g - 18.214 * b) / 255.0;
  return [y, cb, cr];
}

function ycbcrToRgb(y: number, cb: number, cr: number): [number, number, number] {
  const yShifted = (298.082 * (y - 16.0)) / 256.0;
  const cbDiff = cb - 128.0;
  const crDiff = cr - 128.0;
  const r = Math.min(255, Math.max(0, Math.round(yShifted + (408.583 * crDiff) / 256.0)));
  const g = Math.min(255, Math.max(0, Math.round(yShifted - (100.291 * cbDiff) / 256.0 - (208.120 * crDiff) / 256.0)));
  const b = Math.min(255, Math.max(0, Math.round(yShifted + (516.412 * cbDiff) / 256.0)));
  return [r, g, b];
}

function computeHistogram(d: Uint8ClampedArray): number[] {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < d.length; i += 4) {
    const gray = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    hist[Math.min(255, Math.max(0, gray))]++;
  }
  return hist;
}

// ─── Cooley–Tukey Radix-2 2D FFT Engine ─────────────────────────────────────

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function fft1d(re: Float64Array, im: Float64Array, invert: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }

  const sign = invert ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const idx1 = i + j;
        const idx2 = idx1 + half;
        const uRe = re[idx1];
        const uIm = im[idx1];
        const vRe = re[idx2] * wRe - im[idx2] * wIm;
        const vIm = re[idx2] * wIm + im[idx2] * wRe;
        re[idx1] = uRe + vRe;
        im[idx1] = uIm + vIm;
        re[idx2] = uRe - vRe;
        im[idx2] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  if (invert) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

function fft2d(re: Float64Array, im: Float64Array, rows: number, cols: number, invert: boolean): void {
  const rowRe = new Float64Array(cols);
  const rowIm = new Float64Array(cols);
  for (let y = 0; y < rows; y++) {
    const off = y * cols;
    rowRe.set(re.subarray(off, off + cols));
    rowIm.set(im.subarray(off, off + cols));
    fft1d(rowRe, rowIm, invert);
    re.set(rowRe, off);
    im.set(rowIm, off);
  }

  const colRe = new Float64Array(rows);
  const colIm = new Float64Array(rows);
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const idx = y * cols + x;
      colRe[y] = re[idx];
      colIm[y] = im[idx];
    }
    fft1d(colRe, colIm, invert);
    for (let y = 0; y < rows; y++) {
      const idx = y * cols + x;
      re[idx] = colRe[y];
      im[idx] = colIm[y];
    }
  }
}

/** Reflect-index coordinate safely within [0, size - 1]. */
function reflectCoord(c: number, size: number): number {
  if (size <= 1) return 0;
  while (c < 0 || c >= size) {
    c = c < 0 ? -c : 2 * size - 2 - c;
  }
  return c;
}

/**
 * Apply a centered frequency-domain transfer function H(row, col, P, Q) on a H×W channel.
 * Uses reflect padding and checkerboard centering (-1)^(x+y) so DC sits cleanly at (P/2, Q/2).
 */
function runFrequencyChannelFilter(
  channel: Float64Array,
  H: number,
  W: number,
  transferFn: (r: number, c: number, P: number, Q: number, D: number) => number
): Float64Array {
  const P = nextPow2(Math.max(2 * H - 1, H + 1));
  const Q = nextPow2(Math.max(2 * W - 1, W + 1));
  const re = new Float64Array(P * Q);
  const im = new Float64Array(P * Q);

  // Reflect pad + checkerboard centering (-1)^(y+x)
  for (let y = 0; y < P; y++) {
    const ry = reflectCoord(y, H);
    const rowOff = y * Q;
    for (let x = 0; x < Q; x++) {
      const rx = reflectCoord(x, W);
      const sign = ((y + x) & 1) === 0 ? 1 : -1;
      re[rowOff + x] = channel[ry * W + rx] * sign;
    }
  }

  fft2d(re, im, P, Q, false);

  const maxCorner = Math.SQRT1_2; // sqrt(0.5^2 + 0.5^2)
  const halfP = P / 2;
  const halfQ = Q / 2;
  for (let r = 0; r < P; r++) {
    const u = (r - halfP) / P;
    const rowOff = r * Q;
    for (let c = 0; c < Q; c++) {
      const v = (c - halfQ) / Q;
      const D = Math.min(1.0, Math.hypot(u, v) / maxCorner);
      const hVal = transferFn(r, c, P, Q, D);
      re[rowOff + c] *= hVal;
      im[rowOff + c] *= hVal;
    }
  }

  fft2d(re, im, P, Q, true);

  const out = new Float64Array(H * W);
  for (let y = 0; y < H; y++) {
    const rowOff = y * Q;
    for (let x = 0; x < W; x++) {
      const sign = ((y + x) & 1) === 0 ? 1 : -1;
      out[y * W + x] = re[rowOff + x] * sign;
    }
  }
  return out;
}

function generateSpectrumDataUrl(d: Uint8ClampedArray, w: number, h: number): string {
  const size = 128;
  const re = new Float64Array(size * size);
  const im = new Float64Array(size * size);

  for (let y = 0; y < size; y++) {
    const sy = Math.min(h - 1, Math.floor((y * h) / size));
    for (let x = 0; x < size; x++) {
      const sx = Math.min(w - 1, Math.floor((x * w) / size));
      const p = (sy * w + sx) * 4;
      const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      const sign = ((y + x) & 1) === 0 ? 1 : -1;
      re[y * size + x] = lum * sign;
    }
  }

  fft2d(re, im, size, size, false);

  const mag = new Float64Array(size * size);
  let maxMag = 0;
  for (let i = 0; i < mag.length; i++) {
    const m = Math.hypot(re[i], im[i]);
    mag[i] = m;
    if (m > maxMag) maxMag = m;
  }

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const imgData = ctx.createImageData(size, size);
  const scale = maxMag > 0 ? 255 / Math.log1p(maxMag) : 1;
  for (let i = 0; i < mag.length; i++) {
    const v = Math.min(255, Math.max(0, Math.round(scale * Math.log1p(mag[i]))));
    const idx = i * 4;
    imgData.data[idx] = v;
    imgData.data[idx + 1] = v;
    imgData.data[idx + 2] = v;
    imgData.data[idx + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL("image/png").split(",")[1];
}

// ─── Morphology & YCbCr Helpers ─────────────────────────────────────────────

function applyFrequencyOnRgb(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  transferFn: (r: number, c: number, P: number, Q: number, D: number) => number,
  postTransform?: (yOut: Float64Array, cbArr: Float64Array, crArr: Float64Array) => void
): void {
  const n = w * h;
  const yArr = new Float64Array(n);
  const cbArr = new Float64Array(n);
  const crArr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const [y, cb, cr] = rgbToYcbcr(d[p], d[p + 1], d[p + 2]);
    yArr[i] = y;
    cbArr[i] = cb;
    crArr[i] = cr;
  }

  const yOut = runFrequencyChannelFilter(yArr, h, w, transferFn);
  if (postTransform) {
    postTransform(yOut, cbArr, crArr);
  }

  for (let i = 0; i < n; i++) {
    const clampedY = Math.min(235, Math.max(16, yOut[i]));
    const [r, g, b] = ycbcrToRgb(clampedY, cbArr[i], crArr[i]);
    const p = i * 4;
    d[p] = r;
    d[p + 1] = g;
    d[p + 2] = b;
  }
}

function morphOp(mask: Uint8Array, w: number, h: number, k: number, isDilate: boolean): Uint8Array {
  const size = Math.max(1, k | 1);
  const pad = Math.floor(size / 2);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let val = isDilate ? 0 : 1;
      for (let dy = -pad; dy <= pad; dy++) {
        const py = y + dy;
        for (let dx = -pad; dx <= pad; dx++) {
          const px = x + dx;
          const m = py >= 0 && py < h && px >= 0 && px < w ? mask[py * w + px] : (isDilate ? 0 : 1);
          if (isDilate ? m === 1 : m === 0) {
            val = m;
            break;
          }
        }
        if ((isDilate && val === 1) || (!isDilate && val === 0)) break;
      }
      out[y * w + x] = val;
    }
  }
  return out;
}

// ─── Main Client Filter Dispatcher ──────────────────────────────────────────

export async function applyClientFilter(
  imageBase64: string,
  filterType: string,
  params: Record<string, number | string>,
  returnAnalysis = false
): Promise<FilterApiResponse> {
  const t0 = performance.now();
  const img = await loadImage(imageBase64);
  const canvas = document.createElement("canvas");
  const w = img.naturalWidth || 640;
  const h = img.naturalHeight || 480;
  canvas.width = w;
  canvas.height = h;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");

  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const originalHist = computeHistogram(d);

  switch (filterType) {
    // 1. Film Negative: s = 255 - r
    case "film_negative": {
      for (let i = 0; i < d.length; i += 4) {
        d[i] = 255 - d[i];
        d[i + 1] = 255 - d[i + 1];
        d[i + 2] = 255 - d[i + 2];
      }
      break;
    }

    // 2. Shadow Lift (Log Transform on normalized Y)
    case "shadow_lift": {
      const alpha = 12.0;
      const denom = Math.log1p(alpha);
      for (let i = 0; i < d.length; i += 4) {
        const [y, cb, cr] = rgbToYcbcr(d[i], d[i + 1], d[i + 2]);
        const yNorm = Math.min(1, Math.max(0, (y - 16) / 219));
        const yNew = (Math.log1p(alpha * yNorm) / denom) * 219 + 16;
        const [r, g, b] = ycbcrToRgb(Math.min(235, Math.max(16, yNew)), cb, cr);
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
      break;
    }

    // 3. Gamma Transform: gamma < 1 brightens, gamma > 1 darkens (applied on Y channel)
    case "gamma_transform": {
      const gamma = Math.max(0.05, Number(params.gamma ?? 1.0));
      for (let i = 0; i < d.length; i += 4) {
        const [y, cb, cr] = rgbToYcbcr(d[i], d[i + 1], d[i + 2]);
        const yNorm = Math.min(1, Math.max(0, (y - 16) / 219));
        const yNew = Math.pow(yNorm, gamma) * 219 + 16;
        const [r, g, b] = ycbcrToRgb(Math.min(235, Math.max(16, yNew)), cb, cr);
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
      break;
    }

    // 4. Contrast Stretch (Piecewise Linear through r1, s1, r2, s2 on Y)
    case "contrast_stretch": {
      const r1 = Number(params.r1 ?? 64);
      const s1 = Number(params.s1 ?? 0);
      const r2 = Number(params.r2 ?? 192);
      const s2 = Number(params.s2 ?? 255);
      const slope1 = r1 > 0 ? s1 / r1 : 0;
      const slope2 = r2 !== r1 ? (s2 - s1) / (r2 - r1) : 0;
      const slope3 = 255 - r2 > 0 ? (255 - s2) / (255 - r2) : 0;

      for (let i = 0; i < d.length; i += 4) {
        const [y, cb, cr] = rgbToYcbcr(d[i], d[i + 1], d[i + 2]);
        const yIn = Math.min(255, Math.max(0, ((y - 16) * 255) / 219));
        let yOut: number;
        if (yIn <= r1) yOut = slope1 * yIn;
        else if (yIn <= r2) yOut = s1 + slope2 * (yIn - r1);
        else yOut = s2 + slope3 * (yIn - r2);
        const yNew = Math.min(235, Math.max(16, (Math.min(255, Math.max(0, yOut)) * 219) / 255 + 16));
        const [r, g, b] = ycbcrToRgb(yNew, cb, cr);
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
      break;
    }

    // 5. Histogram Equalization (with blend)
    case "histogram_equalization": {
      const blend = Math.min(1, Math.max(0, Number(params.blend ?? 1.0)));
      const yHist = new Array(256).fill(0);
      const n = w * h;
      const yInt = new Uint8Array(n);
      const cbArr = new Float64Array(n);
      const crArr = new Float64Array(n);

      for (let i = 0; i < n; i++) {
        const p = i * 4;
        const [y, cb, cr] = rgbToYcbcr(d[p], d[p + 1], d[p + 2]);
        const yi = Math.min(255, Math.max(0, Math.round(((y - 16) * 255) / 219)));
        yInt[i] = yi;
        cbArr[i] = cb;
        crArr[i] = cr;
        yHist[yi]++;
      }

      const cdf = new Float64Array(256);
      let acc = 0;
      let cdfMin = -1;
      for (let k = 0; k < 256; k++) {
        acc += yHist[k];
        cdf[k] = acc;
        if (cdfMin < 0 && acc > 0) cdfMin = acc;
      }
      const denom = Math.max(1, n - Math.max(0, cdfMin));

      for (let i = 0; i < n; i++) {
        const eq = Math.min(255, Math.max(0, Math.round((255 * (cdf[yInt[i]] - cdfMin)) / denom)));
        const blended = blend * eq + (1 - blend) * yInt[i];
        const yNew = (blended * 219) / 255 + 16;
        const [r, g, b] = ycbcrToRgb(yNew, cbArr[i], crArr[i]);
        const p = i * 4;
        d[p] = r; d[p + 1] = g; d[p + 2] = b;
      }
      break;
    }

    // 6. Retro 8-bit (Bit-plane masking keeping top k bits)
    case "retro_8bit": {
      const k = Math.max(1, Math.min(8, Math.round(Number(params.k ?? 4))));
      const mask = (~((1 << (8 - k)) - 1)) & 0xff;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = d[i] & mask;
        d[i + 1] = d[i + 1] & mask;
        d[i + 2] = d[i + 2] & mask;
      }
      break;
    }

    // 7. Spotlight (Intensity-level slicing [low, high] with dim_factor)
    case "spotlight": {
      const low = Number(params.low ?? 100);
      const high = Number(params.high ?? 200);
      const dimFactor = Number(params.dim_factor ?? 0.1);
      for (let i = 0; i < d.length; i += 4) {
        const [y, cb, cr] = rgbToYcbcr(d[i], d[i + 1], d[i + 2]);
        let yNorm = Math.min(255, Math.max(0, ((y - 16) * 255) / 219));
        if (yNorm < low || yNorm > high) yNorm *= dimFactor;
        const yNew = Math.min(235, Math.max(16, (yNorm * 219) / 255 + 16));
        const [r, g, b] = ycbcrToRgb(yNew, cb, cr);
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
      break;
    }

    // 8. Dreamy Soft (GLPF)
    case "dreamy_soft": {
      const d0 = Math.max(0.005, Number(params.d0 ?? 0.1));
      const denom = 2 * d0 * d0;
      applyFrequencyOnRgb(d, w, h, (_r, _c, _P, _Q, D) => Math.exp(-(D * D) / denom));
      break;
    }

    // 9. Ghost Glitch (ILPF ringing)
    case "ghost_glitch": {
      const d0 = Math.max(0.005, Number(params.d0 ?? 0.1));
      applyFrequencyOnRgb(d, w, h, (_r, _c, _P, _Q, D) => (D <= d0 ? 1 : 0));
      break;
    }

    // 10. Butterworth Soft (BLPF)
    case "butterworth_soft": {
      const d0 = Math.max(0.005, Number(params.d0 ?? 0.1));
      const order = Math.max(1, Number(params.n ?? 2));
      applyFrequencyOnRgb(d, w, h, (_r, _c, _P, _Q, D) => (D === 0 ? 1 : 1 / (1 + Math.pow(D / d0, 2 * order))));
      break;
    }

    // 11. Detail Pop (High-Boost: k1 + k2 * (1 - GLPF))
    case "detail_pop": {
      const d0 = Math.max(0.005, Number(params.d0 ?? 0.1));
      const k1 = Number(params.k1 ?? 1.0);
      const k2 = Number(params.k2 ?? 1.5);
      const denom = 2 * d0 * d0;
      applyFrequencyOnRgb(d, w, h, (_r, _c, _P, _Q, D) => k1 + k2 * (1 - Math.exp(-(D * D) / denom)));
      break;
    }

    // 12. Sketch Edge (GHPF converted to pencil strokes on light paper)
    case "sketch_edge": {
      const d0 = Math.max(0.005, Number(params.d0 ?? 0.1));
      const denom = 2 * d0 * d0;
      applyFrequencyOnRgb(
        d,
        w,
        h,
        (_r, _c, _P, _Q, D) => 1 - Math.exp(-(D * D) / denom),
        (yOut, cbArr, crArr) => {
          for (let i = 0; i < yOut.length; i++) {
            yOut[i] = Math.min(235, Math.max(16, 235 - Math.abs(yOut[i]) * 4.5));
            cbArr[i] = 128;
            crArr[i] = 128;
          }
        }
      );
      break;
    }

    // 13. Fix Backlight (Homomorphic Filtering on normalized log Y)
    case "fix_backlight": {
      const d0 = Math.max(0.005, Number(params.d0 ?? 0.1));
      const gl = Number(params.gl ?? 0.5);
      const gh = Number(params.gh ?? 2.0);
      const denom = 2 * d0 * d0;
      const n = w * h;
      const yLog = new Float64Array(n);
      const cbArr = new Float64Array(n);
      const crArr = new Float64Array(n);

      for (let i = 0; i < n; i++) {
        const p = i * 4;
        const [y, cb, cr] = rgbToYcbcr(d[p], d[p + 1], d[p + 2]);
        const yNorm = Math.min(1, Math.max(1 / 255, (y - 16) / 219));
        yLog[i] = Math.log(yNorm);
        cbArr[i] = cb;
        crArr[i] = cr;
      }

      const logFiltered = runFrequencyChannelFilter(yLog, h, w, (_r, _c, _P, _Q, D) => {
        const glpf = Math.exp(-(D * D) / denom);
        return (gh - gl) * (1 - glpf) + gl;
      });

      for (let i = 0; i < n; i++) {
        const yOutNorm = Math.min(1, Math.max(0, Math.exp(logFiltered[i])));
        const yNew = Math.min(235, Math.max(16, yOutNorm * 219 + 16));
        const [r, g, b] = ycbcrToRgb(yNew, cbArr[i], crArr[i]);
        const p = i * 4;
        d[p] = r; d[p + 1] = g; d[p + 2] = b;
      }
      break;
    }

    // 14. Anti Moiré (Symmetric Notch Reject around DC)
    case "anti_moire": {
      const u0Norm = Number(params.u0_norm ?? 0.3);
      const v0Norm = Number(params.v0_norm ?? 0.0);
      const rNorm = Number(params.r_norm ?? 0.05);
      const P = nextPow2(Math.max(2 * h - 1, h + 1));
      const Q = nextPow2(Math.max(2 * w - 1, w + 1));
      const du = Math.round(u0Norm * P);
      const dv = Math.round(v0Norm * Q);
      if (du !== 0 || dv !== 0) {
        const rPx = Math.max(1, Math.round(rNorm * P), Math.round(rNorm * Q));
        const r2 = rPx * rPx;
        const cy = P / 2;
        const cx = Q / 2;
        applyFrequencyOnRgb(d, w, h, (r, c) => {
          const ddc = (r - cy) * (r - cy) + (c - cx) * (c - cx);
          if (ddc <= 2) return 1;
          const d1 = (r - (cy + du)) * (r - (cy + du)) + (c - (cx + dv)) * (c - (cx + dv));
          const d2 = (r - (cy - du)) * (r - (cy - du)) + (c - (cx - dv)) * (c - (cx - dv));
          return d1 <= r2 || d2 <= r2 ? 0 : 1;
        });
      }
      break;
    }

    // 15. Vignette (Arithmetic Multiplication with Radial Gaussian Mask)
    case "vignette": {
      const sigma = Math.max(0.05, Number(params.sigma ?? 0.5)) * 1.25;
      const denom = 2 * sigma * sigma;
      const cx = w / 2;
      const cy = h / 2;
      for (let y = 0; y < h; y++) {
        const dy = (y - cy) / Math.max(1, cy);
        for (let x = 0; x < w; x++) {
          const dx = (x - cx) / Math.max(1, cx);
          const r2 = (dx * dx + dy * dy) / 2.0;
          const factor = Math.exp(-r2 / denom);
          const idx = (y * w + x) * 4;
          d[idx] *= factor;
          d[idx + 1] *= factor;
          d[idx + 2] *= factor;
        }
      }
      break;
    }

    // 16. Double Exposure (Gradient / Noise blend with alpha)
    case "double_exposure": {
      const alpha = Math.min(1, Math.max(0, Number(params.alpha ?? 0.5)));
      const texType = String(params.texture_type ?? "gradient");
      let seed = 42;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed & 0xff;
      };
      for (let y = 0; y < h; y++) {
        const gy = (y / Math.max(1, h - 1)) * 255;
        for (let x = 0; x < w; x++) {
          const gx = (x / Math.max(1, w - 1)) * 255;
          const idx = (y * w + x) * 4;
          const tR = texType === "noise" ? nextRand() : gx;
          const tG = texType === "noise" ? nextRand() : gy;
          const tB = texType === "noise" ? nextRand() : 128;
          d[idx] = Math.min(255, Math.max(0, alpha * d[idx] + (1 - alpha) * tR));
          d[idx + 1] = Math.min(255, Math.max(0, alpha * d[idx + 1] + (1 - alpha) * tG));
          d[idx + 2] = Math.min(255, Math.max(0, alpha * d[idx + 2] + (1 - alpha) * tB));
        }
      }
      break;
    }

    // 17. Low Light Denoise (3x3 edge-preserving spatial smoothing)
    case "low_light_denoise": {
      const nFrames = Math.max(1, Number(params.n_frames ?? 4));
      const noiseStd = Math.max(1, Number(params.noise_std ?? 20));
      const sigmaR2 = 2 * Math.pow(noiseStd * 1.5, 2);
      const blend = Math.min(1, 0.35 + (nFrames / 10) * 0.65);
      const copy = new Uint8ClampedArray(d);

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          const cR = copy[idx], cG = copy[idx + 1], cB = copy[idx + 2];
          let aR = 0, aG = 0, aB = 0, wSum = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const py = reflectCoord(y + dy, h);
            for (let dx = -1; dx <= 1; dx++) {
              const px = reflectCoord(x + dx, w);
              const p = (py * w + px) * 4;
              const diff2 = ((copy[p] - cR) ** 2 + (copy[p + 1] - cG) ** 2 + (copy[p + 2] - cB) ** 2) / 3;
              const wt = Math.exp(-diff2 / sigmaR2);
              aR += copy[p] * wt;
              aG += copy[p + 1] * wt;
              aB += copy[p + 2] * wt;
              wSum += wt;
            }
          }
          d[idx] = Math.round(blend * (aR / wSum) + (1 - blend) * cR);
          d[idx + 1] = Math.round(blend * (aG / wSum) + (1 - blend) * cG);
          d[idx + 2] = Math.round(blend * (aB / wSum) + (1 - blend) * cB);
        }
      }
      break;
    }

    // 18. Masking Stencil (Circle / Rect / Square mask with feathering)
    case "masking_stencil": {
      const shape = String(params.shape ?? "circle");
      const feather = Math.max(0, Number(params.feather ?? 5));
      const fNorm = Math.max(0.01, (feather / Math.max(1, Math.min(w, h))) * 4.0);
      const cx = w / 2;
      const cy = h / 2;

      for (let y = 0; y < h; y++) {
        const dy = Math.abs(y - cy) / Math.max(1, cy);
        for (let x = 0; x < w; x++) {
          const dx = Math.abs(x - cx) / Math.max(1, cx);
          let dist = 0;
          if (shape === "rect" || shape === "square") {
            dist = Math.max(dx, dy) / 0.85;
          } else {
            dist = Math.hypot(dx, dy);
          }
          let maskVal = 1;
          if (dist >= 1 + fNorm) maskVal = 0;
          else if (dist > Math.max(0, 1 - fNorm)) {
            const t = (dist - (1 - fNorm)) / (2 * fNorm);
            maskVal = Math.max(0, Math.min(1, 1 - t * t * (3 - 2 * t)));
          }
          const idx = (y * w + x) * 4;
          d[idx] *= maskVal;
          d[idx + 1] *= maskVal;
          d[idx + 2] *= maskVal;
        }
      }
      break;
    }

    // 19. Spatial Median (3x3 median per channel)
    case "spatial_median": {
      const copy = new Uint8ClampedArray(d);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) {
            const vals: number[] = [];
            for (let dy = -1; dy <= 1; dy++) {
              const py = reflectCoord(y + dy, h);
              for (let dx = -1; dx <= 1; dx++) {
                const px = reflectCoord(x + dx, w);
                vals.push(copy[(py * w + px) * 4 + c]);
              }
            }
            vals.sort((a, b) => a - b);
            d[idx + c] = vals[4];
          }
        }
      }
      break;
    }

    // 20. Segment Background (Otsu Thresholding + Morphological Opening & Closing)
    case "segment_background": {
      const kernelSize = Math.max(3, Math.round(Number(params.kernel_size ?? 5)) | 1);
      const total = w * h;
      let sum = 0;
      for (let i = 0; i < 256; i++) sum += i * originalHist[i];
      let sumB = 0, wB = 0, maxVar = -1, threshold = 128;
      for (let t = 0; t < 256; t++) {
        wB += originalHist[t];
        if (wB === 0) continue;
        const wF = total - wB;
        if (wF === 0) break;
        sumB += t * originalHist[t];
        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;
        const betweenVar = wB * wF * (mB - mF) * (mB - mF);
        if (betweenVar > maxVar) {
          maxVar = betweenVar;
          threshold = t;
        }
      }

      const rawMask = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        const p = i * 4;
        const gray = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
        rawMask[i] = gray > threshold ? 1 : 0;
      }

      const kEff = Math.min(7, kernelSize);
      const opened = morphOp(morphOp(rawMask, w, h, kEff, false), w, h, kEff, true);
      const closed = morphOp(morphOp(opened, w, h, kEff, true), w, h, kEff, false);

      for (let i = 0; i < total; i++) {
        if (closed[i] === 0) {
          const p = i * 4;
          d[p] = 255;
          d[p + 1] = 255;
          d[p + 2] = 255;
        }
      }
      break;
    }

    // 21. Face Spotlight
    case "face_spotlight": {
      const cx = w / 2, cy = h / 2;
      const r = Math.min(w, h) * 0.38;
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const idx = (py * w + px) * 4;
          const dist = Math.hypot(px - cx, py - cy) / r;
          const factor = dist <= 1.0
            ? 1.0 + (1.0 - dist) * 0.12
            : Math.max(0.12, 1.0 - (dist - 1.0) * 0.6);
          d[idx] = Math.min(255, d[idx] * factor);
          d[idx + 1] = Math.min(255, d[idx + 1] * factor);
          d[idx + 2] = Math.min(255, d[idx + 2] * factor);
        }
      }
      break;
    }

    // 22. Face Smooth
    case "face_smooth": {
      const strength = Number(params.strength ?? 0.5);
      const k = Math.max(1, Math.round(strength * 4));
      const copy = new Uint8ClampedArray(d);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let r = 0, g = 0, b = 0, count = 0;
          for (let dy = -k; dy <= k; dy++) {
            const py = reflectCoord(y + dy, h);
            for (let dx = -k; dx <= k; dx++) {
              const px = reflectCoord(x + dx, w);
              const p = (py * w + px) * 4;
              r += copy[p]; g += copy[p + 1]; b += copy[p + 2]; count++;
            }
          }
          const idx = (y * w + x) * 4;
          d[idx] = r / count; d[idx + 1] = g / count; d[idx + 2] = b / count;
        }
      }
      break;
    }

    // 23. Face Brighten
    case "face_brighten": {
      const amount = Number(params.amount ?? 1.2);
      for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.min(255, d[i] * amount);
        d[i + 1] = Math.min(255, d[i + 1] * amount);
        d[i + 2] = Math.min(255, d[i + 2] * amount);
      }
      break;
    }

    // 24. Face Vignette (Center-brightening reverse vignette)
    case "face_vignette": {
      const strength = Number(params.strength ?? 0.7);
      const cx = w / 2, cy = h / 2;
      const maxR = Math.hypot(cx, cy);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (y * w + x) * 4;
          const r = Math.hypot(x - cx, y - cy);
          const edgeDim = strength * Math.pow(r / maxR, 1.5);
          const factor = Math.max(1 - strength * 0.5, 1 - edgeDim * 0.5);
          d[idx] = Math.min(255, d[idx] * factor);
          d[idx + 1] = Math.min(255, d[idx + 1] * factor);
          d[idx + 2] = Math.min(255, d[idx + 2] * factor);
        }
      }
      break;
    }

    // 25. Face Cartoon (Color quantization + dark edge contours)
    case "face_cartoon": {
      const copy = new Uint8ClampedArray(d);
      const edges = new Uint8Array(w * h);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = (y * w + x) * 4;
          const gC = 0.299 * copy[idx] + 0.587 * copy[idx + 1] + 0.114 * copy[idx + 2];
          const gR = 0.299 * copy[idx + 4] + 0.587 * copy[idx + 5] + 0.114 * copy[idx + 6];
          const gD = 0.299 * copy[idx + w * 4] + 0.587 * copy[idx + w * 4 + 1] + 0.114 * copy[idx + w * 4 + 2];
          edges[y * w + x] = Math.hypot(gR - gC, gD - gC) > 18 ? 1 : 0;
        }
      }
      const step = 32;
      for (let i = 0; i < d.length; i += 4) {
        if (edges[i / 4]) {
          d[i] = d[i + 1] = d[i + 2] = 20;
        } else {
          d[i] = Math.min(255, Math.round(copy[i] / step) * step);
          d[i + 1] = Math.min(255, Math.round(copy[i + 1] / step) * step);
          d[i + 2] = Math.min(255, Math.round(copy[i + 2] / step) * step);
        }
      }
      break;
    }

    default:
      break;
  }

  ctx.putImageData(imgData, 0, 0);
  const filteredHist = computeHistogram(d);
  const resultBase64 = canvas.toDataURL("image/png").split(",")[1];
  const spectrum = returnAnalysis ? generateSpectrumDataUrl(d, w, h) : null;
  const elapsed = Math.round((performance.now() - t0) * 100) / 100;

  return {
    status: "ok",
    result_image: resultBase64,
    execution_time_ms: elapsed,
    histogram_data: {
      original: originalHist,
      filtered: filteredHist,
    },
    spectrum_image: spectrum,
  };
}
