import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename, posix } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import yaml from 'js-yaml';
import { databaseConfiguration, verifyExistingDatabase } from './image-database.mjs';
import { verifiedManifest } from '../deploy/verify-release.mjs';

const productionBranch = 'codex/issue-first-discussions';
const targetSha = '0'.repeat(40);
const priorSha = '1'.repeat(40);

function workflowFixture() {
  const { jobs } = yaml.load(readFileSync(resolve('.github/workflows/tests.yml'), 'utf8'));
  const run = {
    id: 123, head_sha: targetSha, head_branch: productionBranch, event: 'push',
    head_repository: { full_name: 'TheMaJunjian/public-opinion', id: 1165646791, owner: { id: 140671690 } },
    actor: { id: 140671690 }, path: '.github/workflows/tests.yml',
    status: 'completed', conclusion: 'success',
  };
  const names = [jobs.verify.name, ...jobs.images.strategy.matrix.include.map(({ arch }) =>
    jobs.images.name.replace('${{ matrix.arch }}', arch)), jobs.publish.name];
  const results = names.map(name => ({ name, run_id: run.id, head_sha: targetSha, status: 'completed', conclusion: 'success' }));
  const release = {
    draft: false, prerelease: true, tag_name: 'server-' + targetSha, target_commitish: targetSha,
    assets: ['SHA256SUMS', 'gonglun-linux-amd64.tar.gz', 'gonglun-linux-arm64.tar.gz'].map(name =>
      ({ name, state: 'uploaded', size: 42, digest: 'sha256:' + 'b'.repeat(64) })),
  };
  async function get(path) {
    if (path === `actions/workflows/tests.yml/runs?branch=codex%2Fissue-first-discussions&event=push&head_sha=${targetSha}&per_page=1`) {
      return { workflow_runs: [run] };
    }
    if (path === 'actions/runs/123/jobs?filter=latest&per_page=100') return { jobs: results };
    assert.equal(path, 'releases/tags/server-' + targetSha);
    return release;
  }
  return { run, results, release, get };
}

test('only the exact successful official push and complete published server release qualify', async () => {
  assert.equal(await verifiedManifest(targetSha, workflowFixture().get), 'b'.repeat(64));
  await assert.rejects(verifiedManifest('main', workflowFixture().get), /full commit/);
  await assert.rejects(verifiedManifest(targetSha, async () => { throw new Error('HTTP 403'); }), /403/);
  assert.equal(await verifiedManifest(targetSha, async () => ({ workflow_runs: [] })), null);
  for (const conclusion of [null, 'failure', 'cancelled', 'skipped']) {
    const fixture = workflowFixture();
    fixture.run.conclusion = conclusion;
    assert.equal(await verifiedManifest(targetSha, fixture.get), null);
  }
  for (const change of [
    f => { f.run.head_branch = 'main'; }, f => { f.run.head_sha = priorSha; },
    f => { f.run.event = 'pull_request'; }, f => { f.run.head_repository.full_name = 'other/repo'; },
    f => { f.run.actor.id++; }, f => { f.run.head_repository.id++; }, f => { f.run.head_repository.owner.id++; },
    f => { f.run.path = '.github/workflows/other.yml'; }, f => { f.results[0].conclusion = 'skipped'; },
    f => { f.results[1].head_sha = priorSha; }, f => { f.results[2].run_id++; },
    f => { f.results.pop(); }, f => { f.results.push(f.results[0]); },
    f => { f.release.target_commitish = priorSha; }, f => { f.release.draft = true; },
    f => { f.release.assets.pop(); }, f => { f.release.assets[0].digest = null; },
    f => { f.release.assets[1].state = 'new'; }, f => { f.release.assets.push(f.release.assets[0]); },
  ]) {
    const fixture = workflowFixture();
    change(fixture);
    await assert.rejects(verifiedManifest(targetSha, fixture.get), /workflow identity|successful job|server release|release asset/);
  }
});

const target = { GONGLUN_REHEARSAL: '1', MIGRATION_TARGET_DATABASE_URL: 'postgresql://gonglun:test-password@127.0.0.1:54330/gonglun_v2_rehearsal', MIGRATION_TARGET_SCHEMA: 'public' };
test('rehearsal keeps the exact migrated DB, schema and credentials when using container networking', () => {
  const configuration = databaseConfiguration({ ...target, DATABASE_URL: 'postgresql://ignored:ignored@postgres/gonglun', MIGRATION_TARGET_SCHEMA: 'verified_target' });
  const url = new URL(configuration.url);
  assert.equal(url.hostname, 'postgres'); assert.equal(url.port, '5432');
  assert.equal(url.pathname, '/gonglun_v2_rehearsal'); assert.equal(url.password, 'test-password');
  assert.equal(configuration.schema, 'verified_target');
  for (const env of [{ GONGLUN_REHEARSAL: '1' }, { ...target, MIGRATION_TARGET_SCHEMA: 'public; DROP SCHEMA public' }, { ...target, MIGRATION_TARGET_DATABASE_URL: 'postgresql://user:pass@old-server/legacy' }]) {
    assert.throws(() => databaseConfiguration(env));
  }
});

