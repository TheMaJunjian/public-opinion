import {afterEach, expect, it} from 'vitest';
import {appendLocalComments, parseCommentLines, pendingComments, previewLocalComment, setLocalCommentMatcher, suggestLocalRevision} from '../utils/localCommentFeed';
import {decisions, hostAgenda, parentOf, reviseLocalComment, takeDownComment} from '../utils/localCommentReview';
import {createLocalMessageFile} from '../utils/localMessageFile';
import {LocalDiscussion} from '../utils/localDiscussion';
import {validateExportForViewing} from '../utils/exportArchive';
import {archiveToWorkbenchSnapshot,projectWorkbenchSnapshot} from '../utils/workbenchProjection';
import {computeTransitiveVoteStats} from '../utils/modelBridge';
import type {ExportData} from '../api/client';
import {createCommentMatcher, type InferredIntent} from '../utils/localCommentInference';

afterEach(()=>setLocalCommentMatcher());
const active=(d:ExportData)=>d.relations.filter(r=>!r.supersededBy);
const read=(d:ExportData)=>validateExportForViewing(JSON.parse(JSON.stringify(d))).data;
const graph=(d:ExportData)=>projectWorkbenchSnapshot(archiveToWorkbenchSnapshot(read(d)));
const tally=(d:ExportData)=>{const view=graph(d);return computeTransitiveVoteStats(view.edges,view.messages);};
const opts={matchTopics:true};
const first = '夜间增加两班车', second = '周末开放操场', reaction='增加夜班车太好了';
const send=(id:string,text:string,actor?:string,replyTo?:string)=>parseCommentLines([
  JSON.stringify({type:'comment',id,text,actor,replyTo})],1,true)[0];
async function setup(intent:InferredIntent='赞同') {
  const draft=new LocalDiscussion(createLocalMessageFile(),'主持人');
  const a=await draft.createMessage('root',{content:first});
  const b=await draft.createMessage('root',{content:second});
  let source!:ExportData;
  await draft.commit(async d=>{source=d;});
  setLocalCommentMatcher(async (text,candidates,args)=>({
    targetId:args.replyToId ?? candidates.find(c=>c.text===(text.includes('操场')?second:first))!.id,
    basis:args.replyToId?'replyTo':'context',intent:text.includes('操场')?'模型关联':intent,
  }));
  const {data}=await appendLocalComments(source,[send('001',reaction,'abc')],opts);
  const msg=data.messages.find(m=>m.content===reaction)!;
  return {source,a,b,data,msg};
}

it('ranks unanswered cards with native votes and questions, then follows host answers, revisions and removals',async()=>{
  const {a,b,data,msg}=await setup();
  const agenda=(doc:ExportData)=>hostAgenda(read(doc),'主持人').map(item=>[item.row.content,item.votes,item.question]);
  const ask=send('2','能在周日去吗','abc');
  const next=(await appendLocalComments(data,[ask],{placement:{intent:'追问',targetId:b.id}})).data;
  const question=next.messages.find(m=>m.content===ask.text)!;
  expect(agenda(next)).toEqual([[first,1,false],[ask.text,0,true]]);
  const backed=(await appendLocalComments(next,[send('3','同问','other')],{placement:{intent:'赞同',targetId:question.id}})).data;
  expect(agenda(backed)).toEqual([[ask.text,1,true],[first,1,false]]);
  const viewer=(await appendLocalComments(backed,[send('4','我觉得可以','c')],{placement:{intent:'回复',targetId:question.id}})).data;
  expect(agenda(viewer)).toEqual(agenda(backed));
  const draft=new LocalDiscussion(viewer,'主持人');
  const answer=await draft.createMessage('root',{content:'可以。'});
  await draft.createRelation('root',{relationType:'REPLY',sourceMessageId:answer.id,targetRefs:[{kind:'message',messageId:question.id}]});
  let updated!:ExportData;
  await draft.commit(async d=>{updated=d;});
  expect(agenda(updated)).toEqual([[first,1,false]]);
  expect(agenda(takeDownComment(updated,msg.id))).toEqual([]);
  expect(agenda(takeDownComment(backed,question.id))).toEqual([[first,1,false]]);
  const changed=await reviseLocalComment(updated,{sourceId:msg.id,version:1,targetId:a.id,intent:'追问'});
  expect(agenda(changed)).toEqual([[reaction,0,true]]);
});

