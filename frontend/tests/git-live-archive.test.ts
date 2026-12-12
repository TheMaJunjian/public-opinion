import { afterEach, expect, it, vi } from 'vitest';
import { archiveGitDiscussions } from '../../scripts/git-points/live-archive';
import { archiveFiles, archiveSegmentPath, extendDigest, firstDigest, verifySegments, type ArchiveRow } from '../../packages/core/src/git-archive';

afterEach(()=>vi.unstubAllGlobals());

it('reads old flat and new bucketed archives in sequence and rejects missing, misplaced or linked parts',async()=>{
  expect(archiveSegmentPath(1000,1012)).toBe('1000-1012.jsonl');
  expect(archiveSegmentPath(1001,1012)).toBe('parts-0/1/1001-1012.jsonl');
  expect(archiveSegmentPath(1_000_001,1_000_002)).toBe('parts-1/0/1000001-1000002.jsonl');
  const rows=Array.from({length:1002},(_,i)=>JSON.stringify({actor:8,seq:i+1,delta:{entries:[{id:String(i)}]}}));
  const paths=await archiveFiles('root',async dir=>{
    if(dir==='root')return [
      {name:'parts-0',kind:'directory',ref:'parts'},
      {name:'1-1000.jsonl',kind:'file',ref:'first'},
    ];
    if(dir==='parts')return [{name:'1',kind:'directory',ref:'leaf'}];
    expect(dir).toBe('leaf');
    return [{name:'1001-1002.jsonl',kind:'file',ref:'last'}];
  });
  const read=async(name:string)=>paths.get(name)==='first' ? rows.slice(0,1000).join('\n') : rows.slice(1000).join('\n');
  const digest=await verifySegments([...paths.keys()],1002,read);
  const flat=['1-1000.jsonl','1001-1002.jsonl'];
  expect(await verifySegments(flat,1002,read)).toBe(digest);
  await expect(verifySegments([...paths.keys(),flat[1]],1002,read)).rejects.toThrow('overlapping');
  await expect(verifySegments(['parts-0/1/1001-1002.jsonl'],1002,read)).rejects.toThrow('Missing');
  await expect(verifySegments(['parts-1/1/1001-1002.jsonl'],1002,read)).rejects.toThrow('location');
  await expect(archiveFiles('root',async()=>[{name:'parts-0',kind:'other',ref:'link'}])).rejects.toThrow('subdirectory');
  await expect(archiveFiles('root',async()=>[{name:'1-1.jsonl',kind:'other',ref:'link'}])).rejects.toThrow('segment file');
});

it('bootstraps an old cursor only after checking every segment of the frozen commit',async()=>{
  const repo='org/legacy', api='https://api.github.com/repos/'+repo, origin='https://discussion.example';
  const since='2026-12-09T00:00:00.000Z';
  const manifest={format:'gonglun-live-1',repositoryId:5,since,lastIssue:3,rooms:{3:2}};
  const old=[1,2].map(seq=>({actor:37,seq,login:'member',comment:0,delta:{entries:[{id:'old-'+seq}]}} as ArchiveRow));
  const proof={tail:2,digest:extendDigest(extendDigest(firstDigest(),old[0]),old[1]).toString('hex'),seal:'a'.repeat(64)};
  const contents=(source:unknown)=>Response.json({type:'file',encoding:'base64',content:Buffer.from(JSON.stringify(source)+'\n').toString('base64')});
  const tree=(path:string,sha:string)=>Response.json({tree:[{type:'tree',path,sha}]});
  let broken='incomplete', writes=0;
  vi.stubGlobal('fetch',async (url:string,init:RequestInit)=>{
    if(url.startsWith(origin+'/api/git-live/org/legacy/archive-index?'))return Response.json({repositoryId:5,since,rooms:[{issue:3,tail:2,proof}]});
    expect(url.startsWith(api)).toBe(true);
    const path=url.slice(api.length);
    if(path==='/git/ref/heads/main')return Response.json({object:{sha:'frozen'}});
    if(path==='/contents/gonglun/live/index.json?ref=frozen')return contents(manifest);
    if(path==='/git/commits/frozen')return Response.json({tree:{sha:'root'}});
    if(path==='/git/trees/root')return tree('gonglun','project');
    if(path==='/git/trees/project')return tree('live','live');
    if(path==='/git/trees/live')return tree('3','three');
    if(path==='/git/trees/three')return Response.json({truncated:broken==='truncated',
      tree:[{path:'2-2.jsonl',type:'blob',sha:'end'},...(broken==='incomplete'?[]:[{path:'1-1.jsonl',type:'blob',sha:'first'}])]});
    if(path==='/git/blobs/first')return contents(old[0]);
    if(path==='/git/blobs/end')return contents(broken==='fork'?{...old[1],login:'other'}:old[1]);
    if(path==='/git/trees'){
      writes++;
      const files=JSON.parse(String(init.body)).tree;
      expect(files).toHaveLength(1);
      expect(files[0].path).toBe('gonglun/live/index.json');
      expect(JSON.parse(files[0].content)).toEqual({...manifest,proofs:{3:proof}});
      return Response.json({sha:'next'});
    }
    if(path==='/git/commits')return Response.json({sha:'new-head'});
    if(path==='/git/refs/heads/main')return Response.json({});
    throw Error('unexpected path '+path);
  });
  const run=()=>archiveGitDiscussions(repo,5,'main',origin,'writer');
  await expect(run()).rejects.toThrow('Missing or overlapping');
  broken='truncated';
  await expect(run()).rejects.toThrow('Incomplete archive directory');
  broken='fork';
  await expect(run()).rejects.toThrow('diverged');
  expect(writes).toBe(0);
  broken='';
  await run();
  expect(writes).toBe(1);
});

