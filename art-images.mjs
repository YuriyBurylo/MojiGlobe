import sharp from 'sharp';

const open = bytes => sharp(bytes, { limitInputPixels: 8_000_000, failOn: 'warning' });
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

export async function decodeArtwork(bytes, format = 'png') {
  const image = open(bytes);
  const metadata = await image.metadata();
  const acceptedFormats = Array.isArray(format) ? format : [format];
  if (!acceptedFormats.includes(metadata.format) || metadata.pages > 1 || metadata.width > 4096 || metadata.height > 4096) {
    throw Error('Unsupported image format or dimensions');
  }
  const { data, info } = await image.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, p: data };
}

function closeColor(p, a, b, limit = 28) {
  return Math.abs(p[a] - p[b]) <= limit && Math.abs(p[a + 1] - p[b + 1]) <= limit && Math.abs(p[a + 2] - p[b + 2]) <= limit;
}

export function removeEdgeBackground({ w, h, p }, tolerance = 28) {
  const corners = [0, w - 1, (h - 1) * w, w * h - 1].map(i => i * 4);
  const bg = corners.find(i => p[i + 3] >= 248 && corners.filter(j => p[j + 3] >= 248 && closeColor(p, i, j)).length >= 3);
  if (bg === undefined) return;
  const queue = new Uint32Array(w * h);
  let tail = 0;
  function visit(pixel) {
    const i = pixel * 4;
    if (p[i + 3] >= 248 && closeColor(p, i, bg, tolerance)) {
      p[i + 3] = 0;
      queue[tail++] = pixel;
    }
  }
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { visit(y * w); visit(y * w + w - 1); }
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
}

export async function resizeArtwork({ w, h, p }, { size = 512, requireAlpha = false } = {}) {
  let left = w, top = h, right = -1, bottom = -1, empty = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (p[(y * w + x) * 4 + 3] < 16) {
        empty++;
        continue;
      }
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) throw Error('Empty image');
  if (requireAlpha && empty < w * h * 0.015) throw Error('Provider returned an opaque image');
  const width = right - left + 1, height = bottom - top + 1;
  const edge = Math.round(size * 0.87);
  const { data, info } = await sharp(p, { raw: { width: w, height: h, channels: 4 } })
    .extract({ left, top, width, height }).resize(edge, edge, { fit: 'inside' })
    .png().toBuffer({ resolveWithObject: true });
  const x = Math.floor((size - info.width) / 2), y = Math.floor((size - info.height) / 2);
  return sharp(data).extend({
    left: x, right: size - info.width - x, top: y, bottom: size - info.height - y, background: transparent
  }).png().toBuffer();
}

export async function normalizeArtwork(bytes, options) {
  return resizeArtwork(await decodeArtwork(bytes), options);
}
