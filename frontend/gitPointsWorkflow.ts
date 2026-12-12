import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/** Standalone workflows suitable for installation in a discussion repository. */
export async function gitPointsWorkflow() {
  const dir = fileURLToPath(new URL('../scripts/git-points/', import.meta.url));
  const bundle = await build({ stdin: { resolveDir: dir, contents:
    "import { runPointsWorkflow } from './worker.ts'; runPointsWorkflow().catch(() => { console.error('Cannot initialize the points journal. Check Issues access and rerun setup.'); process.exitCode = 1; });" },
    platform: 'node', target: 'node22', bundle: true, format: 'cjs', write: false, legalComments: 'none' });
  const script = bundle.outputFiles[0].text.trimEnd().split('\n').map(line => '          ' + line).join('\n');
  const archive = await build({stdin:{resolveDir:dir, contents:
    "import { runLiveArchive } from './live-archive.ts'; runLiveArchive().catch(e => { console.error(e.message); process.exitCode = 1; });"},
    platform:'node', target:'node22', bundle:true, format:'cjs', write:false, legalComments:'none'});
  const archiveScript = archive.outputFiles[0].text.trimEnd().split('\n').map(line => '          ' + line).join('\n');
  return [
    'name: Gonglun repository points', 'on:', '  workflow_dispatch:', '  schedule:', "    - cron: '3-59/5 * * * *'", '  push:',
    "    paths: ['.github/workflows/gonglun-points.yml']", 'permissions:', '  issues: write',
    'concurrency:', '  group: gonglun-points-initialize', '  cancel-in-progress: false', 'jobs:', '  setup:',
    "    if: github.event_name != 'schedule' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    '    runs-on: ubuntu-latest', '    timeout-minutes: 5', '    steps:', '      - name: Initialize repository clock',
    '        shell: node {0}', '        env:', '          GH_TOKEN: ${{ github.token }}',
    '          GONGLUN_PUBLIC_ORIGIN: ${{ vars.GONGLUN_PUBLIC_ORIGIN }}', '        run: |', script,
    '  archive:', '    needs: setup',
    "    if: always() && (needs.setup.result == 'success' || github.event_name == 'schedule') && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    '    permissions:', '      contents: write', '    runs-on: ubuntu-latest', '    timeout-minutes: 8', '    steps:',
    '      - name: Archive confirmed discussions', '        shell: node {0}', '        env:', '          GH_TOKEN: ${{ github.token }}',
    '          GONGLUN_PUBLIC_ORIGIN: ${{ vars.GONGLUN_PUBLIC_ORIGIN }}', '          GONGLUN_ARCHIVE_READ_TOKEN: ${{ secrets.GONGLUN_ARCHIVE_READ_TOKEN }}',
    '        run: |', archiveScript, '',
  ].join('\n');
}

export async function gitArchiveWorkflow() {
  const entry = fileURLToPath(new URL('../scripts/git-points/archive.ts', import.meta.url));
  const template = await readFile(new URL('../scripts/git-points/archive-template.yml', import.meta.url), 'utf8');
  const bundle = await build({entryPoints: [entry],
    platform: 'node', target: 'node22', bundle: true, format: 'cjs', minify: true, charset: 'utf8',
    lineLimit: 120, write: false, legalComments: 'none'});
  const script = bundle.outputFiles[0].text.trimEnd().split('\n').map(line => '          ' + line).join('\n');
  return template.replace('          // BUNDLE_REPOSITORY_POINT_AUDIT', () => script);
}

export function gitPointsWorkflowPlugin(): Plugin {
  const files = new Map([['gonglun-points.yml', gitPointsWorkflow], ['gonglun-archive.yml', gitArchiveWorkflow]]);
  return {name: 'gonglun-github-workflows',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const workflow = files.get(req.url?.split('?')[0].slice(1) ?? '');
        if (!workflow) return next();
        try { res.setHeader('Content-Type', 'text/yaml; charset=utf-8'); res.end(await workflow()); }
        catch (error) { next(error); }
      });
    },
    async generateBundle() {
      for (const [fileName, workflow] of files) this.emitFile({type: 'asset', fileName, source: await workflow()});
    },
  };
}