it('archives incrementally across rooms, retries branch contention and keeps GitHub write credentials on GitHub',async()=>{
  const service='https://discussion.example', api='https://api.github.com/repos/org/repo', since='2026-12-11T00:00:00.000Z';
  const dataToken='reader-fixture', githubToken='writer-fixture';
  const tails=new Map([[3,105],[8,2]]), files=new Map<string,string>();
  const writes:{path:string;content:string}[][]=[], cursors:[number,number][]=[];
  let pending:{path:string;content:string}[]=[], conflict=true, revision=0, report=0, fork=false, corrupt=false;
  const publication=(issue:number,seq:number)=>({actor:37,seq,login:'member',comment:0,delta:{entries:[
    {id:'entry-'+issue+'-'+seq+(fork && issue===3 && seq===98?'-fork':''),
      ...(issue===9 && {text:'归档'.repeat(400)})}]}} as ArchiveRow);
  const checkpoint=(issue:number,tail:number)=>{
    let digest:Uint8Array=firstDigest();
    for(let i=1;i<=tail;i++)digest=extendDigest(digest,publication(issue,i));
    return {tail,digest:Buffer.from(digest).toString('hex'),seal:'a'.repeat(64)};
  };
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const parsed=new URL(url), auth=new Headers(init.headers).get('Authorization');
    expect(init.redirect).toBe('error');
    if(parsed.origin===service){
      expect(auth).toBe('Bearer '+dataToken);
      if(parsed.pathname.endsWith('/archive-index'))return Response.json({repositoryId:5,since,rooms:[...tails].map(([issue,tail])=>({issue,tail,proof:checkpoint(issue,tail)}))});
      const issue=Number(parsed.pathname.split('/').at(-2)),after=Number(parsed.searchParams.get('after'));
      if(parsed.pathname.endsWith('/archive-proof'))return Response.json(checkpoint(issue,Number(parsed.searchParams.get('at'))));
      if(parsed.pathname.endsWith('/archive-conflict')){
        expect(init.method).toBe('POST');
        expect(JSON.parse(String(init.body)).seal).toBe('a'.repeat(64));
        report++;
        return Response.json({paused:true});
      }
      cursors.push([issue,after]);
      return Response.json(Array.from({length:Math.min(100,tails.get(issue)!-after)},(_,i)=>({
        ...publication(issue,after+i+1),...(corrupt&&{login:'changed'})})));
    }
    expect(url.startsWith(api)).toBe(true);expect(auth).toBe('Bearer '+githubToken);
    const path=url.slice(api.length), body=init.body&&JSON.parse(String(init.body));
    if(path==='/git/ref/heads/main')return Response.json({object:{sha:'head'+revision}});
    if(path.startsWith('/contents/gonglun/live?ref='))return new Response(null,{status:404});
    if(path.startsWith('/contents/gonglun/live/index.json?ref=')){
      const saved=files.get('gonglun/live/index.json');
      return saved?Response.json({type:'file',encoding:'base64',content:Buffer.from(saved).toString('base64')}):new Response(null,{status:404});
    }
    if(path.startsWith('/git/commits/head'))return Response.json({tree:{sha:'tree'+revision}});
    if(path==='/git/trees'){expect(body.base_tree).toBe('tree'+revision);pending=body.tree;return Response.json({sha:'tree'+(revision+1)});}
    if(path==='/git/commits'){expect(body.parents).toEqual(['head'+revision]);return Response.json({sha:'head'+(revision+1)});}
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
  const successful=writes.length;
  tails.set(3,106);
  corrupt=true;
  await expect(run()).rejects.toThrow('payload failed verification');
  expect(report).toBe(0);
  corrupt=false;
  fork=true;
  await expect(run()).rejects.toThrow('paused writes');
  tails.set(3,105);
  await expect(run()).rejects.toThrow('paused writes');
  fork=false;
  tails.set(3,100);
  await expect(run()).rejects.toThrow('paused writes');
  tails.clear();
  await expect(run()).rejects.toThrow('paused writes');
  expect(writes).toHaveLength(successful);
  expect(report).toBe(4);
  tails.set(3,105);tails.set(8,3);tails.set(9,1550);
  await run();
  const parts=[...files.keys()].filter(path=>path.startsWith('gonglun/live/9/'));
  expect(parts.length).toBeGreaterThan(3);
  expect(parts.some(path=>path.includes('/parts-0/1/'))).toBe(true);
  expect(parts.every(path=>Buffer.byteLength(files.get(path)!)<=1_000_000)).toBe(true);
  const prefix='gonglun/live/9/';
  expect(await verifySegments(parts.map(path=>path.slice(prefix.length)),1550,async name=>files.get(prefix+name)!))
    .toBe(state().proofs[9].digest);
  const after=writes.length;
  await run();expect(writes).toHaveLength(after);
});