it('keeps the opening agenda and the immediate predecessor in a bounded, chronological candidate set', async()=>{
  const {source,a,b}=await setup();
  const events=Array.from({length:80},(_,i)=>send('new'+i,'第 '+i+' 个临时问题','x'+i));
  const after=(await appendLocalComments(source,events,{literal:true})).data;
  let seen:string[]=[];
  setLocalCommentMatcher(async(_,items)=>{seen=items.map(r=>r.id);return undefined;});
  await previewLocalComment(after,send('last','周末操场开放太好了！'));
  expect(seen[0]).toBe(a.id);
  expect(seen[1]).toBe(b.id);
  expect(seen.at(-1)).toBe(after.messages.at(-1)!.id);
  expect(seen).toHaveLength(48);
  expect(new Set(seen).size).toBe(seen.length);
});

it('does not vote for a repeated statement or shared sign-off, and respects a direct reply', async()=>{
  const match=createCommentMatcher(async texts=>texts.map(()=>[1]),{
    labels:['赞同','其他'],bias:[9,0],w:[[0],[0]],grams:{},
  });
  const items=[
    {id:'original',role:'topic' as const,text:'周末开放操场，供附近居民运动。'},
    {id:'other',role:'topic' as const,text:'延长图书馆开放时间。个人观点。'},
    {id:'voter',role:'stance' as const,text:'我支持周末开放操场。晚上玩。',parentId:'original'},
    {id:'detail',role:'reply' as const,text:'操场南门还可以加一排储物柜。',parentId:'original'},
  ];
  expect(await match('我支持周末开放操场。个人观点。',items,{})).toMatchObject({intent:'赞同',targetId:'original'});
  expect(await match('储物柜怎么收费？',items,{})).toMatchObject({intent:'追问',targetId:'detail'});
  expect(await match('我同意',items,{replyToId:'voter'})).toMatchObject({intent:'赞同',targetId:'voter'});
  expect(await match('我也支持楼上',items,{})).toMatchObject({targetId:'detail'});
});

it.each(['赞同','反对','补充','追问'] as const)('projects model intent %s with its original source and one edge', async intent=>{
  const {data,a,msg}=await setup(intent);
  const expected=intent==='赞同'?'AGREE':intent==='反对'?'DISAGREE':'REFERENCE';
  const edge=data.relations[0];
  expect(data.relations).toHaveLength(1);
  expect(edge.relationType).toBe(expected);
  expect(parentOf(edge)).toBe(a.id);
  expect(edge.sourceMessageId).toBe(msg.id);
  expect(msg.content).toBe(reaction);
  expect(decisions(msg)[0].intent).toBe(intent);
  expect(graph(data).edges.find(e=>e.relationMessageId===edge.id)?.from.messageId).toBe(msg.id);
  if (expected==='REFERENCE') expect(edge.payload).toMatchObject({label:intent});
  else expect(tally(data)[a.id][intent==='赞同'?'agreeCount':'disagreeCount']).toBe(1);
});

it('corrects a bad stance to a follow-up, keeps all words, and retires the incorrect vote',async()=>{
  const {a,data,msg}=await setup('反对');
  expect(tally(data)[a.id].disagreeCount).toBe(1);
  const before=JSON.stringify(data);
  const line=send('002','我不是反对，我只是问夜班车有没有空调','abc');
  const result=await appendLocalComments(read(data),[line],opts);
  const updated=read(result.data);
  expect(result.revised).toBe(1);
  expect(JSON.stringify(data)).toBe(before);
  expect(updated.viewerUsername).toBe('主持人');
  const now=updated.messages.find(m=>m.id===msg.id)!;
  expect(now.content).toBe(msg.content);
  expect(decisions(now)).toMatchObject([{intent:'反对',counted:true},{intent:'追问',by:'clarification',counted:false}]);
  expect(updated.messages.some(m=>m.content===line.text)).toBe(true);
  expect(tally(updated)[a.id]?.disagreeCount??0).toBe(0);
  expect(active(updated).map(r=>r.payload)).toMatchObject([{label:'澄清'},{label:'追问'}]);
  expect(updated.messages.find(m=>m.id===data.relations[0].id)?.supersededBy).toBe(active(updated)[1].id);
  expect(graph(updated).edges.some(e=>e.relationMessageId===data.relations[0].id)).toBe(false);
  expect((await appendLocalComments(updated,[line],opts)).data).toBe(updated);
});

