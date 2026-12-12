import express from 'express';
import { extname, resolve, sep } from 'node:path';
import { loadWebEncodings } from './web-encoding.js';

const immutable = 'public, max-age=31536000, immutable';

/** Entry and version metadata must always see the latest deployment. */
export function webAssets(directory: string) {
  const router = express.Router();
  const assets = resolve(directory, 'assets') + sep;
  const encoded = loadWebEncodings(directory);
  router.get('/assets/:name', (req, res, next) => {
    const variants = encoded.get(req.params.name);
    if (!variants) return next();
    res.vary('Accept-Encoding');
    // Byte ranges refer to the original file. Let express.static handle them.
    if (req.headers.range) return next();
    const choices = Object.keys(variants);
    const preferred = req.acceptsEncodings(...choices, 'identity');
    if (!preferred) return res.sendStatus(406);
    if (preferred === 'identity') return next();
    // Browsers often list gzip first even when both formats have equal quality.
    const coding = variants.br && !req.get('accept-encoding')?.includes(';') && req.acceptsEncodings('br')
      ? 'br' : preferred;
    const body = variants[coding === 'br' ? 'br' : 'gzip'];
    if (!body) return next();
    res.type(extname(req.params.name)).set({
      'Cache-Control': immutable, 'Content-Encoding': coding, ETag: body.etag,
    }).send(body.bytes);
  });
  router.use(express.static(directory, { dotfiles:'ignore', setHeaders: (res, file) => {
    res.setHeader('Cache-Control', file.startsWith(assets) ? immutable : 'no-store');
    if (file.endsWith('.md')) res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  } }));
  // Missing hashed modules must remain a 404, not an HTML page served as JavaScript.
  router.use('/assets', (_req, res) => { res.sendStatus(404); });
  router.get('*', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.sendFile(resolve(directory, 'index.html')); });
  return router;
}
