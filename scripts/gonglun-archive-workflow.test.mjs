import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import yaml from 'js-yaml';
import 'fake-indexeddb/auto';
import { tsImport } from 'tsx/esm/api';
const { signDeviceBatch } = await tsImport('../frontend/src/utils/meetingDevice.ts', import.meta.url);

const execute = promisify(execFile);
const { gitArchiveWorkflow } = await tsImport('../frontend/gitPointsWorkflow.ts', import.meta.url);
const workflow = yaml.load(await gitArchiveWorkflow());
const [prepare, archiveStep] = workflow.jobs.archive.steps;
const bash = process.platform === 'win32'
  ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe') : 'bash';
const createdAt = '2026-11-27T10:00:00.000Z';
const room = () => ({ title: '讨论', meetingId: randomUUID(), createdAt });
const author = { login: 'octocat', databaseId: 37 };
const speaker = { speaker: author.login, speakerId: 'local:user:' + randomUUID(), at: createdAt };
const post = text => ({ id: 'local:' + randomUUID(), ...speaker, type: 'text', text });
const reply = (source, target) => ({ id: 'local:' + randomUUID(), ...speaker, type: 'reply', source: source.id, targets: [target.id] });
const file = n => 'gonglun/discussion-' + n + '.jsonl';
const issued = new Map();
async function comment({ meetingId, issue }, entries, extra = {}) {
  const baseHash = createHash('sha256').update(JSON.stringify([meetingId, []])).digest('hex');
  const delta = { format: 'gonglun-meeting-delta', version: 1, meetingId, baseHash, entries };
  const wire = issue && entries.every(e => e.id) ? await signDeviceBatch(delta, 'https://github.com/group/rooms/issues/' + issue, (extra.author ?? author).databaseId) : delta;
  for (const [i, receipt] of (wire.receipts ?? []).entries()) issued.set(receipt.nonce, wire.entries[i]);
  return { author, authorAssociation: 'MEMBER', createdAt, updatedAt: createdAt, lastEditedAt: null, body: '<!-- gonglun-git-entries-v1 -->\n' +
    JSON.stringify(wire), ...extra };
}