it('retargets a prior stance without creating another one and does not double count on replay',async()=>{
  const {a,b,data,msg}=await setup();
  const result=await appendLocalComments(data,[send('002','我指的是周末开放操场','abc'),send('003','周末场地真棒','abc')],opts);
  expect(result.revised).toBe(1);
  const after=read(result.data);
  expect(decisions(after.messages.find(m=>m.id===msg.id)!).at(-1)).toMatchObject({intent:'赞同',targetId:b.id,counted:true});
  expect(tally(after)[a.id]?.agreeCount??0).toBe(1);
  expect(tally(after)[b.id].agreeCount).toBe(1);
  expect(active(after).filter(r=>r.relationType==='AGREE')).toHaveLength(2);
  expect((await appendLocalComments(after,[send('001',reaction,'abc')],opts)).skipped).toBe(1);
});

it('previews a model revision and lets the host move, detach, restore and lock it, retaining downstream replies',async()=>{
  const {data,msg,b,a}=await setup();
  const {data:withReply}=await appendLocalComments(data,[send('002','我也支持','d','001')],opts);
  const child=active(withReply)[1];
  expect(parentOf(child)).toBe(msg.id);
  const edit=await suggestLocalRevision(withReply,msg.id,'我说的是开放操场');
  expect(edit).toMatchObject({targetId:b.id, intent:'赞同'});
  expect(tally(withReply)[a.id].agreeCount).toBe(1);
  const moved=read(await reviseLocalComment(withReply,edit!));
  expect(tally(moved)[a.id]?.agreeCount??0).toBe(0);
  expect(tally(moved)[b.id].agreeCount).toBe(1);
  expect(graph(moved).edges.some(e=>e.relationMessageId===child.id)).toBe(true);
  const detached=read(await reviseLocalComment(moved,{...edit!,targetId:'',intent:'独立发言',version:2}));
  expect(active(detached).map(r=>r.id)).toEqual([child.id]);
  expect(tally(detached)[b.id]?.agreeCount??0).toBe(0);
  expect(graph(detached).messages.find(m=>m.id===msg.id)?.content).toBe(msg.content);
  const undo=await reviseLocalComment(detached,{...edit!,version:3});
  expect(tally(undo)[b.id].agreeCount).toBe(1);
  expect((await appendLocalComments(undo,[send('003','我不是赞同，我是反对','abc')],opts)).revised).toBe(0);
  await expect(reviseLocalComment(undo,edit!)).rejects.toThrow('已更新');
  await expect(reviseLocalComment(undo,{...edit!,sourceId:a.id})).rejects.toThrow();
  await expect(reviseLocalComment(undo,{...edit!,targetId:msg.id,version:4})).rejects.toThrow();
  await expect(reviseLocalComment({...undo,meetingIntegrity:1},edit!)).rejects.toThrow();
});

it('does not allow another actor, anonymous sender or disabled correction to revise an earlier judgment',async()=>{
  const {data,msg}=await setup('反对');
  for(const [actor,enabled] of [['def',true],[undefined,true],['abc',false]] as const){
    const result=await appendLocalComments(data,[send('002','我不是反对，我只是问有没有空调',actor)],{...opts,allowClarifications:enabled});
    expect(result.revised).toBe(0);
    expect(decisions(result.data.messages.find(m=>m.id===msg.id)!)).toHaveLength(1);
    expect(active(result.data)[0].relationType).toBe('DISAGREE');
  }
  const stale=structuredClone(data);
  stale.messages.find(m=>m.id===msg.id)!.createdAt='2020-01-01T00:00:00.000Z';
  expect((await appendLocalComments(stale,[send('002','我只是问还有没有座位','abc')],opts)).revised).toBe(0);
});

