import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { build } from './build.mjs';
import { choices, readState, tally } from './assets/model.mjs';
import { home } from './site.mjs';

test('the number of people and the leading side are independent', () => {
  const start = tally(null, 0);
  assert.deepEqual(start.people, { pro: 3, con: 1 });
  assert.deepEqual(start.points, { pro: 10, con: 15 });
  assert.equal(start.leader, 'con');
  assert.equal(start.cost, 0);
  assert.equal(start.settled, false);
});

const outcomes = {
  for:     { cost: 7, first: 'pro', net: 4,  payouts: [[8,6,6,0,11], [0,0,0,24,0,19]] },
  against: { cost: 7, first: 'con', net: 2,  payouts: [[0,0,0,22,9], [8,6,6,0,0,23]] },
  draw:    { cost: 6, first: 'tie', net: -1, payouts: [[4,3,3,15,5], [0,0,0,23,0,19]] },
};

for (const [pick, {cost, first, net, payouts}] of Object.entries(outcomes)) {
  test(pick + ' pays one fee and reverses the first allocation before settling again', () => {
    const pending = tally(pick, 0);
    assert.equal(pending.total, 25 + choices[pick].points);
    assert.equal(pending.net, -cost);
    assert.equal(pending.payout, 0);
    assert.equal(pending.settled, false);
    for (const round of [1, 2]) {
      const result = tally(pick, round);
      assert.equal(result.settled, true);
      assert.equal(result.leader, round === 1 ? first : pick === 'against' ? 'pro' : 'con');
      assert.equal(result.cost, cost);
      assert.equal(result.total, pending.total + (round === 1 ? 0 : 12));
      assert.equal(result.net, round === 1 ? net : -cost);
      assert.deepEqual(result.rows.map(r => r.payout), payouts[round - 1]);
      assert.equal(result.rows.reduce((sum, row) => sum + row.payout, 0), result.total);
    }
  });
}

test('only known votes, rounds and views are restored from the URL', () => {
  const empty = { view: 'map', pick: null, round: 0 };
  for (const query of ['', '?round=2', '?view=invalid&pick=__proto__&round=2', '?pick=constructor']) {
    assert.deepEqual(readState(query), empty);
  }
  assert.deepEqual(readState('?view=list&pick=draw&round=2'), { view: 'list', pick: 'draw', round: 2 });
  assert.equal(readState('?pick=against&round=-1').round, 0);
  assert.equal(readState('?pick=for&round=10').round, 0);
});

test('build a standalone bilingual project site with only the expected public files', async t => {
  const parent = resolve(tmpdir());
  const out = await mkdtemp(join(parent, 'gonglun-pages-'));
  t.after(async () => {
    assert.equal(dirname(out), parent);
    assert.match(basename(out), /^gonglun-pages-[\w-]+$/);
    await rm(out, { recursive: true, force: true });
  });
  const revision = 'a'.repeat(40);
  await assert.rejects(build(out, 'invalid'), /revision/);
  const assets = await build(out, revision);
  assert.match(assets, /^assets\/[0-9a-f]{12}$/);
  const files = (await readdir(out, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
  const expected = ['index.html', 'en/index.html', '404.html', 'sitemap.xml',
    ...['conversation.webp', 'gonglun.svg', 'noto-serif-sc.woff2', 'OFL.txt', 'site.css', 'model.mjs', 'demo.mjs']
      .map(name => assets + '/' + name)];
  assert.deepEqual(files.sort(), expected.map(file => join(out, file)).sort());
  const sitemap = await readFile(join(out, 'sitemap.xml'), 'utf8');
  const missing = await readFile(join(out, '404.html'), 'utf8');
  for (const [lang, path, other] of [['zh-CN', '', 'en/'], ['en', 'en/', '']]) {
    const html = await readFile(join(out, path, 'index.html'), 'utf8');
    assert.ok(html.includes(`<html lang="${lang}">`));
    assert.ok(html.includes(`name="gonglun-revision" content="${revision}"`));
    assert.ok(html.includes(`rel="canonical" href="${home}${path}"`));
    assert.ok(sitemap.includes(`<loc>${home}${path}</loc>`));
    assert.ok(missing.includes(`href="${home}${path}"`));
    assert.equal(new URL(html.match(/data-language href="([^"]+)"/)[1], home + path).href, home + other);
    assert.equal((html.match(/data-pick="/g) || []).length, 3);
    assert.match(html, /<noscript>.+<\/noscript>/);
    assert.match(html, /href="https:\/\/gonglun\.xyz\/"/);
    assert.ok(html.includes('https://gonglun.xyz/' + (path ? 'about-en.html' : 'about.html')));
    assert.doesNotMatch(html, /VITE_|localhost|undefined|<form/);
    for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${anchor}"`));
    for (const [, file] of html.matchAll(/(?:src|href)="([.][^"]*\/assets\/[^"]+)"/g)) {
      const url = new URL(file, home + path).href;
      assert.ok(url.startsWith(home + assets + '/'), url);
      assert.ok(expected.includes(url.slice(home.length)), url);
    }
  }
});
