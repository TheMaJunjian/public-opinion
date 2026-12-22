import express from 'express';
import request from 'supertest';
import { mkdtemp, mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { webAssets } from './web.js';
import { encodeWebAssets, loadWebEncodings } from './web-encoding.js';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

it('serves the English introduction and its demo without falling back to the app shell', async () => {
  const directory = fileURLToPath(new URL('../../../frontend/public/', import.meta.url));
  const app = express().use(webAssets(directory));
  const chinese = await request(app).get('/about.html').expect(200);
  expect(chinese.text).toContain('href="/about-en.html"');
  const english = await request(app).get('/about-en.html').expect(200).expect('Content-Type', /text\/html/);
  expect(english.text).toContain('<html lang="en">');
  expect(english.text).toContain('href="about.html"');
  expect(english.text).toContain('Message graph');
  expect(english.text).toContain('Contribution points');
  for (const asset of ['list.png', 'graph.png', 'focus.png', 'Gonglun-EN.png']) {
    expect(english.text).toContain('gonglun-en/' + asset);
    await request(app).get('/gonglun-en/' + asset).expect(200).expect('Content-Type', /image\/png/);
  }
  await request(app).get('/gonglun-en/page.css').expect(200).expect('Content-Type', /text\/css/);
  await request(app).get('/gonglun-en/page.js').expect(200).expect('Content-Type', /javascript/);
  await request(app).get('/gonglun-en/tour.mp4').set('Range', 'bytes=0-31')
    .expect(206).expect('Content-Type', /video\/mp4/).expect('Content-Range', /^bytes 0-31\//);
});

it('revalidates entries and deployment metadata, caches hashed assets and preserves missing-module errors', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gonglun-web-'));
  try {
    await mkdir(join(directory, 'assets'));
    await mkdir(join(directory, 'docs'));
    await writeFile(join(directory, 'index.html'), '<html>公论</html>');
    await writeFile(join(directory, 'build.json'), '{"id":"release-a"}');
    await writeFile(join(directory, 'assets', 'index-hash.js'), 'export {};');
    await writeFile(join(directory, 'docs', 'usage.md'), '# 公论现行规则\n\n真假、价值至少一项大于 0。');
    const app = express().use(webAssets(directory));
    for (const path of ['/', '/index.html', '/viewer', '/build.json']) {
      expect((await request(app).get(path).expect(200)).headers['cache-control']).toBe('no-store');
    }
    expect((await request(app).get('/assets/index-hash.js').expect(200)).headers['cache-control']).toContain('immutable');
    const document = await request(app).get('/docs/usage.md').expect(200);
    expect(document.headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(document.headers['cache-control']).toBe('no-store');
    expect(document.text).toContain('真假、价值至少一项大于 0');
    await request(app).get('/assets/missing.js').expect(404);
    await writeFile(join(directory, 'build.json'), '{"id":"release-b"}');
    expect((await request(app).get('/build.json').expect(200)).body).toEqual({ id: 'release-b' });
  } finally {
    expect(dirname(resolve(directory))).toBe(resolve(tmpdir()));
    expect(basename(directory).startsWith('gonglun-web-')).toBe(true);
    await rm(directory, { recursive: true, force: true });
  }
});

it('negotiates precompressed scripts and styles without changing ranges or exposing sidecars', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gonglun-web-'));
  try {
    const assets = join(directory, 'assets');
    await mkdir(assets);
    const raw = 'export const message = "' + '在线讨论'.repeat(500) + '";';
    await writeFile(join(assets, 'entry-a.js'), raw);
    await writeFile(join(assets, 'style-a.css'), '.example { color: red }\n'.repeat(100));
    await writeFile(join(assets, 'small.js'), 'export {};');
    await writeFile(join(assets, 'gone-a.js'), raw);
    await writeFile(join(directory, 'index.html'), 'entry');
    encodeWebAssets(directory);
    await unlink(join(assets, 'gone-a.js'));
    const encoded=loadWebEncodings(directory);
    expect(encoded.size).toBe(2);
    expect(brotliDecompressSync(encoded.get('entry-a.js')!.br!.bytes).toString()).toBe(raw);
    expect(gunzipSync(encoded.get('entry-a.js')!.gzip!.bytes).toString()).toBe(raw);
    const app = express().use(webAssets(directory));
    const path = '/assets/entry-a.js';
    const get=(coding:string)=>request(app).get(path).set('Accept-Encoding',coding);
    const br = await get('gzip, deflate, br').expect(200);
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers.vary).toContain('Accept-Encoding');
    expect(br.headers['content-type']).toContain('javascript');
    expect(br.headers['cache-control']).toContain('immutable');
    const gzip = await get('br;q=0.4, gzip;q=1').expect(200);
    expect(gzip.headers['content-encoding']).toBe('gzip');
    expect(gzip.text).toBe(raw);
    expect(gzip.headers.etag).not.toBe(br.headers.etag);
    await get('br').set('If-None-Match',br.headers.etag).expect(304);
    await get('gzip').set('If-None-Match',br.headers.etag).expect(200);
    const plain = await get('gzip;q=0, br;q=0, identity').expect(200);
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.text).toBe(raw);
    await get('identity;q=0, *;q=0').expect(406);
    const range = await get('gzip').set('Range','bytes=0-5').expect(206);
    expect(range.text).toBe('export');
    expect(range.headers['content-encoding']).toBeUndefined();
    await request(app).head('/assets/style-a.css').set('Accept-Encoding','br').expect('Content-Type',/text\/css/).expect('Content-Encoding','br').expect(200);
    await request(app).get('/assets/.encoded/entry-a.js.gz').expect(404);
    await request(app).get('/assets/gone-a.js').expect(404);
  } finally {
    expect(dirname(directory)).toBe(resolve(tmpdir()));
    expect(basename(directory).startsWith('gonglun-web-')).toBe(true);
    await rm(directory, { recursive: true, force: true });
  }
});