it('keeps anonymous opinions, duplicates and opted-out stances as labelled references only',async()=>{
  const {a,data,source}=await setup();
  const lines=[send('002',reaction,'abc'),send('003',reaction)];
  const after=await appendLocalComments(data,lines,opts);
  expect(after.uncounted).toBe(2);
  expect(tally(after.data)[a.id].agreeCount).toBe(1);
  expect(active(after.data).slice(-2).map(r=>r.payload)).toMatchObject([{label:'赞同'},{label:'赞同'}]);
  expect((await appendLocalComments(source,lines,{...opts,countStances:false})).counted).toBe(0);
  expect(JSON.stringify(after.data)).not.toContain('"abc"');
  expect((await appendLocalComments(data,[send('a','赞同','abc','001')],opts)).counted).toBe(0);
});

it('prioritizes known platform reply ids, rejects bad ids and ignores unknown model output or missing models',async()=>{
  const {data,msg}=await setup();
  const line=send('002','我很认同','def','001');
  const after=await appendLocalComments(data,[line],opts);
  expect(parentOf(after.data.relations.at(-1)!)).toBe(msg.id);
  expect((await appendLocalComments(data,[send('003','同意','def','404')],opts)).data.relations).toHaveLength(1);
  expect(()=>parseCommentLines(['{"text":"收到","replyTo":123}'],1,true)).toThrow();
  setLocalCommentMatcher(async()=>({targetId:'made-up',intent:'赞同',basis:'context'}));
  expect((await appendLocalComments(data,[send('003','夜班车','x')],opts)).data.relations).toHaveLength(1);
  setLocalCommentMatcher(async()=>{throw Error('local backend unavailable')});
  const offline=await appendLocalComments(data,[send('004','夜班车不够','x'),line],opts);
  expect(offline.failed).toBe(true);
  expect(offline.data.messages.some(m=>m.content==='夜班车不够')).toBe(true);
  expect(offline.data.relations.at(-1)?.relationType).toBe('REPLY');
});

it('reads authorized mixed event packets as comments only, never saving profile fields',async()=>{
  const {source}=await setup();
  const raw = {msg_id:'source-event-id',msg_type:2,msg_type_str:'live_comment',sec_open_id:'opaque-actor',
    content:'夜班车特别好',nickname:'外部昵称测试',avatar_url:'https://example.invalid/profile'};
  const entries = parseCommentLines([JSON.stringify({type:'event',eventName:'OPEN_LIVE_DATA',params:{payload:[
    raw,{...raw,msg_id:'2',msg_type:1,msg_type_str:'live_like'},{...raw,msg_id:'3',msg_type:3,msg_type_str:'live_gift'},
    {...raw,msg_id:'4',status:'pending'},{...raw,msg_id:'5',visible:false},{...raw,msg_id:'6',approved:false},
    {...raw,msg_id:'7',msg_type_str:'live_follow'}, {...raw,msg_id:'8',msg_type:1},
  ]}})],1,true);
  expect(entries).toEqual([{id:'id:source-event-id',actor:'opaque-actor',text:'夜班车特别好',literal:true}]);
  const {data} = await appendLocalComments(source,entries,opts);
  expect(JSON.stringify(data)).not.toMatch(/source-event-id|opaque-actor|外部昵称测试|example\.invalid/);
  expect(active(data)).toHaveLength(1);
  expect((await appendLocalComments(read(data),parseCommentLines([JSON.stringify(raw)],4,true),opts)).added).toBe(0);
  expect(parseCommentLines(['{"type":"like","text":"同意"}','{"visible":false,"text":"隐藏"}'],1,true)).toEqual([]);
  expect(()=>parseCommentLines(['{"type":"remove"}'],1,true)).toThrow();
});

