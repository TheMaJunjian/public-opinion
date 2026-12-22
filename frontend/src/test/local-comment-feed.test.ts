import { afterEach, expect, it, vi } from 'vitest';
import { createLocalMessageFile } from '../utils/localMessageFile';
import { appendLocalComments, parseCommentLines, setLocalCommentMatcher } from '../utils/localCommentFeed';
import { takeDownComment } from '../utils/localCommentReview';
import { readCommentChunk } from '../hooks/useLocalCommentFeed';
import { validateExportForViewing } from '../utils/exportArchive';
import { archiveToWorkbenchSnapshot } from '../utils/workbenchProjection';
import { convertMessagesToDemoModel, isCardMessage } from '../utils/modelBridge';
import { layoutDiscussion } from '../utils/discussionLayout';
import type { DemoEdge } from '../utils/modelBridge';
import { LocalDiscussion } from '../utils/localDiscussion';
import { createMeetingStart } from '../utils/meetingExchange';

const lines = (...items: string[]) => parseCommentLines(items, 1, false);
const file = (text: string) => new File([text], '弹幕.txt');
afterEach(() => setLocalCommentMatcher());

it('uses native file messages and relations with local actors and restores the host', async () => {
  const source = createLocalMessageFile();
  const batch = lines('nick1|提案 开放单手辅助', 'nick2|追问 1 自动拾取吗？',
    'nick2|赞同 1', 'nick2|赞同 1', 'nick2|反对 1', 'nick3|反对 1', 'nick4|想听 1', '赞同 1', 'nick5|赞同 9');
  const {data, skipped, uncounted} = await appendLocalComments(source, batch);
  expect(source.messages).toHaveLength(0);
  expect(data.viewerUsername).toBe('记录者');
  expect(skipped).toBe(2);
  expect(uncounted).toBe(2);
  expect(data.relations.map(r => r.relationType)).toEqual(['REFERENCE','AGREE','DISAGREE','REPLY','REPLY']);
  expect(data.relations[0].payload).toMatchObject({label:'追问'});
  expect(data.messages[1].content).toBe('自动拾取吗？');
  expect(data.relations[0].sourceMessageId).toBe(data.messages[1].id);
  for (const relation of data.relations) expect(relation.targetRefs).toMatchObject([{messageId:data.messages[0].id}]);
  expect(data.relations[0].authorId).toBe(data.relations[1].authorId);
  expect(JSON.stringify(data)).not.toContain('nick');
  const reopened = validateExportForViewing(JSON.parse(JSON.stringify(data))).data;
  const draft = new LocalDiscussion(reopened, '主播');
  const text = await draft.createMessage('root',{content:'只辅助拾取'});
  await draft.createRelation('root',{relationType:'REPLY',sourceMessageId:text.id,targetRefs:[{kind:'message',messageId:data.messages[0].id}]});
  await draft.commit(async saved => {
    const replay = await appendLocalComments(saved, batch);
    expect(replay.data).toBe(saved);
    const again = await appendLocalComments(saved, [{actor:'nick2',id:'late',text:'赞同 1'},{actor:'nick6',id:'new',text:'赞同 1'}]);
    expect(again.added).toBe(1);
    expect(again.data.viewerUsername).toBe('主播');
    expect(again.data.relations.filter(r=>r.relationType==='AGREE')).toHaveLength(2);
    expect(again.data.messages.find(m=>m.id===text.id)?.author).toBe('主播');
  });
});

it('stores the audience’s words separately from native custom references in both the file and graph',async()=>{
  const input=lines('a | 提案 单手模式','b | 异议 1 放塔要由我来。','c | 补充 1 可以只拾取。','d | 追问 1 能关掉吗？','e | 回复 1 可以。');
  const {data}=await appendLocalComments(createLocalMessageFile(),input);
  const saved=validateExportForViewing(JSON.parse(JSON.stringify(data))).data;
  const words=saved.messages.filter(row=>row.kind==='TEXT');
  expect(words.map(row=>row.content)).toEqual(['01 · 单手模式','放塔要由我来。','可以只拾取。','能关掉吗？','可以。']);
  expect(saved.relations.map(row=>row.relationType)).toEqual(['REFERENCE','REFERENCE','REFERENCE','REPLY']);
  const snapshot=archiveToWorkbenchSnapshot(saved);
  const graph=convertMessagesToDemoModel(snapshot.messages,snapshot.relations);
  expect(graph.edges).toHaveLength(4);
  for (const [i,label] of ['异议','补充','追问'].entries()) {
    const row=saved.relations[i], record=saved.messages.find(m=>m.id===row.id)!;
    expect(row.payload).toMatchObject({label});
    expect(row.sourceMessageId).toBe(words[i+1].id);
    expect(row.targetRefs).toMatchObject([{messageId:words[0].id}]);
    expect(record.parts).toContainEqual(expect.objectContaining({type:'display',layout:'relation'}));
    expect(isCardMessage(graph.messages.find(m=>m.id===row.id))).toBe(false);
    expect(graph.edges.find(e=>e.relationMessageId===row.id)).toMatchObject({
      relationType:'reference',relationLabel:label,from:{messageId:words[i+1].id},to:{messageId:words[0].id},
    });
  }
  expect((await appendLocalComments(saved,input)).added).toBe(0);
});

