import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  FEISHU_MEETING_CELL_LIMIT, FEISHU_MEETING_PUBLIC_GRANT, type FeishuMeetingSource, type FeishuMeetingIdentity,
  type FeishuMeetingDelta, type FeishuMeetingPage,
} from '@gonglun/core';
import { DomainError } from './db.js';
import { meetingUuid as uuid, meetingDeltaSchema as feishuDelta } from './meeting-delta.js';
import type { FeishuInitializationJournal } from './feishu-initialization.js';
import { checkArchiveIndex, meetingAuthority } from './meeting-integrity.js';
import { emptyMeetingDelta } from '@gonglun/core';

type Config = {appId: string; appSecret: string; signingKey?: string};
type Author = {id: string; name: string};
export const feishuSource = z.object({
  baseToken:z.string().max(100).regex(/^[a-zA-Z0-9]+$/),
  tableId:z.string().max(50).regex(/^tbl[a-zA-Z0-9]+$/),
  invite:z.union([uuid, z.literal('')]).optional(),
}).strict();
const rowSchema = z.object({record_id:z.string().regex(/^rec[a-zA-Z0-9]+$/), fields:z.record(z.string(),z.unknown())});
const pageSchema = z.object({items:z.array(rowSchema).optional(), has_more:z.boolean(), page_token:z.string().nullish()});
const field = {kind:'公论类型', id:'公论编号', data:'公论内容'} as const;
const grantKind = '会议邀请', deltaKind = '会议增量';
const pendingKind = '会议初始化';
const reservedFields = Object.values(field);
const providerField = z.object({field_name:z.string().min(1), type:z.number().int()});
const fieldsPage = z.object({items:z.array(providerField), has_more:z.boolean(), page_token:z.string().nullish()});
const invalidRow = () => new DomainError('飞书会议记录格式有误，请核对所选数据表中的会议增量。', 502);
const upstreamFailure = () => new DomainError('飞书会议存储暂不可用，请稍后重试。', 502);
const forbidden = () => new DomainError('无法识别这场讨论或加入授权已失效，请核对讨论链接或向表主索取新的邀请。', 403, 'FEISHU_INVITE_REQUIRED');
const accessRequired = () => new DomainError('请登录飞书打开这张数据表，确认表主已授权公论应用访问数据表、字段和记录。', 403, 'FEISHU_DOCUMENT_ACCESS_REQUIRED');
const occupiedTable = () => new DomainError('这张飞书数据表已有内容，请选择一张空表来创建讨论。', 409);
const grantDigest = (value: string) => createHash('sha256').update(value).digest('hex');

// Search may omit an empty field, return null, or return a blank text run.
// Keep false, zero, non-text values and rich links distinguishable from blank cells.
function emptyCell(value: unknown) {
  return value === undefined || value === null || value === ''
    || Array.isArray(value) && value.every(run => run?.type === 'text' && run.text === '');
}

export function feishuConfig(env: NodeJS.ProcessEnv): Config | undefined {
  const appId = env.FEISHU_APP_ID?.trim(), appSecret = env.FEISHU_APP_SECRET?.trim();
  const signingKey = env.FEISHU_MEETING_SIGNING_KEY?.trim();
  if (appId && appSecret) return {appId, appSecret, ...(signingKey && { signingKey })};
}

