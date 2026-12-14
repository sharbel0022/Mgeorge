// Adaptive Canvas 2D preprocessing for invoice OCR. Shared by Node and Sites.
// Keeps original document bytes untouched; never fabricates or edits text.

const MAX_PIXELS = 12_000_000;
const TARGET_MAX_EDGE = 2400;
const MIN_SCALE = 1.0;
const MAX_SCALE = 3.0;

/** Compute optimal OCR scaling for low-resolution scans without exceeding pixel caps. */
export function adaptiveOcrTargetSize(width, height, padding = 48) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    throw Error('pixels');
  }
  const pad = Math.max(0, Math.min(64, Math.floor(padding)));
  const maxDim = Math.max(width, height);
  let scale = 1.5;
  if (maxDim < 1600) {
    scale = Math.min(MAX_SCALE, Math.max(1.5, TARGET_MAX_EDGE / maxDim));
  } else if (maxDim >= 2400) {
    scale = 1.0;
  }
  const maxArea = MAX_PIXELS;
  let targetW = Math.ceil(width * scale);
  let targetH = Math.ceil(height * scale);
  if ((targetW + pad * 2) * (targetH + pad * 2) > maxArea) {
    // Fit comfortably inside MAX_PIXELS while never downscaling below 1.0x.
    const available = Math.max(1, maxArea - pad * 4 * (width + height));
    const bounded = Math.max(MIN_SCALE, Math.sqrt(available / (width * height)));
    scale = Math.min(scale, bounded);
    targetW = Math.max(width, Math.floor(width * scale));
    targetH = Math.max(height, Math.floor(height * scale));
  }
  const finalPad = (targetW + pad * 2) * (targetH + pad * 2) <= maxArea ? pad : 0;
  if (targetW * targetH > maxArea) return { width, height, scale: 1, padding: 0 };
  return { width: targetW, height: targetH, scale: targetW / width, padding: finalPad };
}

function histogramPercentiles(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const pct = p => {
    const target = Math.floor(gray.length * p);
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };
  return { p01: pct(0.01), p05: pct(0.05), p50: pct(0.50), p95: pct(0.95), p98: pct(0.98) };
}

function normalizeIllumination(gray, width, height) {
  const cols = Math.min(16, Math.max(4, Math.round(width / 80)));
  const rows = Math.min(16, Math.max(4, Math.round(height / 80)));
  const tileW = width / cols;
  const tileH = height / rows;
  const grid = new Float32Array(cols * rows);
  let minBg = 255, maxBg = 0;
  const hist = new Uint32Array(256);
  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor(r * tileH), y1 = Math.min(height, Math.ceil((r + 1) * tileH));
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor(c * tileW), x1 = Math.min(width, Math.ceil((c + 1) * tileW));
      hist.fill(0);
      let count = 0;
      const stepY = Math.max(1, Math.floor((y1 - y0) / 32));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 32));
      for (let y = y0; y < y1; y += stepY) {
        const rowOff = y * width;
        for (let x = x0; x < x1; x += stepX) { hist[gray[rowOff + x]]++; count++; }
      }
      const target = Math.floor(count * 0.90);
      let acc = 0, bg = 255;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) { bg = v; break; } }
      bg = Math.max(48, bg);
      grid[r * cols + c] = bg;
      if (bg < minBg) minBg = bg;
      if (bg > maxBg) maxBg = bg;
    }
  }
  if (maxBg - minBg < 22 && minBg >= 220) return false;
  for (let y = 0; y < height; y++) {
    const gy = ((y + 0.5) / tileH) - 0.5;
    const r0 = Math.max(0, Math.min(rows - 1, Math.floor(gy)));
    const r1 = Math.min(rows - 1, r0 + 1);
    const fy = Math.max(0, Math.min(1, gy - r0));
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const gx = ((x + 0.5) / tileW) - 0.5;
      const c0 = Math.max(0, Math.min(cols - 1, Math.floor(gx)));
      const c1 = Math.min(cols - 1, c0 + 1);
      const fx = Math.max(0, Math.min(1, gx - c0));
      const b00 = grid[r0 * cols + c0], b10 = grid[r0 * cols + c1];
      const b01 = grid[r1 * cols + c0], b11 = grid[r1 * cols + c1];
      const bg = (b00 * (1 - fx) + b10 * fx) * (1 - fy) + (b01 * (1 - fx) + b11 * fx) * fy;
      const normalized = Math.round((gray[rowOff + x] * 255) / bg);
      gray[rowOff + x] = normalized > 255 ? 255 : normalized;
    }
  }
  return true;
}

