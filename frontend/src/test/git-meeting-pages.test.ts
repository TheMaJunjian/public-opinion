import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MeetingEntry } from '@gonglun/core';
import type { ExportData } from '../api/client';
import { createLocalMessageFile } from '../utils/localMessageFile';
import { appendedMeetingDelta, createMeetingStart, exportMeetingDelta, reconcileMeetingRecords } from '../utils/meetingExchange';
import { LocalDiscussion } from '../utils/localDiscussion';
import { archiveToWorkbenchSnapshot, projectCompleteMeeting, projectWorkbenchSnapshot } from '../utils/workbenchProjection';
import { ArchiveConflictError, forgetCloudMeetingArchives, getExportCacheReference, loadReferencedExport,
  openFolderMeetingExport, saveLastExportPersistent, withArchiveStore } from '../utils/exportViewerCache';

beforeEach(async () => {
  vi.stubGlobal('crypto',(await vi.importActual<{webcrypto:Crypto}>('node:crypto')).webcrypto);
  vi.stubGlobal('indexedDB',new IDBFactory());
});
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear();});
const source={repository:'https://github.com/org/room',issue:7};
const speakerId='local:user:30fe0023-71ce-43ca-a2ad-7c423252bd56';
function text(i:number):MeetingEntry {
  return {id:'local:'+crypto.randomUUID(),speakerId,speaker:'发言人',at:new Date(Date.UTC(2026,1,1)+i*1000).toISOString(),type:'text',text:'记录 '+i};
}

it('only rewrites the last changed Git page and keeps revision checks, reopen and logout atomic',async()=>{
  const start=await createMeetingStart(createLocalMessageFile());
  const initial=await openFolderMeetingExport(start,source);
  const reference=getExportCacheReference(initial)!;
  const first=reconcileMeetingRecords(initial,{entries:Array.from({length:350},(_,i)=>text(i))}).data;
  await saveLastExportPersistent(first,initial);
  const snapshot=await loadReferencedExport(reference) as ExportData;
  expect(snapshot).toEqual(first);
  const write=vi.spyOn(IDBObjectStore.prototype,'put');
  const second=reconcileMeetingRecords(first,{entries:[text(351)]}).data;
  expect(second.messages[0]).toBe(first.messages[0]);
  expect(second.messages.at(-1)?.sequence).toBe(351);
  await saveLastExportPersistent(second,first);
  const pages=write.mock.calls.filter(([,key])=>String(key).startsWith('__git_page__'));
  expect(pages).toHaveLength(1);
  expect(pages[0][0]).toHaveLength(95);
  expect(pages[0][1]).toContain(':messages:2');
  await expect(saveLastExportPersistent({...snapshot,viewerUsername:'late'},snapshot)).rejects.toBeInstanceOf(ArchiveConflictError);
  expect(await openFolderMeetingExport(start,source)).toEqual(second);
  const shrunk=reconcileMeetingRecords(second,{entries:[text(353)]},second).data;
  await saveLastExportPersistent(shrunk,second);
  expect(await loadReferencedExport(reference)).toEqual(shrunk);
  const keys=async()=>(await withArchiveStore('readonly',store=>store.getAllKeys())).filter(k=>String(k).startsWith('__git_page__'));
  expect(await keys()).toHaveLength(2);
  await forgetCloudMeetingArchives();
  expect(await keys()).toHaveLength(0);
  await expect(loadReferencedExport(reference)).rejects.toThrow();
});

it('never restores a partial page set as a complete discussion',async()=>{
  const start=await createMeetingStart(createLocalMessageFile());
  const initial=await openFolderMeetingExport(start,source);
  const reference=getExportCacheReference(initial)!;
  const first=reconcileMeetingRecords(initial,{entries:Array.from({length:150},(_,i)=>text(i))}).data;
  await saveLastExportPersistent(first,initial);
  await withArchiveStore('readwrite',store=>store.delete('__git_page__:'+reference.viewCacheId+':messages:1'));
  await expect(loadReferencedExport(reference)).rejects.toBeDefined();
  await expect(openFolderMeetingExport(start,source)).rejects.toBeDefined();
});

it('exports just new Git draft entries, checks their identity and rejects duplicate IDs',async()=>{
  const initial=await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()),source);
  const base=reconcileMeetingRecords(initial,{entries:[text(1),text(2)]}).data;
  const editor=new LocalDiscussion(base,{id:speakerId,username:'发言人',createdAt:''});
  const message=await editor.createMessage('root',{content:'追加的消息'});
  await editor.createRelation('root',{relationType:'REPLY',sourceMessageId:message.id,
    targetRefs:[{kind:'message',messageId:base.messages[0].id}]});
  await editor.commit(async draft=>{
    const delta=await appendedMeetingDelta(draft,base);
    const full=await exportMeetingDelta(draft);
    expect(delta).toEqual({...full,entries:full.entries.slice(2)});
    expect(await appendedMeetingDelta(structuredClone(draft),base)).toBeUndefined();
    const changed={...draft,meeting:{...draft.meeting!,baseHash:'a'.repeat(64)}};
    expect(await appendedMeetingDelta(changed,base)).toBeUndefined();
    const conflict={...draft,messages:[...base.messages,{...draft.messages[2],id:base.messages[1].id}],relations:base.relations};
    await expect(appendedMeetingDelta(conflict,base)).rejects.toThrow('编号重复');
  });
});

it('preserves full reconciliation semantics on native replies, late entries and duplicates',async()=>{
  const initial=await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()),source);
  const target=text(1), sourceText=text(4);
  const reply:MeetingEntry={id:'local:'+crypto.randomUUID(),speakerId,speaker:'发言人',at:text(5).at,
    type:'reply',source:sourceText.id,targets:[target.id]};
  const first=reconcileMeetingRecords(initial,{entries:[target]}).data;
  const priorView=projectCompleteMeeting(first);
  const second=reconcileMeetingRecords(first,{entries:[reply,sourceText]}).data;
  const view=projectCompleteMeeting(second);
  expect(view.projected.messages[0]).toBe(priorView.projected.messages[0]);
  expect(view.snapshot).toEqual(archiveToWorkbenchSnapshot(second));
  expect(view.projected).toEqual(projectWorkbenchSnapshot(view.snapshot));
  const full=reconcileMeetingRecords(structuredClone(first),{entries:[reply,sourceText]}).data;
  expect(second).toEqual(full);
  expect(second.messages[0]).toBe(first.messages[0]);
  expect(reconcileMeetingRecords(second,{entries:[reply]}).added).toBe(0);
  const old=text(2);
  const edited=reconcileMeetingRecords(second,{entries:[old]}).data;
  expect(edited.messages.map(m=>m.id)).toEqual([target.id,old.id,sourceText.id,reply.id]);
  expect(reconcileMeetingRecords(edited,{entries:[{...text(6),speaker:'新名称'}]}).data.users?.[0].username).toBe('新名称');
});
