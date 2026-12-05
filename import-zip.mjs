import { inflateRawSync } from 'node:zlib';
import { crc32 } from './image-tools.mjs';

export const MAX_UPLOAD_BYTES = 24 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_IMPORT_ITEMS = 120;
const MAX_EXPANDED_BYTES = 48 * 1024 * 1024;
const invalid = () => Object.assign(Error('Invalid or unsupported ZIP archive'), { status: 400 });
const tooLarge = () => Object.assign(Error('ZIP archive exceeds the import limits'), { status: 413 });

function endOfDirectory(bytes) {
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50 && i + 22 + bytes.readUInt16LE(i + 20) === bytes.length) {
      return i;
    }
  }
  throw invalid();
}

export function readStickerZip(bytes) {
  const end = endOfDirectory(bytes);
  const count = bytes.readUInt16LE(end + 10);
  const start = bytes.readUInt32LE(end + 16);
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6) ||
      bytes.readUInt16LE(end + 8) !== count || start + bytes.readUInt32LE(end + 12) !== end) throw invalid();
  if (count > MAX_IMPORT_ITEMS * 4) throw tooLarge();

  const files = [];
  let expanded = 0;
  let offset = start;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) throw invalid();
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const crc = bytes.readUInt32LE(offset + 16);
    const compressed = bytes.readUInt32LE(offset + 20);
    const size = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const local = bytes.readUInt32LE(offset + 42);
    const nameOffset = offset + 46;
    const next = nameOffset + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
    if (next > end || bytes.readUInt16LE(offset + 34)) throw invalid();
    const nameBytes = bytes.subarray(nameOffset, nameOffset + nameLength);
    const name = nameBytes.toString('utf8');
    offset = next;

    // Read image entries into memory. Archive names are never used as filesystem paths.
    const parts = name.replaceAll('\\', '/').split('/');
    const filename = parts.at(-1);
    if (!/\.(png|webp)$/i.test(filename) || parts.includes('__MACOSX') || filename.startsWith('._')) continue;
    if (parts.some(part => part === '..') || name.includes('\0') || flags & ~(0x800 | 8 | 6) ||
        ![0, 8].includes(method) || local + 30 > start || bytes.readUInt32LE(local) !== 0x04034b50 ||
        bytes.readUInt16LE(local + 6) !== flags || bytes.readUInt16LE(local + 8) !== method) throw invalid();
    const dataOffset = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    if (dataOffset + compressed > start || bytes.readUInt16LE(local + 26) !== nameLength ||
        !nameBytes.equals(bytes.subarray(local + 30, local + 30 + nameLength))) throw invalid();

    expanded += size;
    if (size > MAX_IMAGE_BYTES || expanded > MAX_EXPANDED_BYTES || files.length >= MAX_IMPORT_ITEMS) throw tooLarge();
    const payload = bytes.subarray(dataOffset, dataOffset + compressed);
    let image;
    try {
      image = method === 0 ? payload : inflateRawSync(payload, { maxOutputLength: Math.max(1, size) });
    } catch {
      throw invalid();
    }
    if (image.length !== size || crc32(image) !== crc) throw invalid();
    files.push({ name: filename, bytes: image });
  }
  if (offset !== end) throw invalid();
  if (!files.length) throw Object.assign(Error('ZIP contains no PNG or WebP images'), { status: 400 });
  return files;
}