function estimateBackgroundNoise(gray, width, height, p50) {
  const floor = Math.max(80, p50 - 25);
  let sumDiff = 0, count = 0;
  const stepY = Math.max(1, Math.floor(height / 200));
  const stepX = Math.max(1, Math.floor(width / 200));
  for (let y = 1; y < height - 1; y += stepY) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x += stepX) {
      const c = gray[rowOff + x];
      if (c >= floor && gray[rowOff + x + 1] >= floor && gray[rowOff + width + x] >= floor) {
        sumDiff += Math.abs(c - gray[rowOff + x + 1]) + Math.abs(c - gray[rowOff + width + x]);
        count += 2;
      }
    }
  }
  return count > 50 ? sumDiff / count : 0;
}

function median3x3(gray, width, height) {
  const out = new Uint8Array(gray.length);
  const win = new Uint8Array(9);
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0, yp = y < height - 1 ? y + 1 : height - 1;
    const r0 = ym * width, r1 = y * width, r2 = yp * width;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0, xp = x < width - 1 ? x + 1 : width - 1;
      win[0] = gray[r0 + xm]; win[1] = gray[r0 + x]; win[2] = gray[r0 + xp];
      win[3] = gray[r1 + xm]; win[4] = gray[r1 + x]; win[5] = gray[r1 + xp];
      win[6] = gray[r2 + xm]; win[7] = gray[r2 + x]; win[8] = gray[r2 + xp];
      // Partial insertion sort for 9 elements (fast, zero allocation)
      for (let i = 1; i < 9; i++) {
        const v = win[i];
        let j = i - 1;
        while (j >= 0 && win[j] > v) { win[j + 1] = win[j]; j--; }
        win[j + 1] = v;
      }
      out[r1 + x] = win[4];
    }
  }
  return out;
}