async function fixture(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gonglun-archive-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const remote = join(dir, 'group', 'rooms.git');
  mkdirSync(remote, { recursive: true });
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'empty-config'),
    GIT_AUTHOR_NAME: 'test', GIT_COMMITTER_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  function git(args, input) {
    return execFileSync('git', args, { cwd: remote, env, input, encoding: 'utf8' }).trimEnd();
  }
  git(['init', '--bare', '--quiet', '--initial-branch=main', '.']);
  git(['config', 'uploadpack.allowFilter', 'true']);
  const index = Object.entries({ 'README.md': ['100644', 'Keep this file'], ...files }).map(([path, [mode, data]]) => {
    const blob = git(['hash-object', '-w', '--stdin'], data);
    return mode + ' blob ' + blob + '\t' + path + '\0';
  });
  git(['update-index', '-z', '--index-info'], index.join(''));
  git(['update-ref', 'refs/heads/main', git(['commit-tree', git(['write-tree']), '-m', 'First commit'])]);
  const source = join(dir, 'archive.cjs');
  const prepareFile = join(dir, 'prepare.sh');
  writeFileSync(prepareFile, prepare.run);
  await execute(bash, [prepareFile], { env: { ...env, RUNNER_TEMP: dir.replaceAll('\\', '/') } });
  writeFileSync(source, archiveStep.run);
  const issues = new Map(), queries = [];
  const evidence = {journal: null, rows: []};
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      const path = new URL(req.url, 'http://localhost').pathname.replace('/repos/group/rooms', '');
      assert.equal(req.headers.authorization, 'Bearer test-fixture-only');
      res.setHeader('Content-Type', 'application/json');
      if (path === '/labels/gonglun-points') { res.statusCode = evidence.journal ? 200 : 404; return res.end('{}'); }
      if (path === '/issues') return res.end(JSON.stringify(evidence.journal ? [evidence.journal] : []));
      if (path === '/issues/comments') return res.end(JSON.stringify(evidence.rows));
      if (path === '/issues/' + evidence.journal?.number) return res.end(JSON.stringify(evidence.journal));
      const number = Number(path.split('/').at(-1)), issue = issues.get(number);
      if (issue) return res.end(JSON.stringify({number, author_association: issue.association,
        body: '<!-- gonglun-git-discussion-v1 -->\n' + JSON.stringify(issue.metadata)}));
      res.statusCode = 404; return res.end('{}');
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { variables } = JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(req.headers.authorization, 'Bearer test-fixture-only');
    assert.deepEqual([variables.owner, variables.repo], ['group', 'rooms']);
    queries.push(variables);
    const issueFixture = issues.get(variables.issue);
    const { metadata, comments, association } = issueFixture;
    if (variables.after && variables.after === issueFixture.invalidCursor) {
      delete issueFixture.invalidCursor;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ errors: [{ message: 'Invalid cursor' }] }));
    }
    const start = Number(variables.after ?? 0);
    const nodes = comments.slice(start, start + 2);
    const issue = { authorAssociation: association, body: '<!-- gonglun-git-discussion-v1 -->\n' + JSON.stringify(metadata),
      comments: { nodes, pageInfo: { hasNextPage: start + nodes.length < comments.length,
        endCursor: nodes.length ? String(start + nodes.length) : null } } };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: { repository: { issue } } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const api = 'http://127.0.0.1:' + server.address().port;
  function discussion(number) {
    const issue = { metadata: { ...room(), issue: number }, comments: [], association: 'OWNER' };
    issues.set(number, issue);
    return issue;
  }
  async function run(number, eventName = 'issue_comment', ref = 'refs/heads/main') {
    const eventPath = join(dir, randomUUID() + '.json');
    writeFileSync(eventPath, JSON.stringify({ repository: { id: 618, default_branch: 'main' }, issue: { number },
      inputs: { issue: String(number) }, client_payload: { issue: number } }));
    return execute(process.execPath, [source], { env: { ...env, GH_TOKEN: 'test-fixture-only', RUNNER_TEMP: dir,
      GITHUB_REF: ref, GITHUB_EVENT_PATH: eventPath, GITHUB_EVENT_NAME: eventName, GITHUB_REPOSITORY: 'group/rooms',
      GITHUB_GRAPHQL_URL: api, GITHUB_API_URL: api, GITHUB_SERVER_URL: pathToFileURL(dir).href } });
  }
  const archive = number => git(['cat-file', 'blob', 'main:' + file(number)]).split('\n').map(JSON.parse);
  return { git, discussion, run, archive, queries, remote, evidence };
}

test('only relevant trusted issue events schedule work; manual runs can repair one selected issue', () => {
  assert.deepEqual(workflow.permissions, { issues: 'read', contents: 'write' });
  assert.deepEqual(workflow.on.issues.types, ['opened']);
  assert.deepEqual(workflow.on.issue_comment.types, ['created', 'edited', 'deleted']);
  assert.ok(workflow.jobs.archive.if.includes('gonglun-git-points-v3'));
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), ['issue']);
  for (const field of ['pull_request', 'issue.author_association', 'comment.author_association',
    'gonglun-git-entries-v1', 'gonglun-git-discussion-v1']) assert.ok(workflow.jobs.archive.if.includes(field));
  assert.equal(workflow.jobs.archive.concurrency['cancel-in-progress'], false);
  for (const { run } of workflow.jobs.archive.steps) {
    assert.ok(run.length <= 21_000, 'A GitHub Actions run step exceeds 21,000 characters');
    assert.doesNotMatch(run, /\$\{\{/);
  }
});

