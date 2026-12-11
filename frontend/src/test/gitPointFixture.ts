import { clockMarker, journalBody, pointsLabel } from '@gonglun/core';

/** GitHub REST fixture. The repository exposes no balance, receipt or paid publication file. */
export function gitPointFixture(repository: string, repositoryId: number, user: {id: number; login: string}) {
  const api = 'https://api.github.com/repos/' + new URL(repository).pathname.slice(1);
  const journal = {number: 83, id: 9083, body: journalBody(repositoryId), user: {type:'Bot', login:'github-actions[bot]'},
    created_at: '2020-01-01T00:00:00.000Z'};
  let next = 1;
  function comment(issue: number, body: string, time: number) {
    const at = new Date(time).toISOString();
    return {id: next++, issue_url: api + '/issues/' + issue, created_at: at, updated_at: at, body,
      user: {...user,type:'User'}, author_association:'MEMBER'};
  }
  const rows: ReturnType<typeof comment>[] = [];
  function beat(at: number, round: number | null = rows.at(-1)?.id ?? null) {
    const evidence = comment(journal.number, clockMarker + JSON.stringify({repositoryId,beat:crypto.randomUUID(),round}), at);
    rows.push(evidence);
    return evidence;
  }
  function route(url: string, init?: RequestInit) {
    if (url === api) return Response.json({id:repositoryId,permissions:{push:true}});
    if (url === api + '/labels/' + pointsLabel) return Response.json({name: pointsLabel});
    if (url.startsWith(api + '/issues?state=all&labels=')) return Response.json([journal]);
    if (url === api + '/issues/' + journal.number) return Response.json(journal);
    if (url.startsWith(api + '/issues/comments?')) {
      const since = Date.parse(new URL(url).searchParams.get('since')!);
      return Response.json(rows.filter(row => Date.parse(row.updated_at) > since), {headers:{date:new Date().toUTCString()}});
    }
    if (url === api + '/issues/' + journal.number + '/comments' && init?.method === 'POST') {
      const evidence = comment(journal.number, JSON.parse(String(init.body)).body, Date.now());
      rows.push(evidence);
      return Response.json(evidence, {status:201});
    }
  }
  return {api, journal, rows, comment, beat, route};
}
