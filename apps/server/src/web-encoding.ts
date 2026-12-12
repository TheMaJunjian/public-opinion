import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const moduleName = /^[\w.-]+\.(?:css|js)$/;
const encodedFolder = '.encoded';

/** Build only. Run after Vite finishes the offline manifest so sidecars never enter its download list. */
export function encodeWebAssets(directory: string) {
  const assets = join(directory, 'assets'), output = join(assets, encodedFolder);
  mkdirSync(output, {recursive: true});
  for (const file of readdirSync(assets, {withFileTypes: true})) {
    if (!file.isFile() || !moduleName.test(file.name)) continue;
    const raw = readFileSync(join(assets, file.name));
    if (raw.length < 512) continue;
    const gzip = gzipSync(raw, {level: 9});
    const br = brotliCompressSync(raw, {params: {[constants.BROTLI_PARAM_QUALITY]: 8}});
    if (gzip.length < raw.length) writeFileSync(join(output, file.name + '.gz'), gzip);
    if (br.length < raw.length) writeFileSync(join(output, file.name + '.br'), br);
  }
}

type Representation = { bytes: Buffer; etag: string };
export type Encodings = Partial<Record<'gzip' | 'br', Representation>>;

/** Load the immutable release once. Builds without sidecars still use normal static serving. */
export function loadWebEncodings(directory: string) {
  const assets = join(directory, 'assets'), folder = join(assets, encodedFolder);
  const encodings = new Map<string, Encodings>();
  if (!existsSync(folder)) return encodings;
  let remaining = 4 * 1024 * 1024;
  for (const file of readdirSync(folder, {withFileTypes: true})) {
    const name = file.name.slice(0, -3), suffix = file.name.slice(-3);
    if (!file.isFile() || !moduleName.test(name) || !['.br', '.gz'].includes(suffix)) continue;
    const path = join(folder, file.name);
    if (!existsSync(join(assets, name)) || statSync(path).size > remaining) continue;
    const bytes = readFileSync(path);
    remaining -= bytes.length;
    const variants: Encodings = encodings.get(name) ?? {};
    variants[suffix === '.br' ? 'br' : 'gzip'] = {
      bytes, etag: '"' + createHash('sha256').update(bytes).digest('base64url') + '"',
    };
    encodings.set(name, variants);
  }
  return encodings;
}
