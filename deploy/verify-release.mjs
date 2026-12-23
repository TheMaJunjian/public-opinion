// Also runs over stdin in the existing API container. No GitHub or SSH credentials.
const repository = 'TheMaJunjian/public-opinion';
// Pin the repository and its owner even if another account can push to this branch.
const repositoryId = 1165646791;
const ownerId = 140671690;
const branch = 'codex/issue-first-discussions';
const jobs = [
  'Build and test Node 24 workspace',
  'Build Linux amd64 server image',
  'Build Linux arm64 server image',
  'Publish verified server images',
];

async function github(path) {
  const response = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'gonglun-release-check' },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`GitHub release check failed (HTTP ${response.status}).`);
  return response.json();
}

const succeeded = item => item.status === 'completed' && item.conclusion === 'success';

export async function verifiedManifest(sha, get = github) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Expected a full commit SHA.');
  const query = new URLSearchParams({ branch, event: 'push', head_sha: sha, per_page: '1' });
  const [run] = (await get(`actions/workflows/tests.yml/runs?${query}`)).workflow_runs;
  if (!run || !succeeded(run)) return null;
  if (run.head_repository?.full_name !== repository || run.head_repository.id !== repositoryId ||
      run.head_repository.owner?.id !== ownerId || run.actor?.id !== ownerId || run.event !== 'push' ||
      run.path !== '.github/workflows/tests.yml' || run.head_branch !== branch ||
      run.head_sha !== sha || !Number.isSafeInteger(run.id)) {
    throw new Error('Unexpected workflow identity.');
  }
  // A green run alone can include skipped jobs. Check the latest result of each job,
  // including jobs retained when only failed jobs were re-run.
  const result = await get(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  for (const name of jobs) {
    const matches = result.jobs.filter(job => job.name === name);
    if (matches.length !== 1 || matches[0].run_id !== run.id ||
        matches[0].head_sha !== sha || !succeeded(matches[0])) {
      throw new Error(`No matching successful job: ${name}`);
    }
  }
  const tag = `server-${sha}`;
  const release = await get(`releases/tags/${tag}`);
  if (release.draft !== false || release.tag_name !== tag || release.target_commitish !== sha) {
    throw new Error('Wrong or unpublished server release.');
  }
  function digest(name) {
    const matches = release.assets.filter(asset => asset.name === name);
    if (matches.length !== 1 || matches[0].state !== 'uploaded' || !(matches[0].size > 0) ||
        !/^sha256:[a-f0-9]{64}$/.test(matches[0].digest)) {
      throw new Error(`Missing or invalid release asset: ${name}`);
    }
    return matches[0].digest.slice(7);
  }
  digest('gonglun-linux-amd64.tar.gz');
  digest('gonglun-linux-arm64.tar.gz');
  return digest('SHA256SUMS');
}

if (import.meta.main) {
  try {
    console.log(await verifiedManifest(process.argv[2]) ?? 'waiting');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