test('database preflight only reads and rejects empty, legacy and non-read-only rehearsal targets', async () => {
  for (const scenario of ['valid', 'empty', 'legacy', 'native', 'production']) {
    const queries = []; let closed = false;
    class FakeClient {
      async connect() {}
      async query(sql) {
        queries.push(sql);
        if (scenario === 'legacy') throw new Error('relation settings does not exist');
        if(sql.includes('.schema_migrations'))return {rows:[{version:1,name:'current-schema'}]};
        if (sql.includes('.settings')) return { rows: [{ value: JSON.stringify(scenario === 'native' ? 'read-write' : 'read-only') }] };
        return { rows: [{ count: scenario === 'empty' ? 0 : 252 }] };
      }
      async end() { closed = true; }
    }
    const configuration = databaseConfiguration(scenario === 'production' ? { DATABASE_URL: target.MIGRATION_TARGET_DATABASE_URL } : target);
    if (scenario === 'valid') assert.equal((await verifyExistingDatabase(configuration, FakeClient,['current-schema'])).users, 252);
    else await assert.rejects(verifyExistingDatabase(configuration, FakeClient,['current-schema']));
    assert.ok(closed); assert.ok(queries.every(sql => /^(BEGIN .*READ ONLY|SELECT |COMMIT)/.test(sql)));
    assert.ok(!queries.some(sql => /CREATE|INSERT|UPDATE|DELETE|DROP/.test(sql)));
  }
});

test('read-only deployment preflight accepts pending native upgrades while rejecting future versions',async()=>{
  for(const scenario of ['unversioned','previous','rehearsal','future']){
    const queries=[];
    class FakeClient{
      async connect(){}
      async end(){}
      async query(sql){
        queries.push(sql);
        if(sql.includes('to_regclass'))return {rows:[{name:scenario==='unversioned'?null:'schema_migrations'}]};
        if(sql.includes('.schema_migrations'))return {rows:scenario==='future'?[{version:1,name:'old-schema'},{version:2,name:'newer-than-image'}]:[{version:1,name:'old-schema'}]};
        if(sql.includes("key='access-mode'"))return {rows:[]};
        if(sql.includes("key='migration'"))return {rows:scenario==='rehearsal'?[{value:JSON.stringify({mode:'read-only-rehearsal'})}]:[]};
        return {rows:[{count:2}]};
      }
    }
    const configuration=databaseConfiguration(scenario==='rehearsal'?target:{DATABASE_URL:target.MIGRATION_TARGET_DATABASE_URL});
    const run=verifyExistingDatabase(configuration,FakeClient,['old-schema','next-schema'],{allowPending:true});
    if(scenario==='future')await assert.rejects(run,/独立迁移程序/);
    else assert.equal((await run).users,2);
    assert.ok(queries.every(sql=>/^(BEGIN .*READ ONLY|SELECT |COMMIT)/.test(sql)));
  }
});

const bash = process.platform === 'win32' ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe') : 'bash';

test('pushes to deployment branches publish verified images and pull requests do not', () => {
  const { on, jobs } = yaml.load(readFileSync(resolve('.github/workflows/tests.yml'), 'utf8'));
  const branches = ['main', 'codex/frontend-implementation-rewrite', 'codex/issue-first-discussions'];
  for (const branch of branches) {
    assert.ok(on.push.branches.some(pattern => posix.matchesGlob(branch, pattern)), branch);
  }
  const refs = branches.map(branch => `github.ref == 'refs/heads/${branch}'`).join(' || ');
  assert.equal(jobs.images.if, `github.event_name != 'pull_request' && (${refs})`);
  assert.equal(jobs.images.needs, 'verify');
  assert.equal(jobs.publish.needs, 'images');
});

test('only official image releases require every public Firebase build variable', () => {
  const { jobs } = yaml.load(readFileSync(resolve('.github/workflows/tests.yml'), 'utf8'));
  const check = jobs.verify.steps[0];
  assert.equal(check.if, "github.repository == 'TheMaJunjian/public-opinion' && " + jobs.images.if);
  const build = jobs.images.steps.find(step => step.run?.includes('docker build'));
  const variables = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID'];
  const configured = {};
  for (const name of variables) {
    assert.equal(check.env[name], '${{ vars.' + name + ' }}');
    assert.equal(check.env[name], build.env[name]);
    assert.ok(build.run.includes('--build-arg ' + name));
    configured[name] = 'fixture-config-value';
  }
  const run = values => spawnSync(bash, ['-c', check.run], { encoding: 'utf8', env: { ...process.env, ...values } });
  assert.equal(run(configured).status, 0);
  for (const name of variables) {
    const result = run({ ...configured, [name]: '  ' });
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stdout.includes(name));
    assert.ok(!result.stdout.includes('fixture-config-value'));
  }
  const missing = run(Object.fromEntries(variables.map(name => [name, ''])));
  assert.equal(missing.status, 1);
  for (const name of variables) assert.ok(missing.stdout.includes(name));
});