function unsharp3x3(gray, width, height, amount = 0.45) {
  const out = new Uint8Array(gray.length);
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0, yp = y < height - 1 ? y + 1 : height - 1;
    const r0 = ym * width, r1 = y * width, r2 = yp * width;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0, xp = x < width - 1 ? x + 1 : width - 1;
      const blur = (gray[r0 + xm] + 2 * gray[r0 + x] + gray[r0 + xp]
        + 2 * gray[r1 + xm] + 4 * gray[r1 + x] + 2 * gray[r1 + xp]
        + gray[r2 + xm] + 2 * gray[r2 + x] + gray[r2 + xp]) / 16;
      const v = Math.round(gray[r1 + x] + amount * (gray[r1 + x] - blur));
      out[r1 + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

/** Detect small skew angles (-12..+12 deg) via horizontal projection variance. */
export function detectSkewAngle(gray, width, height) {
  const maxW = 420;
  const ds = Math.max(1, Math.ceil(Math.max(width, height) / maxW));
  const sw = Math.floor(width / ds), sh = Math.floor(height / ds);
  if (sw < 40 || sh < 40) return 0;
  const { p50 } = histogramPercentiles(gray);
  const inkThreshold = Math.max(40, p50 - 38);
  const ptsX = [], ptsY = [];
  const cx = sw / 2, cy = sh / 2;
  for (let y = 0; y < sh; y++) {
    const sy = y * ds * width;
    for (let x = 0; x < sw; x++) {
      if (gray[sy + x * ds] < inkThreshold) {
        ptsX.push(x - cx);
        ptsY.push(y - cy);
      }
    }
  }
  // Require enough foreground ink pixels (and exclude dense solid fills > 40%).
  if (ptsX.length < 150 || ptsX.length > sw * sh * 0.4) return 0;
  const bins = sh + Math.ceil(sw * 0.25) * 2 + 4;
  const offset = Math.floor(bins / 2);
  const counts = new Int32Array(bins);
  const scoreAngle = deg => {
    const rad = (-deg * Math.PI) / 180;
    const sin = Math.sin(rad), cos = Math.cos(rad);
    counts.fill(0);
    for (let i = 0; i < ptsX.length; i++) {
      const ry = Math.round(ptsX[i] * sin + ptsY[i] * cos) + offset;
      if (ry >= 0 && ry < bins) counts[ry]++;
    }
    let energy = 0;
    for (let i = 0; i < bins; i++) {
      const c = counts[i];
      if (c) energy += c * c;
    }
    return energy;
  };
  const zeroScore = scoreAngle(0);
  if (zeroScore <= 0) return 0;
  let bestDeg = 0, bestScore = zeroScore;
  for (let deg = -12; deg <= 12; deg += 1) {
    if (deg === 0) continue;
    const s = scoreAngle(deg);
    if (s > bestScore) { bestScore = s; bestDeg = deg; }
  }
  const coarseBest = bestDeg;
  for (let deg = coarseBest - 1.0; deg <= coarseBest + 1.001; deg += 0.2) {
    const rounded = Math.round(deg * 10) / 10;
    if (rounded < -12 || rounded > 12) continue;
    const s = scoreAngle(rounded);
    if (s > bestScore) { bestScore = s; bestDeg = rounded; }
  }
  // Require a decisive sharpness improvement over 0° to avoid rotating upright pages.
  return Math.abs(bestDeg) >= 0.4 && bestScore > zeroScore * 1.12 ? bestDeg : 0;
}

export function rotateCanvas90(canvas, degrees, createCanvasFn) {
  const norm = ((degrees % 360) + 360) % 360;
  if (norm === 0) return canvas;
  const swap = norm === 90 || norm === 270;
  const out = createCanvasFn(swap ? canvas.height : canvas.width, swap ? canvas.width : canvas.height);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((norm * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

/**
 * Normalize lighting, contrast, noise, skew, resolution and margins on a copy
 * of the rendered page canvas. Original input bytes remain untouched.
 */
export function preprocessCanvasForOcr(canvas, createCanvasFn, { denoise = false, sharpen = false, padding = 32, detectSkew = true } = {}) {
  const width = canvas.width, height = canvas.height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    throw Error('pixels');
  }
  const work = createCanvasFn(width, height);
  const wctx = work.getContext('2d');
  wctx.drawImage(canvas, 0, 0);
  const img = wctx.getImageData(0, 0, width, height);
  const rgba = img.data;
  let gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
    // Composite transparent pixels over crisp white paper.
    const af = a / 255;
    const cr = r * af + 255 * (1 - af);
    const cg = g * af + 255 * (1 - af);
    const cb = b * af + 255 * (1 - af);
    const luma = 0.299 * cr + 0.587 * cg + 0.114 * cb;
    const minC = Math.min(cr, cg, cb);
    gray[p] = Math.round(Math.min(luma, 0.65 * minC + 0.35 * luma));
  }
  const initial = histogramPercentiles(gray);
  if (initial.p98 - initial.p01 < 12) {
    // Blank or uniform page: never amplify flat sensor noise into fake text.
    return { canvas, metrics: { blank: true, inverted: false, illuminationNormalized: false, contrastStretched: false, denoised: false, skewDeg: 0, scale: 1 } };
  }
  let inverted = false;
  if (initial.p50 < 80 && initial.p98 > 170) {
    inverted = true;
    for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i];
  }
  const illuminationNormalized = normalizeIllumination(gray, width, height);
  const afterIllum = histogramPercentiles(gray);
  const noiseScore = estimateBackgroundNoise(gray, width, height, afterIllum.p50);
  const shouldDenoise = denoise || noiseScore > 6.5;
  if (shouldDenoise) gray = median3x3(gray, width, height);
  const stats = histogramPercentiles(gray);
  let contrastStretched = false;
  if (stats.p01 > 28 || stats.p98 < 238 || (stats.p98 - stats.p01) < 205 || shouldDenoise) {
    const black = stats.p01;
    const white = Math.max(black + 16, Math.min(255, stats.p95));
    const span = white - black;
    for (let i = 0; i < gray.length; i++) {
      const v = gray[i];
      gray[i] = v <= black ? 0 : v >= white ? 255 : Math.round(((v - black) * 255) / span);
    }
    contrastStretched = true;
  }
  if (sharpen) gray = unsharp3x3(gray, width, height, 0.45);
  const skewDeg = detectSkew ? detectSkewAngle(gray, width, height) : 0;

  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const v = gray[p];
    rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255;
  }
  wctx.putImageData(img, 0, 0);

  let deskewed = work;
  if (skewDeg !== 0) {
    const rot = createCanvasFn(width, height);
    const rctx = rot.getContext('2d');
    rctx.fillStyle = '#ffffff';
    rctx.fillRect(0, 0, width, height);
    rctx.imageSmoothingQuality = 'high';
    rctx.translate(width / 2, height / 2);
    rctx.rotate((-skewDeg * Math.PI) / 180);
    rctx.drawImage(work, -width / 2, -height / 2);
    deskewed = rot;
  }

  const target = adaptiveOcrTargetSize(width, height, padding);
  const outW = target.width + target.padding * 2;
  const outH = target.height + target.padding * 2;
  const out = createCanvasFn(outW, outH);
  const octx = out.getContext('2d');
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, outW, outH);
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(deskewed, target.padding, target.padding, target.width, target.height);

  return {
    canvas: out,
    metrics: { blank: false, inverted, illuminationNormalized, contrastStretched, denoised: shouldDenoise, skewDeg, scale: target.scale },
  };
}
