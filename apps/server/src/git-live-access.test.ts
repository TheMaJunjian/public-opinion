import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { centralJournalBody } from '@gonglun/core';
import { GitLiveAccess } from './git-live-access.js';
import type { GitLiveStore } from './git-live-store.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

const origin='https://discussion.example', repo='org/room', url='https://api.github.com/repos/'+repo;
function fixture() {
  const access = new GitLiveAccess({initialize:vi.fn(async()=>{})} as unknown as GitLiveStore);
  const since=new Date().toISOString(), meetingId=randomUUID();
  let active=0, peak=0, restricted=false;
  const requests = vi.fn(async (input:string,init:RequestInit) => {
    peak=Math.max(peak,++active);
    await Promise.resolve();
    active--;
    const actor=Number(new Headers(init.headers).get('Authorization')?.split('-')[1] || 0);
    if (input===url) return Response.json({id:42,full_name:repo,private:restricted,permissions:{push:actor!==2}});
    if (input==='https://api.github.com/user') return Response.json({id:actor,login:'reader'+actor});
    if (input.startsWith('https://api.github.com/user/repos?')) return Response.json([]);
    if (input.startsWith(url+'/issues?')) {
      if (restricted && actor===2) return new Response(null,{status:404});
      return Response.json([{number:1,id:77,user:{type:'Bot',login:'github-actions[bot]'},
        body:centralJournalBody(42,{origin,since,legacy:false}),created_at:since}]);
    }
    if (input===url+'/issues/3') return Response.json({number:3,author_association:'OWNER',
      body:'<!-- gonglun-git-discussion-v1 -->\n'+JSON.stringify({meetingId,title:'讨论',createdAt:since})});
    throw Error('Unexpected request '+input);
  });
  vi.stubGlobal('fetch',requests);
  return {access, requests, peak:()=>peak, restrict:()=>{restricted=true;}};
}

it('coalesces public metadata and bounds concurrency without sharing membership',async()=>{
  const {access,requests,peak}=fixture();
  const join=async (id:number)=>access.room(await access.repository(repo,'fixture-'+id,origin),3);
  const sessions = await Promise.all(Array.from({length:100},(_,i)=>join(i+1)));
  expect(sessions[0].member).toBe(true);
  expect(sessions[1].member).toBe(false);
  expect(sessions[99].user?.id).toBe(100);
  expect(peak()).toBeLessThanOrEqual(32);
  expect(requests.mock.calls.filter(([path])=>path.startsWith(url+'/issues?'))).toHaveLength(1);
  expect(requests.mock.calls.filter(([path])=>path===url+'/issues/3')).toHaveLength(1);
  expect(requests).toHaveBeenCalledTimes(203);
  await join(1);
  expect(requests).toHaveBeenCalledTimes(203);
});

it('does not renew a public lease when the repository becomes private or use a public journal for a private reader',async()=>{
  vi.useFakeTimers();
  vi.stubEnv('GONGLUN_GITHUB_PUBLIC_READ_TOKEN','fixture-9');
  const {access,restrict}=fixture();
  const room=await access.room(await access.repository(repo,'',origin),3);
  vi.setSystemTime(room.expires - 20_000);
  restrict();
  await expect(access.renewPublic(room)()).rejects.toMatchObject({status:404});
  await expect(access.repository(repo,'fixture-1',origin)).resolves.toMatchObject({member:true,isPublic:false});
  await expect(access.repository(repo,'fixture-2',origin)).rejects.toMatchObject({status:404});
});