function deploy(t, flags = [], overrides = {}, entry = 'deploy.sh') {
  const directory = mkdtempSync(join(tmpdir(), 'gonglun-deploy-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('gonglun-deploy-test-'));
    rmSync(directory, { recursive: true, force: true });
  });
  const deployment = join(directory, 'deploy'), bin = join(directory, 'bin'), log = join(directory, 'docker.log');
  mkdirSync(deployment); mkdirSync(bin);
  copyFileSync(resolve('deploy/deploy.sh'), join(deployment, 'deploy.sh'));
  copyFileSync(resolve('deploy/update.sh'), join(deployment, 'update.sh'));
  const automatic = ['--auto', '--check-auto'].includes(flags[0]);
  const record = sha => `GONGLUN_IMAGE=gonglun:sha-${sha}\nGONGLUN_DEPLOY_MODE=production\n`;
  if (automatic) {
    for (const file of ['auto-update.sh', 'verify-release.mjs']) copyFileSync(resolve('deploy', file), join(deployment, file));
    writeFileSync(join(deployment, '.env.image'), record(overrides.MOCK_CURRENT || priorSha));
    if (overrides.MOCK_ATTEMPT) writeFileSync(join(deployment, '.env.auto-attempt'), record(targetSha));
    writeFileSync(join(bin, 'flock'), '#!/usr/bin/env bash\n[ "$MOCK_LOCKED" != 1 ]\n', { mode: 0o755 });
    writeFileSync(join(deployment, 'manage.sh'), `#!/usr/bin/env bash
printf 'manage\\t%s\\n' "$1" >> "$DOCKER_TEST_LOG"
read -r env; read -r db; read -r directory
[ -z "$env$directory" ] && [ "$db" = gonglun ] && [ "$MOCK_BACKUP_FAILURE" != 1 ]
`);
  }
  copyFileSync(resolve('deploy/Caddyfile'), join(deployment, 'Caddyfile'));
  writeFileSync(join(deployment, '.env.prod'), 'POSTGRES_PASSWORD=keep-existing-password\nGONGLUN_DATABASE_NAME=existing-final\n');
  if (overrides.MOCK_NGINX === '1') writeFileSync(join(deployment, '.env.prod.nginx'), 'GONGLUN_NGINX_TLS_DIR=/certs\n');
  writeFileSync(join(directory, '.env.migration'), 'MIGRATION_TARGET_DATABASE_URL=keep-existing-migrated-target\n');
  if (overrides.MOCK_PREVIOUS_DEPLOYMENT === '1') writeFileSync(join(deployment, '.env.image'), 'GONGLUN_IMAGE=gonglun:previous\nGONGLUN_DEPLOY_MODE=production\n');
  writeFileSync(join(bin, 'docker'), `#!/usr/bin/env bash
printf '%s\\t' "$@" >> "$DOCKER_TEST_LOG"; printf '\\n' >> "$DOCKER_TEST_LOG"
case "$1" in
  inspect)
    case "$3" in
      '{{.State.Running}}') echo true ;;
      '{{.Config.Image}}')
        if [ "$MOCK_WRONG_IMAGE" = 1 ]; then echo gonglun:previous
        elif [ "$MOCK_AUTO" = 1 ] && [ ! -f "$DOCKER_TEST_LOG.loaded" ]; then echo gonglun:sha-${priorSha}
        else printf 'gonglun:sha-%040d\\n' 0; fi ;;
      *) if [ "$4" = "current-$MOCK_UNHEALTHY-container" ]; then echo 'running unhealthy'; elif [ "$4" = current-caddy-container ]; then echo 'running none'; else echo 'running healthy'; fi ;;
    esac ;;
  info) echo x86_64 ;;
  exec)
    [ "$MOCK_GITHUB_ERROR" != 1 ] || exit 22
    if [ -n "$MOCK_MANIFEST" ]; then echo "$MOCK_MANIFEST"
    else printf image-data | sha256sum | awk '{ print $1 "  gonglun-linux-amd64.tar.gz" }' | sha256sum | awk '{print $1}'; fi ;;
  load) touch "$DOCKER_TEST_LOG.loaded" ;;
  image)
    if [ "$3" = --format ]; then printf '%040d\\n' 0
    elif [ "$MOCK_LOCAL_IMAGE" != 1 ] && [ ! -f "$DOCKER_TEST_LOG.loaded" ]; then exit 1; fi ;;
  compose)
    case " $* " in
      *" ps -q postgres "*) [ "$MOCK_NO_DATABASE" = 1 ] || echo original-postgres-container ;;
      *" ps -q api "*) [ "$MOCK_MISSING_API" = 1 ] || echo current-api-container ;;
      *" ps -q caddy "*) echo current-caddy-container ;;
      *" ps -q nginx "*) echo current-nginx-container ;;
      *" nginx nginx -t "*) [ "$MOCK_BAD_TLS" != 1 ] ;;
      *" run "*" --auto "*) [ "$MOCK_BAD_TARGET" != 1 ] || exit 1; echo "gonglun public \${MOCK_PENDING:-0}" ;;
      *" run "*) [ "$MOCK_BAD_TARGET" != 1 ] ;;
      *" exec "*"Automatic updates cannot switch databases"*) [ "$MOCK_SWITCH_DB" != 1 ] ;;
      *" exec "*"/api/health"*) [ "$MOCK_HEALTH_FAILURE" != 1 ] ;;
      *" up "*" api "*) [ "$MOCK_STARTUP_FAILURE" != 1 ] ;;
      *" logs "*) printf '失败时间：2026-10-23T01:00:00Z\\n失败原因：模拟转换错误\\n回滚结果：已回滚\\n' ;;
    esac ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'git'), `#!/usr/bin/env bash
printf 'git\\t' >> "$DOCKER_TEST_LOG"; printf '%s\\t' "$@" >> "$DOCKER_TEST_LOG"; printf '\\n' >> "$DOCKER_TEST_LOG"
case " $* " in
  *" symbolic-ref --quiet --short HEAD "*) [ "$MOCK_DETACHED" != 1 ] && echo "$MOCK_BRANCH" ;;
  *" rev-parse --abbrev-ref --symbolic-full-name "*) [ "$MOCK_NO_UPSTREAM" != 1 ] && echo "$MOCK_UPSTREAM" ;;
  *" remote get-url origin "*|*" config --get remote.origin.url "*) echo "$MOCK_ORIGIN" ;;
  *" ls-remote --refs origin refs/tags/"*)
    [ "$MOCK_NO_TAG" != 1 ] || exit 0
    printf '%s\\t%s\\n' "\${MOCK_TAG:-${targetSha}}" "\${!#}" ;;
  *" ls-remote --exit-code --refs origin "*)
    tip=${targetSha}
    if [ "$MOCK_MOVED_LATE" = 1 ] && [ -f "$DOCKER_TEST_LOG.loaded" ]; then tip=${priorSha}; fi
    printf '%s\\t%s\\n' "$tip" "\${!#}" ;;
  *" fetch "*) [ "$MOCK_FETCH_ERROR" != 1 ] ;;
  *" merge-base "*) [ "$MOCK_DIVERGED" != 1 ] ;;
  *" merge --ff-only "*) [ "\${!#}" = ${targetSha} ] ;;
  *" status --porcelain --untracked-files=no "*) if [ "$MOCK_DIRTY_CHECKOUT" = 1 ]; then echo ' M deploy/deploy.sh'; fi ;;
  *" pull --ff-only "*)
    [ "$MOCK_PULL_FAILURE" != 1 ] || exit 1
    if [ "$MOCK_REWRITE_UPDATE" = 1 ]; then printf '%12000s\\nexit 99\\n' '' > deploy/update.sh; fi
    if [ "$MOCK_REWRITE_DEPLOY" = 1 ]; then printf 'exit 37\\n' > deploy/deploy.sh; fi ;;
  *" rev-parse @{upstream} "*) if [ "$MOCK_AHEAD" = 1 ]; then printf '%040d\\n' 1; else printf '%040d\\n' 0; fi ;;
  *" rev-parse HEAD "*) printf '%040d\\n' 0 ;;
  *" rev-parse --short HEAD "*) echo 0000000 ;;
  *) echo https://github.com/owner/repository.git ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'curl'), `#!/usr/bin/env bash