it('does not reinterpret user-authored prefixes or invent missing targets',async()=>{
  const {data,uncounted}=await appendLocalComments(createLocalMessageFile(),lines(
    '提案 测试','异议 1 【原话】这段要留下。','追问 88 原消息不在这里。'));
  expect(data.messages[1].content).toBe('【原话】这段要留下。');
  expect(data.relations).toHaveLength(1);
  expect(uncounted).toBe(1);
  expect(data.messages.at(-1)?.content).toContain('追问 88 原消息不在这里。');
});

it('never assigns a withdrawn proposal number to a new topic or counts late votes for it', async () => {
  const {data} = await appendLocalComments(createLocalMessageFile(), lines('a|提案 早班', 'b|提案 午班'));
  const removed = takeDownComment(data, data.messages[1].id);
  const reopened = validateExportForViewing(JSON.parse(JSON.stringify(removed))).data;
  const next = await appendLocalComments(reopened, lines('c|提案 晚班', 'd|赞同 2', 'e|反对 3'));
  expect(next.data.messages[2].content).toBe('03 · 晚班');
  expect(next.uncounted).toBe(1);
  expect(next.data.relations.map(row=>row.relationType)).toEqual(['DISAGREE']);
  expect(next.data.relations[0].targetRefs).toMatchObject([{messageId:next.data.messages[2].id}]);
});

it('keeps a topical match separate from an inferred opinion', async () => {
  const matcher=vi.fn(async(_text:string, candidates:readonly {id:string}[])=>({
    targetId:candidates[0].id,intent:'模型关联' as const,basis:'context' as const,
  }));
  setLocalCommentMatcher(matcher);
  const result=await appendLocalComments(createLocalMessageFile(),lines('提案 首领必须手动','首领应该自动打','赞同 2'),{matchTopics:true});
  expect(result.linked).toBe(1);
  expect(result.data.relations.map(r=>r.relationType)).toEqual(['REFERENCE']);
  expect(result.data.messages[1].content).toBe('首领应该自动打');
  expect(result.data.relations[0].payload).toMatchObject({label:'模型关联'});
  expect(matcher).toHaveBeenCalledTimes(1);
});

it('keeps explicitly identified events idempotent and discards likes and gifts', async () => {
  const raw = ['{"type":"like","text":"赞同 1"}','{"type":"gift","count":1000}','{"type":"comment","id":"x","text":"提案 先试一天"}'];
  const items = parseCommentLines(raw,1,true);
  expect(items).toHaveLength(1);
  const {data} = await appendLocalComments(createLocalMessageFile(), items);
  expect((await appendLocalComments(data,parseCommentLines(raw,8,true))).added).toBe(0);
  expect(()=>parseCommentLines(['{}'],32,true)).toThrow('32');
  expect(()=>parseCommentLines(['{'],5,true)).toThrow('5');
  expect(()=>parseCommentLines(['{"text":42}'],2,true)).toThrow('2');
});

it('aborts an unfinished model batch without writing a partial native message',async()=>{
  const source=createLocalMessageFile(),controller=new AbortController();
  setLocalCommentMatcher(async()=>{controller.abort();return undefined});
  await expect(appendLocalComments(source,lines('提案 自动战斗','同一件事的讨论'),{
    signal: controller.signal,matchTopics:true})).rejects.toMatchObject({name:'AbortError'});
  expect(source.messages).toHaveLength(0);
});

it('refuses shared meetings and verified archives',async()=>{
  const start=await createMeetingStart(createLocalMessageFile());
  await expect(appendLocalComments(start,lines('评论'))).rejects.toThrow('普通本地');
  await expect(appendLocalComments({...createLocalMessageFile(),format:'gonglun-2'},lines('评论'))).rejects.toThrow('普通本地');
});