test('rebuilds a signed archive across pages and drops edited records on replay', async t => {
  const { discussion, run, archive, git, queries } = await fixture(t);
  const issue = discussion(3);
  const { metadata, comments } = issue;
  const first = post('你好🌱'), second = post('我的回复'), link = reply(second, first);
  await run(3, 'issues');
  assert.deepEqual(archive(3), [{ format: 'gonglun-git-meeting', version: 1, id: metadata.meetingId, title: metadata.title,
    createdAt, githubIssue: 3, commentCursor: null }]);
  const submitted = await comment(metadata, [first]);
  submitted.body = submitted.body.replace('\n', '\r\n');
  const edited = await comment(metadata, [post('original edit')], { lastEditedAt: createdAt });
  edited.body = edited.body.replace('original edit', 'manual edit');
  comments.push(submitted, await comment(metadata, [post('ignore outsider')], { authorAssociation: 'CONTRIBUTOR' }),
    edited, await comment(room(), [post('unrelated meeting')]), await comment(metadata, [{}]), await comment(metadata, [second, link, first]));
  await run(3);
  assert.deepEqual(archive(3).slice(1), [first, second, link].map(e => issued.get(e.id)));
  assert.equal(archive(3)[0].commentCursor, '6');
  assert.deepEqual(queries.slice(-3).map(q => q.after), [null, '2', '4']);
  const last = post('下一条');
  comments.push(await comment(metadata, [last]));
  await run(3);
  assert.equal(queries.at(-1).after, '6');
  assert.deepEqual(archive(3).slice(1), [first, second, link, last].map(e => issued.get(e.id)));
  const head = git(['rev-parse', 'main']);
  await run(3, 'workflow_dispatch');
  assert.equal(git(['rev-parse', 'main']), head);
  assert.equal(git(['cat-file', 'blob', 'main:README.md']), 'Keep this file');
  const fresh = post('恢复后');
  comments[5].body = comments[5].body.replace(second.text, '手改后的正文');
  comments.push(await comment(metadata, [fresh]));
  await run(3);
  assert.deepEqual(archive(3).slice(1), [first, link, last, fresh].map(e => issued.get(e.id)));
});

test('archives pre-activation comments and independently verified paid posts, rejecting a counterfeit paid page', async t => {
  const { discussion, run, archive, git, evidence } = await fixture(t);
  const { metadata, comments } = discussion(3);
  const old = post('启用贡献点之前'), paid = post('已付协议费'), unbilled = post('未入账');
  const activatedAt = '2026-11-27T10:00:01.000Z';
  comments.push(await comment(metadata, [old]), await comment(metadata, [unbilled], {updatedAt: activatedAt}),
    await comment(metadata, [unbilled], {createdAt: activatedAt}));
  evidence.journal = {id: 555, number:5, user:{type:'Bot',login:'github-actions[bot]'},
    body: '<!-- gonglun-usage-journal-v3 -->\n' + JSON.stringify({repositoryId:618}), created_at:activatedAt};
  function row(issue, body, offset) {
    const at = new Date(Date.parse(activatedAt) + offset).toISOString();
    return {id:evidence.rows.length+1,issue_url:'https://api.github.com/repos/group/rooms/issues/'+issue,created_at:at,updated_at:at,
      user:{id:author.databaseId,login:author.login,type:'User'},body,author_association:'MEMBER'};
  }
  for (const offset of [0,1000]) evidence.rows.push(row(5,'<!-- gonglun-usage-clock-v3 -->\n'+JSON.stringify({repositoryId:618,beat:randomUUID(),round:offset === 0 ? null : 1}),offset));
  const delta = JSON.parse((await comment(metadata,[paid])).body.split('\n')[1]);
  evidence.rows.push(row(3,'<!-- gonglun-git-points-v3 -->\n' + JSON.stringify({repositoryId:618,fee:1,delta}),2000));
  git(['read-tree','--empty']);
  const fake = JSON.parse((await comment(metadata,[unbilled])).body.split('\n')[1]);
  const blob = git(['hash-object','-w','--stdin'], JSON.stringify({batches:[{actor:author.databaseId,login:author.login,delta:fake}]}));
  git(['update-index','--add','--cacheinfo','100644',blob,'issues/3/pages/1.json']);
  git(['update-ref','refs/heads/gonglun-points-v2',git(['commit-tree',git(['write-tree']),'-m','Untrusted archive index'])]);
  await run(3,'workflow_dispatch');
  assert.deepEqual(archive(3).slice(1),[old,paid].map(entry=>issued.get(entry.id)));
  assert.equal(archive(3)[0].pointAudit.checkpoint.count,3);
  evidence.rows.pop();
  await assert.rejects(run(3,'workflow_dispatch'));
  assert.deepEqual(archive(3).slice(1),[old,paid].map(entry=>issued.get(entry.id)));
});