[ "$MOCK_MISSING_RELEASE" != 1 ] || exit 22
while [ "$#" -gt 0 ]; do if [ "$1" = --output ]; then output="$2"; shift 2; else url="$1"; shift; fi; done
case "$url" in
  */SHA256SUMS) printf image-data | sha256sum | awk '{ print $1 "  gonglun-linux-amd64.tar.gz" }' > "$output" ;;
  *) if [ "$MOCK_CORRUPT_IMAGE" = 1 ]; then printf damaged > "$output"; else printf image-data > "$output"; fi ;;
esac
`, { mode: 0o755 });
  const result = spawnSync(bash, ['-c', `
if command -v cygpath >/dev/null 2>&1; then bin=$(cygpath -u "$1"); script=$(cygpath -u "$2"); log=$(cygpath -u "$3"); else bin="$1"; script="$2"; log="$3"; fi
shift 3; export PATH="$bin:$PATH" DOCKER_TEST_LOG="$log"; exec bash "$script" "$@"
`, 'deployment-test', bin, join(deployment, entry), log, ...flags], { encoding: 'utf8', timeout: 20000, env: {
    ...process.env, MOCK_AUTO: automatic ? '1' : '0', MOCK_BRANCH: automatic ? productionBranch : 'main',
    MOCK_UPSTREAM: automatic ? 'origin/' + productionBranch : 'origin/main',
    MOCK_ORIGIN: automatic ? 'https://github.com/TheMaJunjian/public-opinion.git' : 'https://github.com/owner/repository.git',
    ...overrides,
  } });
  assert.equal(readFileSync(join(deployment, '.env.prod'), 'utf8'), 'POSTGRES_PASSWORD=keep-existing-password\nGONGLUN_DATABASE_NAME=existing-final\n');
  assert.equal(readFileSync(join(directory, '.env.migration'), 'utf8'), 'MIGRATION_TARGET_DATABASE_URL=keep-existing-migrated-target\n');
  const commands = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => line.split('\t').filter(Boolean)) : [];
  const marker = existsSync(join(deployment, '.env.image'));
  return { ...result, commands, marker, pending: existsSync(join(deployment, '.env.auto-attempt')),
    markerContents: marker ? readFileSync(join(deployment, '.env.image'), 'utf8') : undefined };
}

test('automatic deployment checks the exact revision, backs up before migrations and verifies health', t => {
  const r = deploy(t, ['--auto'], { MOCK_PENDING: '4' }, 'update.sh');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const position = (...args) => r.commands.findIndex(command => args.every(arg => command.includes(arg)));
  const steps = [position('exec', '--input-type=module', targetSha), position('fetch'), position('merge', '--ff-only', targetSha),
    position('load'), position('run', '--check', '--auto'), position('manage', 'backup'), position('up', 'api'),
    position('up', 'caddy'), r.commands.findIndex(command => command.some(arg => arg.includes('/api/health')))];
  assert.ok(steps.every((step, index) => step > (steps[index - 1] ?? -1)), steps.join(', '));
  assert.equal(position('pull'), -1);
  assert.equal(r.pending, false);
  assert.ok(r.markerContents.includes(targetSha));
});

test('automatic deployment skips backups without migrations and checks the configured Nginx proxy', t => {
  const r = deploy(t, ['--auto'], { MOCK_NGINX: '1' }, 'update.sh');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!r.commands.some(command => command.includes('backup')));
  assert.deepEqual(r.commands.filter(command => command.includes('up')).map(command => command.at(-1)), ['api', 'nginx']);
  assert.ok(r.markerContents.includes(targetSha));
});

for (const [scenario, environment, expected, dryRun] of [
  ['check without applying', {}, 0, true],
  ['already running', { MOCK_CURRENT: targetSha }, 0],
  ['unpublished revision', { MOCK_NO_TAG: '1' }, 0],
  ['unfinished or failed workflow', { MOCK_MANIFEST: 'waiting' }, 0],
  ['another push during verification', { MOCK_AHEAD: '1' }, 0],
  ['concurrent update', { MOCK_LOCKED: '1' }, 1],
  ['wrong branch', { MOCK_BRANCH: 'codex/frontend-implementation-rewrite' }, 1],
  ['wrong upstream', { MOCK_UPSTREAM: 'origin/main' }, 1],
  ['different repository', { MOCK_ORIGIN: 'https://github.com/other/public-opinion.git' }, 1],
  ['moved tag', { MOCK_TAG: priorSha }, 1],
  ['failed GitHub request', { MOCK_GITHUB_ERROR: '1' }, 22],
  ['local work', { MOCK_DIRTY_CHECKOUT: '1' }, 1],
  ['failed fetch', { MOCK_FETCH_ERROR: '1' }, 1],
  ['divergent local branch', { MOCK_DIVERGED: '1' }, 1],
  ['live image mismatch', { MOCK_WRONG_IMAGE: '1' }, 1],
  ['previous failed replacement', { MOCK_ATTEMPT: '1' }, 1],
]) {
  test(`automatic check leaves checkout and services alone: ${scenario}`, t => {
    const r = deploy(t, [dryRun ? '--check-auto' : '--auto'], environment, 'update.sh');
    assert.equal(r.status, expected, r.stdout + r.stderr);
    assert.ok(!r.commands.some(c => ['pull', 'merge', 'load', 'up', 'run', 'backup'].some(arg => c.includes(arg))));
    if (dryRun) assert.ok(!r.commands.some(c => c.includes('fetch')));
    assert.ok(r.markerContents.includes(environment.MOCK_CURRENT || priorSha));
  });
}

for (const [scenario, environment] of Object.entries({
  'incorrect manifest': { MOCK_MANIFEST: 'a'.repeat(64) },
  'invalid database': { MOCK_BAD_TARGET: '1' },
  'change of database': { MOCK_SWITCH_DB: '1' },
  'failed backup': { MOCK_PENDING: '4', MOCK_BACKUP_FAILURE: '1' },
  'another push during download': { MOCK_MOVED_LATE: '1' },
  'failed startup': { MOCK_STARTUP_FAILURE: '1' },
  'failed health probe': { MOCK_HEALTH_FAILURE: '1' },
})) {
  test(`automatic deployment keeps the last good record: ${scenario}`, t => {
    const r = deploy(t, ['--auto'], environment, 'update.sh');
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    const replaced = Boolean(environment.MOCK_STARTUP_FAILURE || environment.MOCK_HEALTH_FAILURE);
    assert.equal(r.commands.some(c => c.includes('up')), replaced, r.stdout + r.stderr);
    assert.equal(r.pending, replaced);
    assert.ok(r.markerContents.includes(priorSha));
    if (environment.MOCK_MANIFEST) assert.ok(!r.commands.some(c => c.includes('load')));
  });
}

test('only an explicit TLS configuration selects Nginx, checks it and verifies its health',t=>{
  const result=deploy(t,[],{MOCK_NGINX:'1'},'update.sh');
  assert.equal(result.status,0,result.stdout+result.stderr);
  const updates=result.commands.filter(args=>args.includes('up'));
  assert.deepEqual(updates.map(args=>args.at(-1)),['api','nginx']);
  assert.ok(updates[1].includes('--force-recreate'));
  const validate=result.commands.findIndex(args=>args.slice(-3).join(' ')==='nginx nginx -t');
  assert.ok(validate>=0 && validate<result.commands.indexOf(updates[0]));
  assert.ok(result.commands.some(args=>args.includes('current-nginx-container')));
  assert.ok(result.commands.filter(args=>args[0]==='compose').every(args=>args.some(arg=>arg.endsWith('docker-compose.nginx.yml'))));
  assert.ok(!result.commands.some(args=>args.includes('caddy')));
  const invalid=deploy(t,[],{MOCK_NGINX:'1',MOCK_BAD_TLS:'1'});
  assert.notEqual(invalid.status,0);
  assert.ok(!invalid.marker);
  assert.ok(!invalid.commands.some(args=>args.includes('up')));
  const rehearsal=deploy(t,['--rehearsal'],{MOCK_NGINX:'1'});
  assert.equal(rehearsal.status,0,rehearsal.stdout+rehearsal.stderr);
  assert.ok(!rehearsal.commands.flat().some(arg=>arg.includes('nginx')));
});

test('managed proxy preflight, activation and recovery never replace the application or database', t => {
  // Sandbox system paths in a private copy. No Docker daemon, ACME traffic or
  // root access is needed to exercise the actual EXIT trap and marker lifecycle.
  const dir = mkdtempSync(join(tmpdir(), 'gonglun-proxy-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const source = readFileSync(resolve('deploy/nginx.sh'),'utf8')
    .replace(/^\[\[ \$EUID .*$/m,'')
    .replace('state=/etc/gonglun/nginx','state="$here/state"')
    .replace('units=/etc/systemd/system','units="$here/units"')
    .replace('/run/lock/', '$here/');
  assert.doesNotMatch(source, /\/etc\/gonglun|\/etc\/systemd|\/run\/lock|\$EUID/);
  writeFileSync(join(dir,'nginx.sh'),source);
  const marker=join(dir,'.env.prod.nginx'), log=join(dir,'commands');
  const env='DOMAIN=forum.example.org\nPOSTGRES_PASSWORD=fixture-only\nGONGLUN_GIT_STREAM_LIMIT=250\n';
  writeFileSync(join(dir,'.env.prod'),env);
  writeFileSync(join(dir,'.env.image'),'GONGLUN_DEPLOY_MODE=production\n');
  writeFileSync(join(dir,'Caddyfile'),'{$DOMAIN} {\n}\n');
  mkdirSync(join(dir,'units'));
  writeFileSync(join(dir,'mocks.sh'),String.raw`
