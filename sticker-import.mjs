import { createHash } from 'node:crypto';
import { normalizeRGBA } from './image-tools.mjs';
import { decodeArtwork, removeEdgeBackground, resizeArtwork } from './art-images.mjs';
import { readStickerZip, MAX_UPLOAD_BYTES, MAX_IMAGE_BYTES, MAX_IMPORT_ITEMS } from './import-zip.mjs';

export const importBodyLimit = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 128 * 1024;
const error = (message, status = 400) => Object.assign(Error(message), { status });

function importFiles(files) {
  if (!Array.isArray(files) || !files.length || files.length > MAX_IMPORT_ITEMS) {
    throw error(`Select 1–${MAX_IMPORT_ITEMS} PNG, WebP or ZIP files`);
  }
  let total = 0;
  let unpacked = 0;
  const images = [];
  for (const file of files) {
    const { name, base64 } = file ?? {};
    if (typeof name !== 'string' || !name || name.length > 255 || /[\\/\p{Cc}]/u.test(name) ||
        !/\.(png|webp|zip)$/i.test(name) || typeof base64 !== 'string' || !base64 ||
        base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw error('Invalid upload');
    const bytes = Buffer.from(base64, 'base64');
    total += bytes.length;
    if (total > MAX_UPLOAD_BYTES) throw error('Uploads are limited to 24 MiB per batch', 413);
    const zip = /\.zip$/i.test(name);
    if (!zip && bytes.length > MAX_IMAGE_BYTES) throw error('Individual images are limited to 4 MiB', 413);
    const batch = zip ? readStickerZip(bytes) : [{ name, bytes }];
    unpacked += batch.reduce((size, image) => size + image.bytes.length, 0);
    if (unpacked > 48 * 1024 * 1024) throw error('Expanded images exceed the batch size limit', 413);
    images.push(...batch);
    if (images.length > MAX_IMPORT_ITEMS) throw error(`A batch can contain at most ${MAX_IMPORT_ITEMS} images`, 413);
  }
  return images;
}

async function pixels({ name, bytes }) {
  try {
    return await decodeArtwork(bytes, /\.png$/i.test(name) ? 'png' : 'webp');
  } catch {
    throw error('Image is too large or has unsupported dimensions', 422);
  }
}

function bands(active, minGap) {
  const ranges = [];
  let last = -Infinity;
  for (let n = 0; n < active.length; n++) {
    if (!active[n]) continue;
    if (n - last - 1 >= minGap) ranges.push([n, n + 1]);
    else ranges.at(-1)[1] = n + 1;
    last = n;
  }
  return ranges;
}

function sheetCells({ w, h, p }, mode, rows, columns) {
  if (mode === 'single') return [[0, 0, w, h]];
  if (mode === 'grid') {
    if (rows > h || columns > w) throw error('Grid cells exceed the image dimensions', 422);
    return Array.from({ length: rows * columns }, (_, i) => {
      const x = i % columns, y = Math.floor(i / columns);
      return [Math.floor(x * w / columns), Math.floor(y * h / rows), Math.floor((x + 1) * w / columns), Math.floor((y + 1) * h / rows)];
    });
  }

  const gap = Math.max(2, Math.round(Math.min(w, h) / 100));
  const occupiedRows = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (p[(y * w + x) * 4 + 3] >= 16) { occupiedRows[y] = 1; break; }
    }
  }
  return bands(occupiedRows, gap).flatMap(([y0, y1]) => {
    const occupiedColumns = new Uint8Array(w);
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        if (p[(y * w + x) * 4 + 3] >= 16) occupiedColumns[x] = 1;
      }
    }
    return bands(occupiedColumns, gap).map(([x0, x1]) => [x0, y0, x1, y1]);
  });
}

function crop({ w, p }, [x0, y0, x1, y1]) {
  const width = x1 - x0, height = y1 - y0;
  const result = Buffer.alloc(width * height * 4);
  for (let y = y0; y < y1; y++) p.copy(result, (y - y0) * width * 4, (y * w + x0) * 4, (y * w + x1) * 4);
  return { w: width, h: height, p: result };
}

