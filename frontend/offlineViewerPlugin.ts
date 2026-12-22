import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

/** Precache the complete build, including lazy views and worker chunks. Never cache API responses. */
export function createOfflineWorkerSource(files: string[], version: string, hashes: string[] = []): string {
  return `const VERSION = ${JSON.stringify(version)};
const PREFIX = 'gonglun-offline-viewer-';
const CACHE = PREFIX + VERSION;
const ROOT = self.registration.scope;
const FILES = ${JSON.stringify(files)}.map(path => new URL(path, ROOT).href);
const HASHES = ${JSON.stringify(hashes.map(hash=>Buffer.from(hash,'hex').toString('base64')))};
const ASSETS = new Set(FILES);
const INDEX = new URL('index.html', ROOT).href;
const BASE = new URL(ROOT).pathname;
const clientVersions = new Map();
async function reuse(previous, cache, request, expected) {
  if (!expected || !previous) return false;
  try {
    const hit = await previous.match(request, { ignoreVary: true });
    if (!hit || !hit.ok) return false;
    const digest = await crypto.subtle.digest('SHA-256', await hit.clone().arrayBuffer());
    if (btoa(String.fromCharCode(...new Uint8Array(digest))) !== expected) return false;
    await cache.put(request, hit);
    return true;
  } catch { return false; }
}
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  try {
    const last = (await caches.keys()).filter(name => name.startsWith(PREFIX) && name !== CACHE).at(-1);
    const previous = last && await caches.open(last);
    // Complete offline coverage without flooding the first visit with every lazy chunk at once.
    for (let offset = 0; offset < FILES.length; offset += 2) {
      const requests = await Promise.all(FILES.slice(offset, offset + 2).map(async (url, i) => {
        const immutable = new URL(url).pathname.startsWith(BASE+'assets/');
        const hash = HASHES[offset+i];
        // A deploy during installation must not pair this worker with a different app shell.
        const request = new Request(url, { cache: immutable ? 'default' : 'reload', credentials: 'omit', priority: 'low',
          integrity: hash ? 'sha256-' + hash : '' });
        return await reuse(previous, cache, request, hash) ? null : request;
      }));
      if (requests.some(Boolean)) await cache.addAll(requests.filter(Boolean));
    }
    await self.skipWaiting();
  } catch (error) { await caches.delete(CACHE); throw error; }
})()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
// Never guess the build of a still-open tab. Retain an extra previous build for a restored page.
async function releaseOldBuilds() {
  if (!self.clients.matchAll) return;
  const windows = await self.clients.matchAll({ type:'window', includeUncontrolled:true });
  if (windows.some(tab => !clientVersions.has(tab.id))) return;
  const keep = new Set(windows.map(tab => PREFIX + clientVersions.get(tab.id)));
  const names = await caches.keys();
  if (!names.includes(CACHE)) return;
  const old = names.slice(0,names.indexOf(CACHE)).filter(name => name.startsWith(PREFIX));
  for (const name of old.slice(0,-1)) if (!keep.has(name)) await caches.delete(name);
  const ids = new Set(windows.map(tab => tab.id));
  for (const id of clientVersions.keys()) if (!ids.has(id)) clientVersions.delete(id);
}
// Older version caches remain usable by tabs still holding old lazy-chunk URLs.
async function cachedAsset(request) {
  const current = await caches.open(CACHE);
  // These are anonymous, build-time static resources. Some static hosts add
  // Vary: Origin even though module and worker responses have identical bytes.
  const found = await current.match(request, { ignoreVary: true });
  if (found) return found;
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue;
    const previous = await (await caches.open(name)).match(request, { ignoreVary: true });
    if (previous) return previous;
  }
}
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== new URL(ROOT).origin || !url.pathname.startsWith(BASE)) return;
  // Navigation requests may include a chapter or demo state. The browser
  // handles that fragment, while the precache only knows the file URL.
  url.hash = '';
  const path = url.pathname.slice(BASE.length);
  if (path === 'api' || path.startsWith('api/') || path === 'build.json' || path === 'offline-worker.js') return;
  const isAppPage = request.mode === 'navigate' && /^(?:index\\.html|viewer|messages(?:\\/[^/]+)?|login|register)?\\/?$/.test(path);
  if (isAppPage) {
    event.respondWith((async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const response = await fetch(request, { signal: controller.signal });
        if (response.ok) return response;
        return await (await caches.open(CACHE)).match(INDEX) || response;
      } catch (error) {
        const fallback = await (await caches.open(CACHE)).match(INDEX);
        if (fallback) return fallback;
        throw error;
      } finally { clearTimeout(timer); }
    })());
  } else if (ASSETS.has(url.href) || path.startsWith('assets/')) {
    event.respondWith((async () => await cachedAsset(url.href) || fetch(request))());
  }
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'OFFLINE_VIEWER_STATUS' || !event.ports?.[0]) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const saved = new Set((await cache.keys()).map(request => request.url));
    const ready = FILES.every(url => saved.has(url));
    event.ports[0].postMessage({ version: VERSION, ready });
    if (ready && event.source?.id && event.data.version) {
      clientVersions.set(event.source.id, event.data.version);
      await releaseOldBuilds().catch(() => {});
    }
  })());
});
`;
}

export function offlineViewerPlugin(version: string): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'offline-viewer', apply: 'build', enforce: 'post',
    configResolved(value) { config = value; },
    async writeBundle() {
      const directory = resolve(config.root, config.build.outDir);
      const walk = async (folder: string): Promise<string[]> => {
        const entries = await readdir(folder, { withFileTypes: true });
        const parts = await Promise.all(entries.map(entry => entry.isDirectory() ? walk(resolve(folder, entry.name))
          : Promise.resolve([relative(directory, resolve(folder, entry.name)).replaceAll('\\', '/')]))) ;
        return parts.flat();
      };
      const files = (await walk(directory)).filter(file => !['offline-worker.js', 'build.json'].includes(file) && !file.endsWith('.map')).sort();
      if (!files.includes('index.html')) throw new Error('离线阅览构建缺少入口页面');
      const hashes = await Promise.all(files.map(async file =>
        createHash('sha256').update(await readFile(resolve(directory,file))).digest('hex')));
      await writeFile(resolve(directory, 'offline-worker.js'), createOfflineWorkerSource(files, version, hashes));
    },
  };
}
