import { spawn } from 'node:child_process';

const limits = [
  '-limit', 'memory', '64MiB', '-limit', 'map', '128MiB',
  '-limit', 'disk', '0', '-limit', 'thread', '1',
  '-limit', 'width', '4096', '-limit', 'height', '4096', '-limit', 'list-length', '2'
];

export function runMagick(input, args, { maxBytes, unavailable, conversionFailed }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.MAGICK_PATH || 'magick', [...limits, ...args], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true
    });
    const chunks = [];
    let length = 0;
    const timer = setTimeout(() => child.kill(), 10000);
    child.stdin.on('error', () => {});
    child.on('error', () => {
      clearTimeout(timer);
      reject(Object.assign(Error(unavailable), { status: 503 }));
    });
    child.stdout.on('data', chunk => {
      length += chunk.length;
      if (length > maxBytes) child.kill();
      else chunks.push(chunk);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0 || !length || length > maxBytes) {
        reject(Object.assign(Error(conversionFailed), { status: 422 }));
      } else {
        resolve(Buffer.concat(chunks, length));
      }
    });
    child.stdin.end(input);
  });
}