it('reads only complete lines, handles CRLF, checks truncation, and bounds each poll',async()=>{
  const a = (await readCommentChunk(file('提案 甲\r\n观众|追'),0,new Uint8Array(),1))!;
  expect(a.entries.map(x=>x.text)).toEqual(['提案 甲']);
  expect(await readCommentChunk(file('提案 甲\r\n观众|追'),a.offset,a.guard,a.line)).toBeUndefined();
  const b = (await readCommentChunk(file('提案 甲\r\n观众|追问 1 有什么条件？\n'),a.offset,a.guard,a.line))!;
  expect(b.entries).toMatchObject([{actor:'观众',text:'追问 1 有什么条件？'}]);
  await expect(readCommentChunk(file(''),b.offset,b.guard,b.line)).rejects.toThrow('截断');
  await expect(readCommentChunk(file('提案 乙\r\n不同内容\n'),a.offset,a.guard,a.line)).rejects.toThrow('覆盖');
  expect((await readCommentChunk(file('a\n'.repeat(70)),0,new Uint8Array(),1))?.entries).toHaveLength(40);
});

it('keeps ordinary chat verbatim and never interprets pasted punctuation as a voting identity', async()=>{
  expect(parseCommentLines(['小李 | 同意'],1,false,false)).toEqual([{id:'line:1:小李 | 同意',text:'小李 | 同意'}]);
  const comments=['提案 支持图书馆延时','赞同 1','追问 1 要不要收费？'];
  const packets=comments.map((content,i)=>JSON.stringify({msg_id:'msg-'+i,msg_type:2,sec_open_id:'actor-'+i,content}));
  const {data}=await appendLocalComments(createLocalMessageFile(),parseCommentLines(packets,1,true));
  expect(data.messages.map(m=>m.content)).toEqual(comments);
  expect(data.relations).toHaveLength(0);
  const ordinary=await appendLocalComments(createLocalMessageFile(),lines('a|提案 加场','b|赞同 1'),{literal:true});
  expect(ordinary.data.messages.map(m=>m.content)).toEqual(['提案 加场','赞同 1']);
  const noCount=await appendLocalComments(createLocalMessageFile(),lines('a|提案 加场','b|赞同 1'),{countStances:false});
  expect(noCount.data.relations.map(r=>r.relationType)).toEqual(['REPLY']);
  expect(noCount.uncounted).toBe(1);
  const self=await appendLocalComments(createLocalMessageFile(),lines('a|提案 加场','a|赞同 1'));
  expect(self.data.relations.map(r=>r.relationType)).toEqual(['REPLY']);
  expect(self.uncounted).toBe(1);
});

it('bounds bursts by event count, leaves an oversized packet unread and resumes without losing it',async()=>{
  const packet=(id:string,size:number)=>JSON.stringify({payload:Array.from({length:size},(_,i)=>({
    msg_id:id+i,msg_type:2,content:'第 '+i+' 句',
  }))})+'\n';
  const stream=new File([packet('a',110),packet('b',90),'{"type":"remove","id":"a1"}\n',packet('c',1)],'burst.jsonl');
  const a=(await readCommentChunk(stream,0,new Uint8Array(),1,200))!;
  expect(a.entries).toHaveLength(110);
  const paused=(await readCommentChunk(stream,a.offset,a.guard,a.line,89))!;
  expect(paused).toMatchObject({offset:a.offset,line:a.line,paused:true,entries:[]});
  const b=(await readCommentChunk(stream,paused.offset,paused.guard,paused.line,90))!;
  expect(b.entries).toHaveLength(91);
  expect(b.entries[0].id).toBe('id:b0');
  expect(b.entries.at(-1)?.action).toBe('remove');
  const c=(await readCommentChunk(stream,b.offset,b.guard,b.line,1))!;
  expect(c.entries.map(e=>e.id)).toEqual(['id:c0']);
  expect(c.offset).toBe(stream.size);
});

it('orders only peer branches, keeping ownership and chronological ties intact',()=>{
  const items=['a','b','c','a1','a2','aa'].map((id,sequence)=>({id,sequence,width:180,height:100}));
  const edges:DemoEdge[]=[['a1','a'],['a2','a'],['aa','a2']].map(([from,to])=>({
    id:from+'r',relationMessageId:from+'r',relationType:'reply',relationLabel:'回复',
    from:{messageId:from,selection:{kind:'whole'}},to:{messageId:to,selection:{kind:'whole'}},
  }));
  const normal=layoutDiscussion(items,edges);
  const ranked=layoutDiscussion(items,edges,{localAgreeCounts:new Map([['b',3],['c',3],['a2',9],['aa',14]])});
  expect(normal.order).toEqual(['a','a1','a2','aa','b','c']);
  expect(ranked.order).toEqual(['b','c','a','a2','aa','a1']);
  expect(ranked.parent).toEqual(normal.parent);
  expect(layoutDiscussion(items,edges).order).toEqual(normal.order);
});