function stickerName(filename, index, multiple) {
  const suffix = multiple ? ` ${String(index + 1).padStart(2, '0')}` : '';
  const name = filename.normalize('NFC').replace(/\.[^.]+$/, '').replace(/[_.-]+/g, ' ').trim()
    .replace(/\s+/g, ' ').replace(/(^|\s)\p{Ll}/gu, letter => letter.toUpperCase());
  return (name || 'Sticker').slice(0, 100 - suffix.length).trimEnd() + suffix;
}

function pixelFingerprint({ p }) {
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) p.fill(0, i, i + 3);
  }
  return createHash('sha256').update(p).digest('hex');
}

function appearance(image) {
  const { p } = normalizeRGBA(image, { size: 16 });
  const signature = Buffer.alloc(16 * 4);
  for (let y = 0; y < 16; y += 4) for (let x = 0; x < 16; x += 4) {
    const sums = [0, 0, 0, 0];
    for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) {
      const i = ((y + dy) * 16 + x + dx) * 4;
      for (let c = 0; c < 3; c++) sums[c] += p[i + c] * p[i + 3] / 255;
      sums[3] += p[i + 3];
    }
    const index = (y + x / 4) * 4;
    for (let c = 0; c < 4; c++) signature[index + c] = Math.round(sums[c] / 16);
  }
  return signature.toString('hex');
}

export async function stickerFingerprint(png, normalize = false) {
  const pixels = await decodeArtwork(png);
  return { fingerprint: pixelFingerprint(normalize ? normalizeRGBA(pixels) : pixels), appearance: appearance(pixels) };
}

export async function prepareStickerImport({ files, mode = 'single', rows, columns, removeBackground = true, tolerance = 28 }) {
  if (!['single', 'auto', 'grid'].includes(mode) || typeof removeBackground !== 'boolean') throw error('Invalid image processing options');
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 100) throw error('Enter a background tolerance between 0 and 100');
  if (mode === 'grid' && (!Number.isInteger(rows) || !Number.isInteger(columns) ||
      rows < 1 || columns < 1 || rows * columns > MAX_IMPORT_ITEMS)) throw error('Enter a grid with 1–120 cells');

  const candidates = [];
  const skipped = [];
  let pixelCount = 0;
  let outputBytes = 0;
  const deadline = Date.now() + 90000;
  for (const file of importFiles(files)) {
    if (Date.now() > deadline) throw error('Import took too long. Try a smaller batch.', 408);
    try {
      const image = await pixels(file);
      pixelCount += image.w * image.h;
      if (pixelCount > 100e6) throw error('Image batch is too large. Try a smaller batch.', 413);
      if (removeBackground) removeEdgeBackground(image, tolerance);
      const cells = sheetCells(image, mode, rows, columns);
      if (cells.length > MAX_IMPORT_ITEMS) throw error('A sheet can contain at most 120 stickers', 413);
      const previousCount = candidates.length;
      for (const [index, box] of cells.entries()) {
        const part = mode === 'single' ? image : crop(image, box);
        if (!part.p.some((value, i) => i % 4 === 3 && value >= 16)) continue;
        if (candidates.length >= MAX_IMPORT_ITEMS) throw error('An import can create at most 120 stickers', 413);
        const normalized = normalizeRGBA(part);
        const png = await resizeArtwork(part);
        const preview = 'data:image/png;base64,' + (await resizeArtwork(part, { size: 128 })).toString('base64');
        outputBytes += png.length + preview.length;
        if (outputBytes > 32 * 1024 * 1024) throw error('Processed images exceed 32 MiB. Try a smaller batch.', 413);
        candidates.push({ name: stickerName(file.name, index, cells.length > 1), png, preview,
          fingerprint: pixelFingerprint(normalized), appearance: appearance(part) });
      }
      if (candidates.length === previousCount) skipped.push({ name: file.name, reason: 'Image contains no visible stickers' });
    } catch (err) {
      if (err.status !== 422) throw err;
      skipped.push({ name: file.name, reason: err.message });
    }
  }
  return { candidates, skipped };
}
