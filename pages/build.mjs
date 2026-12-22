import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { home, page } from './site.mjs';

// Keep drafts, workspace files, build scripts and test fixtures out of the published tree.
const files = ['conversation.webp', 'gonglun.svg', 'noto-serif-sc.woff2', 'OFL.txt', 'site.css', 'model.mjs', 'demo.mjs'];
export async function build(out, revision = 'local') {
  if (!/^(?:local|[a-f0-9]{40})$/.test(revision)) throw new Error('Unexpected revision');
  const hash = createHash('sha256');
  const assets = new Map();
  for (const name of files) {
    const bytes = await readFile(new URL('assets/' + name, import.meta.url));
    hash.update(name).update(bytes);
    assets.set(name, bytes);
  }
  const dir = 'assets/' + hash.digest('hex').slice(0,12);
  await mkdir(join(out,dir), { recursive:true });
  await mkdir(join(out,'en'), { recursive:true });
  for (const [name,bytes] of assets) await writeFile(join(out,dir,name),bytes);
  await writeFile(join(out,'index.html'),page('zh-CN',dir,revision));
  await writeFile(join(out,'en','index.html'),page('en',dir,revision));
  await writeFile(join(out,'404.html'),`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>公论 · Gonglun</title><meta name="robots" content="noindex">
<style>body{margin:14vh auto;padding:1.5rem;max-width:34rem;background:#faf8f0;color:#123c32;font:1.2rem/1.65 system-ui}a{color:#075745}img{border-radius:14px}</style>
<main><img src="${home}${dir}/gonglun.svg" width="60" height="60" alt=""><h1>公论 · Gonglun</h1>
<p>这个地址找不到页面。<a href="${home}">返回公论体验页</a></p>
<p lang="en">Page not found. <a href="${home}en/">Explore Gonglun in English</a></p></main></html>`);
  await writeFile(join(out,'sitemap.xml'),`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${home}</loc></url>
  <url><loc>${home}en/</loc></url>
</urlset>
`);
  return dir;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const output = resolve(process.argv[2] || 'pages/dist');
  const dir = await build(output, process.env.GITHUB_SHA || 'local');
  console.log(`Built Chinese and English pages in ${output} (${dir})`);
}