it('applies keyed removals before display, masks after display and does not let a replay revive a removed vote',async()=>{
  const {source,data,a,msg}=await setup();
  const removal=parseCommentLines(['{"type":"remove","id":"001"}'],1,true)[0];
  const entry=send('001',reaction,'abc');
  for(const batch of [[removal,entry],[entry,removal]]) {
    const result=await appendLocalComments(source,batch,opts);
    expect(result.data).toBe(source);
  }
  const removed=await appendLocalComments(data,[removal],opts);
  expect(removed.removed).toBe(1);
  expect(removed.added).toBe(0);
  const restored=read(removed.data);
  expect(tally(restored)[a.id]?.agreeCount??0).toBe(0);
  expect(JSON.stringify(restored)).not.toContain(reaction);
  expect(JSON.stringify(data)).toContain(reaction);
  expect(decisions(restored.messages.find(m=>m.id===msg.id)!)).toEqual([]);
  expect((await appendLocalComments(restored,[entry],opts)).data).toBe(restored);
  expect((await appendLocalComments(restored,[removal],opts)).data).toBe(restored);
  expect(takeDownComment(data,a.id)).toBe(data);
  expect(takeDownComment({...data,meetingIntegrity:1},msg.id).messages).toBe(data.messages);
  const withheld=new Set<string>();
  await appendLocalComments(source,[removal],{...opts,withdrawn:withheld});
  expect((await appendLocalComments(source,[entry],{...opts,withdrawn:withheld})).added).toBe(0);
});

it('never interprets viewer text as a removal and drops votes on a removed target',async()=>{
  const {data,msg}=await setup();
  const {data:next}=await appendLocalComments(data,[send('002','{"type":"remove","id":"001"}','p','001')],opts);
  expect(tally(next)[msg.id].agreeCount).toBe(1);
  const result=read(takeDownComment(next,msg.id));
  expect(tally(result)[msg.id]?.agreeCount??0).toBe(0);
  expect(active(result)).toHaveLength(0);
  expect(decisions(result.messages.find(m=>m.content?.includes('"remove"'))!).at(-1)?.intent).toBe('独立发言');
});

it('keeps the queue outside the document and preserves literal text when the presenter places it without a model',async()=>{
  const {source,a}=await setup();
  const initial=JSON.stringify(source);
  let calls=0;
  setLocalCommentMatcher(async()=>{calls++; throw Error('no model should be loaded');});
  const raw = send('xyz','反对 1','first-visitor');
  const pending=await pendingComments(source,[raw,raw]);
  expect(pending).toHaveLength(1);
  expect(JSON.stringify(source)).toBe(initial);
  const standalone=await appendLocalComments(source,pending,{placement:{intent:'独立发言',targetId:''},matchTopics:true});
  expect(standalone.data.messages.at(-1)?.content).toBe('反对 1');
  expect(standalone.data.relations).toHaveLength(0);
  expect(decisions(standalone.data.messages.at(-1)!)[0]).toMatchObject({intent:'独立发言',by:'host'});
  expect(await pendingComments(read(standalone.data),[raw])).toEqual([]);
  const next=await appendLocalComments(source,pending,{placement:{intent:'追问',targetId:a.id},matchTopics:true});
  expect(next.data.relations[0].payload).toMatchObject({label:'追问'});
  expect(parentOf(next.data.relations[0])).toBe(a.id);
  await expect(appendLocalComments(source,pending,{placement:{intent:'追问',targetId:'missing'}})).rejects.toThrow();
  expect(calls).toBe(0);
});

it('suggestions are read only until confirmed and cannot override the host selection',async()=>{
  const {data,a,b}=await setup('补充');
  const before=JSON.stringify(data);
  const line=send('proposed','我再说一个细节','new-person');
  expect(await previewLocalComment(data,line)).toMatchObject({intent:'补充',targetId:a.id});
  expect(JSON.stringify(data)).toBe(before);
  const chosen=await appendLocalComments(data,[line],{placement:{intent:'反对',targetId:b.id}});
  expect(tally(chosen.data)[b.id].disagreeCount).toBe(1);
  const replay=await appendLocalComments(read(chosen.data),[send('after','我只是问能不能退费','new-person')],opts);
  expect(replay.revised).toBe(0);
  expect(tally(replay.data)[b.id].disagreeCount).toBe(1);
});
