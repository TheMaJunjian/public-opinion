// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { URL as NodeURL } from 'node:url';
import { expect, it } from 'vitest';

const asset = (path: string) => new NodeURL('../../../frontend/public/' + path, import.meta.url);
const page = async (path: string) => new DOMParser().parseFromString(await readFile(asset(path), 'utf8'), 'text/html');

it('ships the same verified archives and native previews for every extension guide', async () => {
  const hashes = (await readFile(asset('lens/SHA256SUMS.txt'), 'utf8')).trim().split(/\r?\n/);
  expect(hashes).toHaveLength(2);
  const paths = await Promise.all(hashes.map(async line => {
    const [checksum, name] = line.split(/ +/);
    expect(name).toMatch(/^gonglun-(reader|full)-[\d.]+\.zip$/);
    const bytes = await readFile(asset('lens/' + name));
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(checksum);
    return '/lens/' + name;
  }));
  for (const suffix of ['', '-en', '-tw']) {
    const doc = await page('plugin' + suffix + '.html');
    expect([...doc.querySelectorAll('a[download]')].map(a => a.getAttribute('href')).sort()).toEqual([...paths].sort());
    for (const mode of ['list', 'graph']) {
      expect(doc.querySelector('label[for="' + mode + '"]')).not.toBeNull();
      expect(doc.querySelector('.shot.' + mode + ' img')?.getAttribute('src')).toBe('/lens/' + mode + '.png');
      expect((await readFile(asset('lens/' + mode + '.png'))).subarray(1, 4).toString()).toBe('PNG');
    }
    for (const anchor of doc.querySelectorAll('a[href^="#"]')) {
      expect(doc.getElementById(anchor.getAttribute('href')!.slice(1))).not.toBeNull();
    }
    if (suffix !== '-tw') {
      const about = await page('about' + suffix + '.html');
      expect(about.querySelector('a[href="/plugin' + suffix + '.html"]')?.getAttribute('target')).toBe('_blank');
    }
  }
});