test('overlapping archives from two rooms preserve both on the shared default branch', async t => {
  const { discussion, run, archive, remote } = await fixture(t);
  const a = discussion(4), b = discussion(5);
  const left = post('A'), right = post('B');
  a.comments.push(await comment(a.metadata, [left]));
  b.comments.push(await comment(b.metadata, [right]));
  writeFileSync(join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\nsleep 1\n', { mode: 0o755 });
  await Promise.all([run(4), run(5)]);
  assert.deepEqual(archive(4).slice(1), [issued.get(left.id)]);
  assert.deepEqual(archive(5).slice(1), [issued.get(right.id)]);
});

test('archives native relations only for the GitHub account that signed the comment', async t => {
  const { discussion, run, archive } = await fixture(t);
  const { metadata, comments } = discussion(9);
  const speech = { ...post('讨论'), speakerTitle: '子爵' };
  const stance = { id: 'local:' + randomUUID(), ...speaker, type: 'native', speakerTitle: '云中客', relationType: 'AGREE', parts: [
    { id: 'relation', type: 'relation', relation: 'agree', roles: { target: [{ id: 'target-0', reference: { messageId: speech.id } }] } },
    { id: 'data', type: 'data', value: { uiType: 'AGREE' } },
  ] };
  const original = await comment(metadata, [speech, stance]);
  // An incomplete duplicate receipt must not hide an independently verified signature.
  const [marker, payload] = original.body.split('\n');
  const delta = JSON.parse(payload);
  delta.receipts.push({ id: delta.entries[0].id });
  original.body = marker + '\n' + JSON.stringify(delta);
  comments.push({ ...original, author: { ...author, databaseId: 14 } });
  await run(9);
  assert.equal(archive(9).length, 1);
  comments.push({ ...original, author: { ...author, login: 'renamed-account' } });
  await run(9);
  assert.deepEqual(archive(9).slice(1).map(entry => entry.speakerTitle), ['子爵', '云中客']);
  assert.deepEqual(archive(9).slice(1), [speech, stance].map(e => ({ ...issued.get(e.id), speaker: 'renamed-account' })));
});

test('refuses conflicting payloads and protects unrelated regular files, symlinks and refs', async t => {
  const damaged = { format: 'gonglun-git-meeting', version: 1, githubIssue: 8, commentCursor: null };
  const { discussion, run, git } = await fixture(t, { [file(5)]: ['100644', 'private unrelated data\n'], [file(6)]: ['120000', '../README.md'],
    [file(8)]: ['100644', JSON.stringify(damaged) + '\n\n'] });
  const first = post('first');
  const issue = discussion(4);
  issue.comments.push(await comment(issue.metadata, [first]));
  await run(4);
  issue.comments[0].body = issue.comments[0].body.replace('first', 'private modified message');
  await run(4);
  const head = git(['rev-parse', 'main']);
  discussion(5);
  discussion(6);
  discussion(7).association = 'NONE';
  discussion(8);
  await assert.rejects(run(8), /another discussion/);
  const requests = [run(5), run(6), run(7), run(4, 'workflow_dispatch', 'refs/heads/other')];
  await Promise.all(requests.map(request => assert.rejects(request, error => {
    assert.doesNotMatch(error.stderr, /private/);
    return error.code === 1;
  })));
  assert.equal(git(['rev-parse', 'main']), head);
});

test('does not replace a symlink or file in the archive directory position', async t => {
  const { discussion, run, git } = await fixture(t, { gonglun: ['120000', 'other'] });
  discussion(8);
  const head = git(['rev-parse', 'main']);
  await assert.rejects(run(8), /regular directory/);
  assert.equal(git(['rev-parse', 'main']), head);
});