function stableUuid(parts: string[]) {
  const bytes = createHash('sha256').update(JSON.stringify(parts)).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

function identity(source: FeishuMeetingSource) {
  const meetingId = stableUuid([source.baseToken, source.tableId]);
  const baseHash = createHash('sha256').update(JSON.stringify([meetingId, []])).digest('hex');
  return {meetingId, baseHash};
}

function speaker(author: Author) {
  return {speakerId:'local:user:' + stableUuid(['feishu-meeting-participant', author.id]), speaker:author.name};
}

function textField(row: z.infer<typeof rowSchema>, key: string) {
  const cell = row.fields[key];
  if (typeof cell === 'string') return cell;
  if (Array.isArray(cell) && cell.every(run => typeof run?.text === 'string')) return cell.map(run => run.text).join('');
  throw invalidRow();
}

function entryIndex(delta: FeishuMeetingDelta) {
  return delta.entries.map(entry => entry.id).join('\n');
}

const condition = (field_name: string, value: string, operator = 'is') => ({field_name, operator, value:[value]});
type Condition = ReturnType<typeof condition>;

export class FeishuStore {
  private token?: {value: string; until: number};
  private refreshing?: Promise<string>;

  constructor(private readonly config: Config, private readonly send: typeof fetch = fetch,
    private readonly registeredGrant?: (source: FeishuMeetingSource) => Promise<string | undefined>) {}

  private async readDelta(row: z.infer<typeof rowSchema>, meeting: ReturnType<typeof identity>) {
    try {
      if (textField(row, field.kind) === deltaKind) {
        const data: unknown = JSON.parse(textField(row, field.data));
        const saved = await meetingAuthority('feishu', this.config.signingKey ?? this.config.appSecret).inspect(data, meeting);
        const index = new Set((emptyCell(row.fields[field.id]) ? '' : textField(row, field.id)).split('\n'));
        return checkArchiveIndex(saved, index);
      }
    } catch { /* Skip only this unreadable carrier row. */ }
    return emptyMeetingDelta(meeting);
  }

  private tableUrl(source: FeishuMeetingSource, resource: 'fields' | 'records') {
    return 'https://open.feishu.cn/open-apis/bitable/v1/apps/' + encodeURIComponent(source.baseToken)
      + '/tables/' + encodeURIComponent(source.tableId) + '/' + resource;
  }

  private async json(url: URL | string, init: RequestInit) {
    try {
      const response = await this.send(url, {...init, redirect:'error', signal:AbortSignal.timeout(12000)});
      const body: unknown = await response.json();
      const envelope = z.object({code:z.number()}).passthrough().safeParse(body);
      if (!envelope.success) throw upstreamFailure();
      return {ok:response.ok, status:response.status, body:envelope.data};
    } catch { throw upstreamFailure(); }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    this.refreshing ??= (async () => {
      const {ok, body} = await this.json('https://accounts.feishu.cn/oauth/v3/token', {method:'POST',
        body:new URLSearchParams({grant_type:'client_credentials', client_id:this.config.appId, client_secret:this.config.appSecret})});
      if (!ok || body.code !== 0 || typeof body.access_token !== 'string' || !body.access_token
        || typeof body.expires_in !== 'number' || body.expires_in <= 0) throw upstreamFailure();
      this.token = {value:body.access_token, until:Date.now() + Math.max(0, body.expires_in - 60) * 1000};
      return this.token.value;
    })().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  private async call(url: URL, payload?: unknown, method = 'POST', retryToken = true): Promise<unknown> {
    const token = await this.accessToken();
    const {ok, status, body} = await this.json(url, {
      method, headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json; charset=utf-8'},
      body:JSON.stringify(payload),
    });
    if (ok && body.code === 0) return body.data;
    if (retryToken && (body.code === 99991663 || status === 401)) {
      if (this.token?.value === token) this.token = undefined;
      return this.call(url, payload, method, false);
    }
    if (status === 429 || [1254290,1254291,1254607,1254608].includes(body.code))
      throw new DomainError('飞书会议存储繁忙，请稍后重试。', 503);
    if ([1254009,1254044,1254045].includes(body.code)) throw forbidden();
    if (status === 403 || status === 404 || [1254003,1254004,1254040,1254041,1254302,1254304,91403,99991672].includes(body.code)) throw accessRequired();
    if (body.code === 1254060) throw new DomainError('飞书字段类型不匹配，请检查三个公论字段均为文本。');
    throw upstreamFailure();
  }

  private async search(source: FeishuMeetingSource, conditions: Condition[], fields: string[],
    cursor?: string | null, any: Condition[] = []) {
    const url = new URL(this.tableUrl(source, 'records') + '/search');
    url.searchParams.set('page_size', '50');
    if (cursor) url.searchParams.set('page_token', cursor);
    const filter = any.length > 1 ? {conjunction:'and', children:[{conjunction:'and', conditions}, {conjunction:'or', conditions:any}]}
      : {conjunction:'and', conditions:[...conditions, ...any]};
    const data = await this.call(url, {field_names:fields, filter});
    const parsed = pageSchema.safeParse(data);
    if (!parsed.success || (parsed.data.has_more && (!parsed.data.page_token || parsed.data.page_token === cursor))) throw invalidRow();
    return {rows:parsed.data.items ?? [], nextCursor:parsed.data.has_more ? parsed.data.page_token! : null};
  }

  private async authorize(source: FeishuMeetingSource, privateMeeting = false, journal?: FeishuInitializationJournal) {
    // The app token can see many unrelated documents. Only fetch the exact grant
    // markers, without selecting content fields, before touching meeting entries.
    const grants: string[] = [];
    if (privateMeeting) {
      const publicGrants = await this.search(source, [condition(field.kind, grantKind), condition(field.id, FEISHU_MEETING_PUBLIC_GRANT)], [field.kind, field.id]);
      if (publicGrants.rows.length) throw new DomainError('这张表已有持链接可加入的公开讨论，请取消专属邀请后打开。', 409, 'FEISHU_ALREADY_PUBLIC');
    } else grants.push(FEISHU_MEETING_PUBLIC_GRANT);
    if (source.invite) grants.push(grantDigest(source.invite.toLowerCase()));
    const {rows} = await this.search(source, [condition(field.kind, grantKind)], [field.kind, field.id], undefined,
      grants.map(value => condition(field.id, value)));
    const pinned = journal ? journal.grant : await this.registeredGrant?.(source);
    if (!rows.some(row => {
      const grant = textField(row, field.id);
      return textField(row, field.kind) === grantKind && grants.includes(grant)
        && (!pinned || pinned === grantDigest(FEISHU_MEETING_PUBLIC_GRANT) || grantDigest(grant) === pinned);
    })) throw forbidden();
  }

  async open(source: FeishuMeetingSource, author: Author): Promise<FeishuMeetingIdentity> {
    await this.authorize(source);
    return {...identity(source), ...speaker(author)};
  }

  private async listFields(source: FeishuMeetingSource) {
    const url = new URL(this.tableUrl(source, 'fields'));
    url.searchParams.set('page_size', '100');
    const fields = new Map<string, number>();
    const seen = new Set<string>();
    for (;;) {
      const page = fieldsPage.safeParse(await this.call(url, undefined, 'GET'));
      if (!page.success) throw upstreamFailure();
      for (const item of page.data.items) fields.set(item.field_name, item.type);
      if (!page.data.has_more) return fields;
      const next = page.data.page_token;
      if (!next || seen.has(next)) throw upstreamFailure();
      seen.add(next);
      url.searchParams.set('page_token', next);
    }
  }

  // An initialization row has no join authority. Converting that exact record in
  // place lets us retry an interrupted setup without re-creating a revoked grant.
  private async inspectBlankTable(source: FeishuMeetingSource, pendingKey?: string) {
    const url = new URL(this.tableUrl(source, 'records') + '/search');
    url.searchParams.set('page_size', '50');
    const seen = new Set<string>();
    let pendingId: string | undefined;
    for (;;) {
      const page = pageSchema.safeParse(await this.call(url, {}));
      if (!page.success) throw upstreamFailure();
      for (const row of page.data.items ?? []) {
        if (Object.values(row.fields).every(emptyCell)) continue;
        if (!pendingKey || pendingId || !row.fields[field.kind] || !row.fields[field.id]
          || Object.entries(row.fields).some(([key, value]) => key !== field.kind && key !== field.id && !emptyCell(value))) throw occupiedTable();
        if (textField(row, field.kind) !== pendingKind || textField(row, field.id) !== pendingKey) throw occupiedTable();
        pendingId = row.record_id;
      }
      if (!page.data.has_more) return pendingId;
      const next = page.data.page_token;
      if (!next || seen.has(next)) throw upstreamFailure();
      seen.add(next);
      url.searchParams.set('page_token', next);
    }
  }

  /** Called only by an explicit first open of the Feishu table, under the table's write lock. */
  async openOrInitialize(source: FeishuMeetingSource, author: Author, journal: FeishuInitializationJournal, privateMeeting = false) {
    const participant = {...identity(source), ...speaker(author)};
    if (journal.phase === 'completed') {
      await this.authorize(source, privateMeeting, journal);
      return participant;
    }
    // A previously configured app may have record access without the new field
    // scopes. Honor an existing invitation, but never bootstrap with that scope.
    const fields = await this.listFields(source).catch(async error => {
      if (!(error instanceof DomainError) || error.code !== 'FEISHU_DOCUMENT_ACCESS_REQUIRED') throw error;
      try { await this.authorize(source, privateMeeting, journal); }
      catch (cause) {
        if (cause instanceof DomainError && cause.code === 'FEISHU_INVITE_REQUIRED') throw error;
        throw cause;
      }
      return null;
    });
    if (!fields) { await journal.complete(); return participant; }
    if (!fields.size) throw upstreamFailure();
    if (reservedFields.every(name => fields.get(name) === 1)) {
      try {
        await this.authorize(source, privateMeeting, journal);
        await journal.complete();
        return participant;
      } catch (error) {
        if (!(error instanceof DomainError) || error.code !== 'FEISHU_INVITE_REQUIRED') throw error;
      }
    }
    const grant = privateMeeting ? grantDigest(source.invite!.toLowerCase()) : FEISHU_MEETING_PUBLIC_GRANT;
    const grantHash = grantDigest(grant);
    if (journal.phase !== 'new' && journal.grant !== grantHash) throw new DomainError('这张表已按另一种邀请方式开始创建，请用原邀请重新打开。', 409);
    if (journal.phase === 'new' && reservedFields.some(name => fields.has(name))) throw forbidden();
    if (reservedFields.some(name => fields.has(name) && fields.get(name) !== 1))
      throw new DomainError('这张表中的公论字段类型已改变，请核对数据表。', 409);
    const pendingKey = stableUuid(['feishu-initialization', source.baseToken, source.tableId, grantHash]);
    let pendingId = await this.inspectBlankTable(source, journal.phase === 'new' ? undefined : pendingKey);
    const starting = journal.phase === 'new';
    if (starting) await journal.begin(grantHash);
    if (journal.phase !== 'granting') {
      const fieldsUrl = new URL(this.tableUrl(source, 'fields'));
      for (const name of reservedFields) {
        if (fields.has(name)) continue;
        const response = await this.call(fieldsUrl, {field_name:name, type:1}).catch(async error => {
          // Only a definitive refusal of the very first field leaves the remote
          // table untouched. Keep the original mode after any ambiguous result.
          if (starting && name === reservedFields[0] && error instanceof DomainError && error.code === 'FEISHU_DOCUMENT_ACCESS_REQUIRED') {
            await journal.cancelBeforeWrite();
          }
          throw error;
        });
        const created = z.object({field:providerField}).safeParse(response);
        if (!created.success || created.data.field.field_name !== name || created.data.field.type !== 1) throw upstreamFailure();
      }
      if (!pendingId) {
        const url = new URL(this.tableUrl(source, 'records'));
        url.searchParams.set('client_token', pendingKey);
        await this.call(url, {fields:{[field.kind]:pendingKind, [field.id]:pendingKey}});
      }
      pendingId = await this.inspectBlankTable(source, pendingKey);
      if (!pendingId) throw upstreamFailure();
      await journal.markGranting();
    }
    if (!pendingId) throw forbidden();
    await this.call(new URL(this.tableUrl(source, 'records') + '/' + pendingId), {fields:{[field.kind]:grantKind, [field.id]:grant}}, 'PUT');
    await this.authorize(source, privateMeeting, journal);
    await journal.complete();
    return participant;
  }

  async read(source: FeishuMeetingSource, cursor?: string | null): Promise<FeishuMeetingPage> {
    await this.authorize(source);
    const {rows, nextCursor} = await this.search(source, [condition(field.kind, deltaKind)], Object.values(field), cursor);
    const meeting = identity(source);
    const deltas = await Promise.all(rows.map(row => this.readDelta(row, meeting)));
    return {deltas:deltas.filter(d => d.entries.length || d.modified?.length), nextCursor};
  }

  /** Check conflicts and external text references even when another participant submitted them. */
  private async checkEntries(source: FeishuMeetingSource, delta: FeishuMeetingDelta) {
    const incoming = new Set(delta.entries.map(entry => entry.id));
    const textIds = new Set(delta.entries.filter(entry => entry.type === 'text').map(entry => entry.id));
    const referenced = new Set(delta.entries.flatMap(entry => entry.type === 'reply' ? [entry.source, ...entry.targets] : []));
    const ids = [...new Set([...incoming, ...referenced])];
    const meeting = identity(source);
    for (let start = 0; start < ids.length; start += 30) {
      // Search the owning batch only. A frequently replied-to message is also
      // mentioned in many payloads but has just one row in the entry index.
      const contains = ids.slice(start, start + 30).map(id => condition(field.id, id, 'contains'));
      const seenPages = new Set<string>();
      let cursor: string | null = null;
      do {
        const page = await this.search(source, [condition(field.kind, deltaKind)], Object.values(field), cursor, contains);
        for (const row of page.rows) {
          const saved = await this.readDelta(row, meeting);
          if (saved.modified?.some(e => incoming.has(e.id))) throw new DomainError('此编号的发言已被修改。', 409);
          for (const prior of saved.entries) {
            if (incoming.has(prior.id)) throw new DomainError('已有同一编号的会议发言，请重新读取会议。', 409);
            if (prior.type === 'text') textIds.add(prior.id);
          }
        }
        cursor = page.nextCursor;
        if (cursor && seenPages.has(cursor)) throw invalidRow();
        if (cursor) seenPages.add(cursor);
      } while (cursor);
    }
    if ([...referenced].some(id => !textIds.has(id))) throw new DomainError('回复引用的发言不在当前飞书会议中。');
  }

  async append(source: FeishuMeetingSource, author: Author, input: unknown,
    serialize: (save: () => Promise<FeishuMeetingDelta>) => Promise<FeishuMeetingDelta> = save => save()) {
    const parsed = feishuDelta.safeParse(input);
    if (!parsed.success) throw new DomainError('会议增量格式或发言记录无效。');
    const delta = parsed.data, meeting = identity(source), participant = speaker(author);
    if (delta.meetingId !== meeting.meetingId || delta.baseHash !== meeting.baseHash)
      throw new DomainError('会议编号或起始内容与当前飞书数据表不符。', 409);
    if (delta.entries.some(entry => entry.speakerId !== participant.speakerId || entry.speaker !== participant.speaker))
      throw new DomainError('当前公论账号与发言署名不符，请重新打开会议。', 409);
    return serialize(async () => {
      await this.authorize(source);
      const content = JSON.stringify(await meetingAuthority('feishu', this.config.signingKey ?? this.config.appSecret).seal(delta));
      if (content.length > FEISHU_MEETING_CELL_LIMIT) throw new DomainError('单次发言和回复超过飞书会议记录的长度上限。', 413);
      return this.save(source, delta, content);
    });
  }

  private async save(source: FeishuMeetingSource, delta: FeishuMeetingDelta, content: string) {
    const meeting = identity(source);
    const firstId = delta.entries[0].id;
    const verify = async (row: z.infer<typeof rowSchema>) => {
      const saved = await this.readDelta(row, meeting);
      if (saved.modified?.length || JSON.stringify(saved.entries) !== JSON.stringify(delta.entries) || textField(row, field.id) !== entryIndex(delta))
        throw new DomainError('同一会议发言编号已用于其他内容。', 409);
      return saved;
    };
    const findPrior = async () => {
      const page = await this.search(source, [condition(field.kind, deltaKind), condition(field.id, firstId, 'contains')], Object.values(field));
      if (page.nextCursor || page.rows.length > 1) throw invalidRow();
      return page.rows[0];
    };
    const prior = await findPrior();
    if (prior) return verify(prior);
    await this.checkEntries(source, delta);
    const url = new URL(this.tableUrl(source, 'records'));
    url.searchParams.set('client_token', stableUuid([meeting.meetingId, firstId]));
    try {
      // A single cloud row commits both the message and every reply edge.
      const response = await this.call(url, {fields:{[field.kind]:deltaKind, [field.id]:entryIndex(delta), [field.data]:content}});
      const created = z.object({record:rowSchema}).safeParse(response);
      if (!created.success) throw invalidRow();
      return verify(created.data.record);
    } catch (error) {
      const recovered = await findPrior();
      if (recovered) return verify(recovered);
      throw error;
    }
  }
}