flock() { return 0; }
timeout() { shift; "$@"; }
# Git Bash can't set Unix permissions on the Windows temp directory.
if [[ $OSTYPE = msys* ]]; then
  install() {
    if [[ $1 = -d ]]; then shift 3; mkdir -p "$@"; else shift 2; cp "$@"; fi
  }
  chmod() { :; }
fi
systemctl() {
  echo "timer $*" >>commands
  [[ "$1" != enable || "$FAIL" != timer ]]
}
openssl() {
  case "$*" in
    rand*) echo probe ;;
    *-fingerprint*) echo expected ;;
    *-pubout*|*-pubkey*) echo matching ;;
  esac
}
curl() {
  case "$*" in
    *:1443*api/health) [[ "$FAIL" != preview ]] && echo '{"ok":true}' ;;
    *acme-challenge*) echo probe ;;
    *redirect_url*) echo '308 https://forum.example.org/api/health' ;;
    */api/health) echo '{"ok":true}' ;;
    *) echo 200 ;;
  esac
}
sleep() { :; }
docker() {
  echo "docker $*" >>commands
  case " $* " in
    *" config --environment "*) echo DOMAIN=forum.example.org ;;
    *" ps -q "*) echo container ;;
    *" printenv DOMAIN "*) echo forum.example.org ;;
    *" printenv GONGLUN_GIT_STREAM_LIMIT "*) echo 250 ;;
    *".State.Health.Status"*) echo healthy ;;
    *".NetworkSettings.Networks"*) echo default ;;
    *" wget "*) echo '{}' ;;
    *" caddy reload "*) cat >/dev/null ;;
    *" certonly "*)
      [[ "$FAIL" != issue ]] || return 21
      mkdir -p "$live" "$state/letsencrypt/renewal"
      echo cert >"$live/fullchain.pem"; echo key >"$live/privkey.pem"
      touch "$state/letsencrypt/renewal/$domain.conf" ;;
    *" renew --dry-run "*) [[ "$FAIL" != renewal ]] ;;
    *" run --rm -d "*) echo preview ;;
    *" port preview 80/tcp "*) echo 127.0.0.1:1080 ;;
    *" port preview 443/tcp "*) echo 127.0.0.1:1443 ;;
    *" up "*" nginx "*) [[ "$FAIL" != nginx ]] ;;
    *" up "*" caddy "*) [[ "$FAIL" != caddy ]] ;;
  esac
}
`);
  function run(action,fail='',success=true) {
    writeFileSync(log,'');
    const r=spawnSync(bash,['-c','source ./mocks.sh; source ./nginx.sh "$@"','fixture',action],{
      cwd:dir,env:{...process.env,FAIL:fail,COMPOSE_PROJECT_NAME:''},input:'forum.example.org\n\n',encoding:'utf8',timeout:20000,
    });
    assert.ifError(r.error);
    const calls=readFileSync(log,'utf8');
    if(fail === 'issue') assert.equal(r.status,21,r.stdout+r.stderr);
    assert.equal(r.status===0,success,[action,fail,r.stdout,r.stderr,calls].join('\n'));
    assert.doesNotMatch(calls,/\b(?:up|stop|restart|start)\b.*\b(?:api|postgres)\b|\bdown\b|--remove-orphans|fixture-only/);
    assert.equal(readFileSync(join(dir,'.env.prod'),'utf8'),env);
    return calls;
  }
  writeFileSync(marker,'GONGLUN_NGINX_TLS_DIR=/already/managed\n');
  assert.equal(run('prepare','',false).includes('certonly'),false);
  assert.equal(readFileSync(marker,'utf8'),'GONGLUN_NGINX_TLS_DIR=/already/managed\n');
  rmSync(marker);
  assert.match(run('prepare','issue',false),/caddy reload --config -\n/);
  run('prepare');
  assert.equal(existsSync(marker),false);
  assert.doesNotMatch(run('enable','preview',false),/stop .*caddy/);
  for(const failure of ['nginx','renewal','timer']) {
    const calls=run('enable',failure,false);
    assert.match(calls,/stop .*caddy[\s\S]+stop .*nginx[\s\S]+up .*--force-recreate caddy/);
    assert.equal(existsSync(marker),false);
  }
  assert.match(run('enable'),/timer enable --now/);
  assert.match(readFileSync(marker,'utf8'),/^GONGLUN_NGINX_TLS_DIR=.*\nGONGLUN_NGINX_WEBROOT=/);
  run('check');
  assert.doesNotMatch(run('renew'),/nginx -s reload/);
  assert.match(run('rollback','caddy',false),/up .*--force-recreate nginx/);
  assert.ok(existsSync(marker));
  assert.match(run('rollback'),/timer disable --now/);
  assert.equal(existsSync(marker),false);
});

test('download, checksum and load precede read-only preflight and detached API replacement', t => {
  const result = deploy(t, ['--rehearsal']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const load = result.commands.findIndex(args => args[0] === 'load');
  const check = result.commands.findIndex(args => args.includes('--check'));
  const updates = result.commands.filter(args => args.includes('up'));
  assert.ok(load >= 0 && check > load); assert.equal(updates.length, 1);
  assert.ok(updates[0].includes('--no-deps') && updates[0].includes('--no-build') && updates[0].includes('-d'));
  assert.equal(updates[0].at(-1), 'api'); assert.ok(result.marker);
  assert.ok(!result.commands.some(args => args.includes('down') || args.includes('build') || args.includes('--volumes')));
});

for (const [scenario, environment] of Object.entries({ 'missing original PostgreSQL': { MOCK_NO_DATABASE: '1' }, 'bad target': { MOCK_BAD_TARGET: '1' }, 'corrupted download': { MOCK_CORRUPT_IMAGE: '1' }, 'unfinished GitHub build': { MOCK_MISSING_RELEASE: '1' } })) {
  test(`deployment stops before replacing services: ${scenario}`, t => {
    const result = deploy(t, ['--rehearsal'], environment);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.ok(!result.commands.some(args => args.includes('up'))); assert.equal(result.marker, false);
    if (scenario === 'corrupted download') assert.ok(!result.commands.some(args => args[0] === 'load'));
  });
}

test('an explicit rollback reuses the retained local image without downloading or building', t => {
  const result = deploy(t, ['--rehearsal', '--image', 'gonglun:previous'], { MOCK_LOCAL_IMAGE: '1' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(!result.commands.some(args => ['load', 'info'].includes(args[0])));
  assert.ok(result.commands.some(args => args.includes('--check')));
});

test('failed API startup prints the conversion report and preserves the previous deployment record',t=>{
  const result=deploy(t,['--production'],{MOCK_LOCAL_IMAGE:'1',MOCK_STARTUP_FAILURE:'1',MOCK_PREVIOUS_DEPLOYMENT:'1'});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/失败时间：2026-10-23T01:00:00Z/);
  assert.match(result.stderr,/失败原因：模拟转换错误/);
  assert.match(result.stderr,/回滚结果：已回滚/);
  assert.ok(result.commands.some(args=>args.includes('logs')&&args.at(-1)==='api'));
  assert.ok(!result.commands.some(args=>args.includes('up')&&args.at(-1)==='caddy'));
  assert.equal(result.markerContents,'GONGLUN_IMAGE=gonglun:previous\nGONGLUN_DEPLOY_MODE=production\n');
  assert.doesNotMatch(result.stdout,/Ready/);
});

test('one-command production update pulls before deployment and verifies the running revision and health', t => {
  const result = deploy(t, [], { MOCK_PREVIOUS_DEPLOYMENT: '1', MOCK_REWRITE_UPDATE: '1' }, 'update.sh');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const pull = result.commands.findIndex(args => args[0] === 'git' && args.includes('pull'));
  const firstDocker = result.commands.findIndex(args => args[0] !== 'git');
  const check = result.commands.findIndex(args => args.includes('--check'));
  const updates = result.commands.filter(args => args.includes('up'));
  const health = result.commands.findIndex(args => args.includes('exec') && args.some(arg => arg.includes('/api/health')));
  assert.ok(pull >= 0 && firstDocker > pull && check > pull);
  assert.deepEqual(updates.map(args => args.at(-1)), ['api', 'caddy']);
  const reload = result.commands.findIndex(args => args.includes('caddy') && args.includes('reload'));
  assert.ok(reload > result.commands.indexOf(updates.at(-1)) && health > reload);
  assert.ok(result.commands.some(args => args[0] === 'inspect' && args.includes('{{.Config.Image}}')));
  assert.match(result.stdout, /Previous deployment:\nGONGLUN_IMAGE=gonglun:previous/);
  assert.match(result.stdout, /Production update and checks passed/);
  assert.equal(result.markerContents, `GONGLUN_IMAGE=gonglun:sha-${'0'.repeat(40)}\nGONGLUN_DEPLOY_MODE=production\n`);
  assert.ok(!result.commands.some(args => args.includes('down') || args.includes('build') || args.includes('--volumes')));
});

for (const [scenario, environment] of Object.entries({
  'detached checkout': { MOCK_DETACHED: '1' },
  'no upstream branch': { MOCK_NO_UPSTREAM: '1' },
  'local tracked edits': { MOCK_DIRTY_CHECKOUT: '1' },
  'failed fast-forward pull': { MOCK_PULL_FAILURE: '1' },
  'local commits ahead of upstream': { MOCK_AHEAD: '1' },
})) {
  test(`one-command update stops before deployment: ${scenario}`, t => {
    const result = deploy(t, [], environment, 'update.sh');
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.ok(result.commands.every(args => args[0] === 'git'));
    assert.equal(result.marker, false);
    assert.match(result.stderr, /Production update failed during:/);
  });
}

test('one-command update opens the newly pulled deployment script', t => {
  const result = deploy(t, [], { MOCK_REWRITE_DEPLOY: '1' }, 'update.sh');
  assert.equal(result.status, 37, result.stdout + result.stderr);
  assert.ok(result.commands.every(args => args[0] === 'git'));
  assert.match(result.stderr, /failed during: deploying production/);
});

test('one-command update preserves the previous deployment record when the image is unpublished', t => {
  const result = deploy(t, [], { MOCK_MISSING_RELEASE: '1', MOCK_PREVIOUS_DEPLOYMENT: '1' }, 'update.sh');
  assert.notEqual(result.status, 0, result.stdout + result.stderr);
  assert.ok(!result.commands.some(args => args.includes('up') || args.includes('exec')));
  assert.equal(result.markerContents, 'GONGLUN_IMAGE=gonglun:previous\nGONGLUN_DEPLOY_MODE=production\n');
  const revision = '0'.repeat(40);
  assert.ok(result.stderr.includes(`https://github.com/owner/repository/releases/download/server-${revision}/SHA256SUMS`));
  assert.ok(result.stderr.includes(`https://github.com/owner/repository/commit/${revision}/checks`));
  assert.match(result.stderr, /Publish verified server images/);
  assert.match(result.stderr, /failed during: deploying production/);
});

for (const [scenario, environment] of Object.entries({
  'missing API container': { MOCK_MISSING_API: '1' },
  'unhealthy API': { MOCK_UNHEALTHY: 'api' },
  'unhealthy proxy': { MOCK_UNHEALTHY: 'caddy' },
  'wrong running image': { MOCK_WRONG_IMAGE: '1' },
  'failed health request': { MOCK_HEALTH_FAILURE: '1' },
})) {
  test(`one-command update does not report success after a failed final check: ${scenario}`, t => {
    const result = deploy(t, [], environment, 'update.sh');
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.ok(result.commands.some(args => args.includes('up')));
    assert.match(result.stderr, /failed during: checking the deployment/);
    assert.doesNotMatch(result.stdout, /Production update and checks passed/);
  });
}
