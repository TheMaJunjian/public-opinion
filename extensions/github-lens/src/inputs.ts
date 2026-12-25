/** The public adapter contract. A snapshot and an incremental batch have the
 * same shape. IDs are opaque within one conversation, never Gonglun commands. */
export interface SourceMessage {
  id: string
  text: string
  author?: string
  time?: string
  replyTo?: string
  quotes?: string[]
}
export interface SourceBatch {
  source: string
  title?: string
  messages: SourceMessage[]
}

export const sourceLimits = { rows: 2000, characters: 4500000, bytes: 16 * 1024 * 1024 }
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const label = (v: unknown, max: number): v is string =>
  typeof v === 'string' && !!v.trim() && v === v.trim() && v.length <= max && !/[\p{Cc}\p{Cf}]/u.test(v)
const identifier = (v: unknown) => Number.isSafeInteger(v) ? String(v) : label(v, 200) ? v : undefined

/** Copy only the data fields. Do not forward links, host capabilities,
 * account IDs, model output, file handles or relation commands from a file. */
export function readBatch(value: unknown): SourceBatch {
  if (!record(value) || !label(value.source, 300) || !Array.isArray(value.messages))
    throw Error('需要一个来源编号 source 和发言列表 messages。')
  const { source, title, messages } = value
  if (title !== undefined && !label(title, 300)) throw Error('标题应为 1 到 300 个字符的单行文字。')
  if (!messages.length || messages.length > sourceLimits.rows) throw Error('每批需要 1 到 2,000 条发言。')
  let chars = 0
  const seen = new Map<string, SourceMessage>()
  for (const [i, p] of messages.entries()) {
    const bad = (detail: string) => Error('第 ' + (i + 1) + ' 条发言' + detail)
    if (!record(p) || (p.source !== undefined && p.source !== source)) throw bad('与当前来源不匹配。')
    const id = identifier(p.id), text = p.text, author = p.author, time = p.time
    if (!id) throw bad('缺少稳定的 id，请用非空字符串或安全整数。')
    if (typeof text !== 'string' || !text.trim() || text.length > 60000 || text.includes('\0'))
      throw bad('需要 1 到 60,000 个字符的正文 text。')
    chars += text.length
    if (chars > sourceLimits.characters) throw Error('每批正文总长不能超过 450 万字符。')
    if (author !== undefined && !label(author, 120)) throw bad('的 author 需要是单行文字。')
    if (time !== undefined && (!label(time, 64) || !Number.isFinite(Date.parse(time)))) throw bad('的时间无效。')
    const replyTo = identifier(p.replyTo)
    if (p.replyTo != null && (!replyTo || replyTo === id)) throw bad('的回复对象无效。')
    if (p.quotes !== undefined && (!Array.isArray(p.quotes) || p.quotes.length > 32)) throw bad('的引用列表无效。')
    const quotes = new Set<string>()
    for (const q of p.quotes ?? []) {
      const target = identifier(q)
      if (!target || target === id) throw bad('的引用编号无效。')
      quotes.add(target)
    }
    const row = { id, text, author, time, replyTo, quotes: [...quotes] }
    const prior = seen.get(id)
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) throw bad('与前面的同编号发言冲突。')
    seen.set(id, row)
  }
  return { source, title, messages: [...seen.values()] }
}

export function parseSource(text: string, jsonl = false, expected?:string): SourceBatch {
  const raw = text.replace(/^\uFEFF/, '')
  if (raw.length > sourceLimits.bytes) throw Error('数据超过 16 MiB，请分批导入。')
  if (!jsonl) {
    let value: unknown
    try { value = JSON.parse(raw) } catch { throw Error('JSON 格式无效。每行一条的文件请选择 JSONL。') }
    return readBatch(value)
  }
  const messages: unknown[] = []
  for (const [i, line] of raw.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    if (messages.length >= sourceLimits.rows) throw Error('每批最多 2,000 条发言。')
    try { messages.push(JSON.parse(line)) } catch { throw Error('JSONL 第 ' + (i + 1) + ' 行格式无效。') }
  }
  const first = messages[0]
  if (!record(first) || !(expected || first.source)) throw Error('JSONL 首条发言需要 source。普通弹幕请从「直播主持」选择文件。')
  return readBatch({ source: expected ?? first.source, title: first.title, messages })
}

export async function readSourceFile(file: File) {
  const lines = /\.jsonl$/i.test(file.name)
  if (!lines && !/\.json$/i.test(file.name)) throw Error('请选择 JSON 或 JSONL 文件。')
  if (file.size > sourceLimits.bytes) throw Error('数据超过 16 MiB，请分批导入。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  return parseSource(new TextDecoder('utf-8', { fatal: true }).decode(bytes), lines)
}
