// Area-average downscale of an RGBA bitmap.
//
// Each output pixel is the mean of every source pixel it covers, weighted
// by how much of each one it covers. Unlike nearest-neighbour, which
// keeps one source pixel and drops the rest, no detail is skipped, so
// fine lines (pen and ink, etching, hatching) stay continuous instead
// of breaking into jagged dots. Done as two passes (across, then down).

type Span = { start: number; w: Float64Array };

function spans(from: number, to: number): Span[] {
  const scale = from / to;
  const out: Span[] = [];
  for (let i = 0; i < to; i++) {
    const a = i * scale, b = a + scale;
    const start = Math.floor(a), end = Math.min(from, Math.ceil(b));
    const w = new Float64Array(end - start);
    for (let j = start; j < end; j++) w[j - start] = (Math.min(b, j + 1) - Math.max(a, j)) / scale;
    out.push({ start, w });
  }
  return out;
}

export function shrinkBitmap(
  src: Uint8ClampedArray | Uint8Array, sw: number, sh: number, width: number, height: number,
): Uint8ClampedArray {
  const cols = spans(sw, width), rows = spans(sh, height);

  const mid = new Float32Array(width * sh * 4);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < width; x++) {
      const { start, w } = cols[x];
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0, p = (y * sw + start) * 4; k < w.length; k++, p += 4) {
        const f = w[k];
        r += src[p] * f; g += src[p + 1] * f; b += src[p + 2] * f; a += src[p + 3] * f;
      }
      const o = (y * width + x) * 4;
      mid[o] = r; mid[o + 1] = g; mid[o + 2] = b; mid[o + 3] = a;
    }
  }

  const out = new Uint8ClampedArray(width * height * 4);
  const stride = width * 4;
  for (let y = 0; y < height; y++) {
    const { start, w } = rows[y];
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0, p = start * stride + x * 4; k < w.length; k++, p += stride) {
        const f = w[k];
        r += mid[p] * f; g += mid[p + 1] * f; b += mid[p + 2] * f; a += mid[p + 3] * f;
      }
      const o = (y * width + x) * 4;
      out[o] = Math.round(r); out[o + 1] = Math.round(g); out[o + 2] = Math.round(b); out[o + 3] = Math.round(a);
    }
  }
  return out;
}
