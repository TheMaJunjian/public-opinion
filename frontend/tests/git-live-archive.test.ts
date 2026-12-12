import { afterEach, expect, it, vi } from 'vitest';
import { archiveGitDiscussions } from '../../scripts/git-points/live-archive';

afterEach(()=>vi.unstubAllGlobals());

it('archives incrementally across rooms, retries branch contention and keeps GitHub write credentials on GitHub',async()=>{
  const service='https://discussion.example', api='https://api.github.com/repos/org/repo', since='2026-12-11T00:00:00.000Z';
  const dataToken='reader-fixture', githubToken='writer-fixture';
  const tails=new Map([[3,105],[8,2]]), files=new Map<string,string>();
  const writes:{path:string;content:string}[][]=[], cursors:[number,number][]=[];
  let pending:{path:string;content:string}[]=[], conflict=true, revision=0;
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const parsed=new URL(url), auth=new Headers(init.headers).get('Authorization');
    expect(init.redirect).toBe('error');
    if(parsed.origin===service){
      expect(auth).toBe('Bearer '+dataToken);
      if(parsed.pathname.endsWith('/archive-index'))return Response.json({repositoryId:5,since,rooms:[...tails].map(([issue,tail])=>({issue,tail}))});
      const issue=Number(parsed.pathname.split('/').at(-2)),after=Number(parsed.searchParams.get('after'));
      cursors.push([issue,after]);
      return Response.json(Array.from({length:Math.min(100,tails.get(issue)!-after)},(_,i)=>({actor:37,seq:after+i+1,
        login:'member',comment:0,delta:{entries:[{id:'entry-'+issue+'-'+(after+i+1)}]}})));
    }
    expect(url.startsWith(api)).toBe(true);expect(auth).toBe('Bearer '+githubToken);
    const path=url.slice(api.length), body=init.body&&JSON.parse(String(init.body));
    if(path==='/git/ref/heads/main')return Response.json({object:{sha:'head'+revision}});
    if(path.startsWith('/contents/gonglun/live/index.json?ref=')){
      const saved=files.get('gonglun/live/index.json');
      return saved?Response.json({type:'file',encoding:'base64',content:Buffer.from(saved).toString('base64')}):new Response(null,{status:404});
    }
    if(path.startsWith('/git/commits/head'))return Response.json({tree:{sha:'tree'+revision}});
    if(path==='/git/trees'){expect(body.base_tree).toBe('tree'+revision);pending=body.tree;return Response.json({sha:'new-tree'});}
    if(path==='/git/commits'){expect(body.parents).toEqual(['head'+revision]);return Response.json({sha:'new-commit'});}
    if(path==='/git/refs/heads/main'){
      expect(body.force).toBe(false);
      revision++;
      if(conflict){conflict=false;return new Response(null,{status:409});}
      writes.push(pending);for(const row of pending)files.set(row.path,row.content);
      return Response.json({});
    }
    throw Error('Unexpected fixture path '+path);
  }));
  const run=()=>archiveGitDiscussions('org/repo',5,'main',service,githubToken,dataToken);
  await run();
  const state=()=>JSON.parse(files.get('gonglun/live/index.json')!);
  expect(state().rooms).toEqual({3:105,8:2});
  expect(JSON.parse(files.get('gonglun/live/3/101-105.jsonl')!.trim().split('\n')[4]).seq).toBe(105);
  expect(files.get('gonglun/live/8/1-2.jsonl')!.trim().split('\n')).toHaveLength(2);
  const count=writes.length,requests=cursors.length;
  await run();expect(writes).toHaveLength(count);expect(cursors).toHaveLength(requests);
  tails.set(8,3);await run();
  expect(state().rooms).toEqual({3:105,8:3});
  expect(cursors.slice(requests)).toEqual([[8,2]]);
  expect(writes.at(-1)!.map(r=>r.path)).toEqual(['gonglun/live/8/3-3.jsonl','gonglun/live/index.json']);
});