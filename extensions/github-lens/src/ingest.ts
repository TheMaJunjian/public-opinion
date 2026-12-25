import type {Json} from '@gonglun/core'
import type {ExportData} from '../../../frontend/src/api/client'
import {createLocalMessageFile} from '../../../frontend/src/utils/localMessageFile'
import {LocalDiscussion} from '../../../frontend/src/utils/localDiscussion'
import {imported,isPlainLocalFile,parentOf} from '../../../frontend/src/utils/localCommentReview'
import type {CommentLine,SourceCandidate} from '../../../frontend/src/utils/localCommentFeed'
import {sourceMessagePartId} from '../../../frontend/src/utils/publicPostSource'
import {hash} from '../helper/graph.mjs'
import {readBatch, type SourceBatch, type SourceMessage} from './inputs'

/** Only built-in page readers supply this binding. It preserves the existing
 * public document IDs, source navigation and verified reading evidence. */
export type PageBinding = {
  partId: string
  records: Map<string, {id: string; metadata: Json}>
  readings: {from: string; to: string; label: string; topicReply: boolean}[]
}
type Edge = {from: string; to: string; kind: 'reply'|'quote'|'reading'; label?: string}
export type IngestResult = {
  data: ExportData
  added: number
  linked: number
  unchanged: number
  conflicts: number
  pending: number
}

export function blankDiscussion(title: string) {
  const data = createLocalMessageFile()
  data.scope.title = title
  data.view = {username:'记录者', mode:'graph', messageFilter:{hideJoin:true,hideSettlement:true},
    homeFilter:null,cleanFilters:[],classificationId:null,discussion:{mode:'discussion',collapsed:[]}}
  return data
}

function checkReplies(parents: Map<string, string>) {
  const done = new Set<string>()
  for (const key of parents.keys()) {
    let current: string | undefined = key
    const path = new Set<string>()
    while (current && !done.has(current)) {
      if (path.has(current)) throw Error('回复关系形成了循环，请核对来源编号。')
      path.add(current)
      current = parents.get(current)
    }
    for (const id of path) done.add(id)
  }
}

const recordId = async (source:string, id:string, page?:PageBinding) => {
  if (!page) return 'gs:' + await hash(JSON.stringify(['gonglun-source-1',source,id]))
  const record = page.records.get(id)
  if (!record) throw Error('原帖没有对应的发言，已停止合并。')
  return record.id
}
function provenance(source:string,p:SourceMessage,page?:PageBinding):SourceCandidate['origin'] {
  return {id:page?.partId ?? sourceMessagePartId,type:'data',value:page?.records.get(p.id)?.metadata ?? {
    source, anchor:p.id, author:p.author ?? '', time:p.time ?? '', replyTo:p.replyTo ?? null, quotes:p.quotes ?? [],
  }}
}

/** A suggested reply target is not a vote or a command. The host can
 * override it, skip this message or close the entire ephemeral queue. */
export async function candidates(input:SourceBatch,page?:PageBinding):Promise<CommentLine[]> {
  const {source,messages}=page ? input : readBatch(input)
  return Promise.all(messages.map(async p=>{
    const id=await recordId(source,p.id,page)
    return {id:'source:'+id,text:p.text,literal:true as const,candidate:{
      recordId:id,origin:provenance(source,p,page),time:p.time,
      parentId:p.replyTo?await recordId(source,p.replyTo,page):undefined,
    }}
  }))
}

/** A full reread is just another batch. Only the original source key can
 * resolve a link. A missing, edited or superseded target is never guessed.
 * Existing rows are never rewritten, even when they carry a local correction. */
export async function ingest(current: ExportData, input: SourceBatch, page?: PageBinding): Promise<IngestResult> {
  if (!isPlainLocalFile(current)) throw Error('只能接入普通本地讨论。')
  const batch = page ? input : readBatch(input)
  const { source, messages } = batch
  const partId = page?.partId ?? sourceMessagePartId
  const known = new Map<string, {id: string; text: string; author: string; replyTo?: string | null}>()
  const incoming = new Set(messages.map(p => p.id))
  const occupied = new Map(current.messages.map(m => [m.id,m]))
  const blocked = new Set<string>()
  const moderated = new Set<string>()
  const parents = new Map<string,string>(), edges: Edge[] = []
  const readings = new Map(page?.readings.map(r => [r.from,r]))
  const refs = (p: SourceMessage) => {
    if (p.replyTo) {
      parents.set(p.id, p.replyTo)
      edges.push({from:p.id, to:p.replyTo, kind:'reply'})
    }
    for (const to of p.quotes ?? []) edges.push({from:p.id, to, kind:'quote', label:'原文引用'})
    const r = readings.get(p.id)
    if (r) edges.push({...r, kind:r.topicReply ? 'reply' : 'reading'})
  }
  for (const m of current.messages) {
    if (m.kind !== 'TEXT') continue
    const part = m.parts?.find(p => p.id === partId)
    if (!part || part.type !== 'data' || !part.value || typeof part.value !== 'object' || Array.isArray(part.value)) continue
    const meta = part.value
    if (meta.source !== source || typeof meta.anchor !== 'string') continue
    const id = meta.anchor
    if (known.has(id) || m.supersededBy || (!page && !/^gs:[0-9a-f]{64}$/.test(m.id))) blocked.add(id)
    const replyTo = typeof meta.replyTo === 'string' ? meta.replyTo : meta.replyTo === null ? null : undefined
    known.set(id, {id:m.id, text:m.content ?? '', author:typeof meta.author === 'string' ? meta.author : '', replyTo})
    if (imported(m)) {moderated.add(id);continue}
    // An adapter can deliver replies before their targets. Keep the source
    // IDs on the text row so a later batch or a reopened draft can finish it.
    if (!page) refs({id, text:'', replyTo:typeof meta.replyTo === 'string' ? meta.replyTo : undefined,
      quotes:Array.isArray(meta.quotes) ? meta.quotes.slice(0,32).filter((v):v is string => typeof v === 'string') : []})
  }

  const additions = new Map<string,SourceMessage>()
  const stableIds = await Promise.all(messages.map(m => known.has(m.id) ? '' : recordId(source,m.id,page)))
  let unchanged = 0, pending = 0, linked = 0
  for (const [i,p] of messages.entries()) {
    const saved = known.get(p.id)
    if (saved) {
      if (saved.text !== p.text || saved.author !== (p.author ?? '') || blocked.has(p.id) ||
          saved.replyTo !== undefined && saved.replyTo !== (p.replyTo ?? null) && !moderated.has(p.id)) {
        blocked.add(p.id)
        continue
      }
      unchanged++
      if (page && !moderated.has(p.id)) refs(p)
      continue
    }
    const finalId = stableIds[i]
    const existing = occupied.get(finalId)
    if (existing && imported(existing)?.withdrawn) {unchanged++;continue}
    if (!finalId || existing || additions.has(finalId)) throw Error('来源编号与现有消息冲突，已停止合并。')
    known.set(p.id, {id:finalId,text:p.text,author:p.author ?? ''})
    additions.set(finalId,p)
    refs(p)
  }
  checkReplies(parents)
  // Older public workbooks may use a different relation ID. Resolve
  // those by their native endpoints so refreshing keeps the original link.
  const replies = new Map<string,string>()
  const seen = new Set<string>()
  for (const row of current.relations) {
    const target = parentOf(row)
    if (!target || row.supersededBy || !row.sourceMessageId) continue
    if (row.relationType === 'REPLY') replies.set(row.sourceMessageId, target)
    const payload = row.payload
    if (row.relationType === 'REFERENCE' && payload && typeof payload === 'object' &&
        'label' in payload && payload.label === '原文引用')
      seen.add(row.sourceMessageId + ':quote:' + target.slice(3))
  }
  // Avoid constructing a transaction (and re-indexing a long document) on
  // the common no-change poll.
  let tx:LocalDiscussion|undefined
  const transaction = () => tx ??= new LocalDiscussion(current,'原站')
  for(const [id,p] of additions) await transaction().createMessage('root',{content:p.text},id)
  for (const {from,to,kind,label} of edges) {
    const a = known.get(from), b = known.get(to)
    if (!a || !b) { pending++; continue }
    if (a.id === b.id) throw Error('来源不能把消息指向自身。')
    const finalId = a.id + ':' + kind + ':' + b.id.slice(3)
    if (occupied.has(finalId) || seen.has(finalId)) continue
    if (kind==='reply' && replies.has(a.id)) {
      if (replies.get(a.id)!==b.id) { blocked.add(from); pending++ }
      continue
    }
    // A previous poll may have deferred the link because one endpoint
    // changed. An unrelated increment cannot confirm those two older rows.
    if (blocked.has(from) || blocked.has(to) ||
        (!additions.has(a.id) && !additions.has(b.id) && !(incoming.has(from) && incoming.has(to)))) {
      pending++
      continue
    }
    await transaction().createRelation('root', {
      relationType:kind === 'reply' ? 'REPLY' : 'REFERENCE',
      sourceMessageId:a.id,
      targetRefs:[{kind:'message',messageId:b.id}],
      payload:kind === 'reply' ? label ? {note:label} : {} : {label}
    },finalId)
    seen.add(finalId)
    linked++
  }
  let data = current
  if (tx) await tx.commit(async next => {
    const rows = next.messages.slice(current.messages.length)
    for (const row of rows) {
      const added = additions.get(row.id)
      if (!added) continue
      const time = added.time
      if (time && Number.isFinite(Date.parse(time))) row.createdAt = new Date(time).toISOString()
      row.parts!.push(provenance(source,added,page))
    }
    data = {...next, viewerUsername:current.viewerUsername, view:current.view}
  })
  return {data,added:additions.size,linked,unchanged,conflicts:blocked.size,pending}
}
