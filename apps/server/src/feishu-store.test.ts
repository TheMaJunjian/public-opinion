import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import {
  FEISHU_MEETING_PUBLIC_GRANT, PARTICIPATION_AGREEMENT_VERSION, type FeishuMeetingDelta,
  type FeishuMeetingEntry, type FeishuMeetingIdentity, type FeishuMeetingSource,
} from '@gonglun/core';
import { cleanupTestDatabases, createTestApp, newTestSchema } from './test-database.js';
import { feishuConfig, FeishuStore } from './feishu-store.js';

const config = {appId:'cli_test', appSecret:'test-secret'};
const actor = {id:'user-a', name:'小林'};
const source = {baseToken:'baseTest', tableId:'tblTest'};
const other = {...source, tableId:'tblOther', invite:randomUUID()};
const entryId = () => 'local:' + randomUUID();
const at = '2026-11-01T00:00:00.000Z';
function textEntry({speakerId, speaker}: FeishuMeetingIdentity, text: string): FeishuMeetingEntry {
  return {id:entryId(), speakerId, speaker, at, type:'text', text};
}
function delta({meetingId, baseHash}: FeishuMeetingIdentity, ...entries: FeishuMeetingEntry[]): FeishuMeetingDelta {
  return {format:'gonglun-meeting-delta', version:1, meetingId, baseHash, entries};
}
type Row = {record_id:string; fields:Record<string,string | number>};
type Condition = {field_name:string; operator:'contains'|'is'; value:string[]};
const meetingFields = ['公论类型', '公论编号', '公论内容'];
type Field = {field_id:string; field_name:string; type:number; is_primary:boolean};
function provider() {
  const tables = new Map<string, Row[]>(), tokens = new Map<string, Row>(), appTokens = new Set<string>();
  const columns = new Map<string, Field[]>();
  const state = {dropResponse:false, rejectCreate:false, rejectNextToken:false, tokens:0, createDelay:0,
    readOnly:false, rejectFieldList:false, failFieldCreationAt:0, fieldRequests:0, rejectUpdate:false, dropUpdateResponse:false};
  const queries: {table:string; fields:string[]}[] = [];
  const tableKey = (s: FeishuMeetingSource) => s.baseToken + '/' + s.tableId;
  function fields(s: FeishuMeetingSource) {
    const key = tableKey(s);
    if (!columns.has(key)) columns.set(key, [{field_id:'fld1', field_name:'文本', type:1, is_primary:true}]);
    return columns.get(key)!;
  }
  function addField(s: FeishuMeetingSource, name: string, type = 1) {
    const schema = fields(s);
    const field = {field_id:'fld' + (schema.length + 1), field_name:name, type, is_primary:false};
    schema.push(field);
    return field;
  }
  function records(s: FeishuMeetingSource) {
    const key = tableKey(s);
    if (!tables.has(key)) tables.set(key, []);
    return tables.get(key)!;
  }
  function add(s: FeishuMeetingSource, fields: Row['fields']) {
    const rows = records(s);
    const row = {record_id:'rec' + (rows.length + 1), fields};
    rows.push(row);
    return row;
  }
  function grant(s: FeishuMeetingSource) {
    for (const name of meetingFields) if (!fields(s).some(field => field.field_name === name)) addField(s, name);
    const key = s.invite ? createHash('sha256').update(s.invite).digest('hex') : FEISHU_MEETING_PUBLIC_GRANT;
    return add(s, {'公论类型':'会议邀请', '公论编号':key});
  }
  const send: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.href === 'https://accounts.feishu.cn/oauth/v3/token') {
      expect(Object.fromEntries(init!.body as URLSearchParams)).toEqual({grant_type:'client_credentials',
        client_id:config.appId, client_secret:config.appSecret});
      const token = 'token' + ++state.tokens;
      appTokens.add('Bearer ' + token);
      return Response.json({code:0, access_token:token, expires_in:7200});
    }
    expect(url.origin).toBe('https://open.feishu.cn');
    expect(appTokens.has(new Headers(init?.headers).get('authorization') ?? '')).toBe(true);
    if (state.rejectNextToken) { state.rejectNextToken = false; return Response.json({code:99991663}); }
    const match = url.pathname.match(/^\/open-apis\/bitable\/v1\/apps\/(\w+)\/tables\/(tbl\w+)\/(fields|records(?:\/(?:search|rec\w+))?)$/)!;
    expect(match).toBeTruthy();
    const s = {baseToken:match[1], tableId:match[2]};
    const payload = init?.body ? JSON.parse(String(init.body)) : {};
    const method = init?.method ?? 'GET';
    const paginate = <T,>(items:T[], size:number) => {
      const start = Number(url.searchParams.get('page_token') ?? 0);
      return {items:items.slice(start, start + size), has_more:start + size < items.length, page_token:String(start + size)};
    };
    if (match[3] === 'fields') {
      if (method === 'GET') return state.rejectFieldList ? Response.json({code:91403}, {status:403})
        : Response.json({code:0, data:paginate(fields(s), 2)});
      expect(method).toBe('POST');
      if (state.readOnly) return Response.json({code:91403}, {status:403});
      if (++state.fieldRequests === state.failFieldCreationAt) return Response.json({code:1254290});
      expect(payload.type).toBe(1);
      if (state.createDelay) await new Promise(resolve => setTimeout(resolve, state.createDelay));
      if (fields(s).some(field => field.field_name === payload.field_name)) return Response.json({code:1254015});
      return Response.json({code:0, data:{field:addField(s, payload.field_name, payload.type)}});
    }
    if (match[3].startsWith('records/rec')) {
      const row = records(s).find(row => row.record_id === match[3].split('/')[1]);
      if (!row) return Response.json({code:1254043});
      if (method === 'GET') return Response.json({code:0, data:{record:row}});
      expect(method).toBe('PUT');
      if (state.readOnly) return Response.json({code:91403}, {status:403});
      if (state.rejectUpdate) return Response.json({code:1254290});
      Object.assign(row.fields, payload.fields);
      if (state.dropUpdateResponse) { state.dropUpdateResponse = false; throw new Error('lost update response'); }
      return Response.json({code:0, data:{record:row}});
    }
    if (match[3] === 'records/search' || method === 'GET') {
      if (payload.filter) expect(url.searchParams.get('page_size')).toBe('50');
      const selected: string[] = payload.field_names ?? fields(s).map(field => field.field_name);
      queries.push({table:tableKey(s), fields:selected});
      if (selected.some(name => !fields(s).some(field => field.field_name === name))) return Response.json({code:1254045});
      const rows = records(s).filter(row => {
        const matches = (c: Condition) => {
          const value = row.fields[c.field_name];
          return c.operator === 'is' ? value === c.value[0] : typeof value === 'string' && value.includes(c.value[0]);
        };
        return (payload.filter?.conditions ?? []).every(matches) && (payload.filter?.children ?? []).every(
          (child: {conjunction:string; conditions:Condition[]}) => child.conjunction === 'or'
            ? child.conditions.some(matches) : child.conditions.every(matches));
      });
      const items = rows.map(row => ({...row, fields:Object.fromEntries(selected
        .filter(name => name in row.fields).map(name => [name,typeof row.fields[name] === 'string'
          ? [{text:row.fields[name], type:'text'}] : row.fields[name]]))}));
      return Response.json({code:0, data:paginate(items, 1)});
    }
    expect(method).toBe('POST');
    if (state.readOnly) return Response.json({code:91403}, {status:403});
    const key = url.searchParams.get('client_token')!;
    expect(key).toMatch(/^[\da-f-]{14}4[\da-f-]{21}$/);
    if (state.rejectCreate) return Response.json({code:1254290});
    if (state.createDelay) await new Promise(resolve => setTimeout(resolve, state.createDelay));
    if (!tokens.has(key)) tokens.set(key, add(s, payload.fields));
    if (state.dropResponse) { state.dropResponse = false; throw new Error('lost reply'); }
    return Response.json({code:0, data:{record:tokens.get(key)}});
  };
  return {send, grant, add, addField, fields, records, queries, state};
}

afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await cleanupTestDatabases(); });

it.each([
  ['', ''],
  [config.appId, ''],
  ['', config.appSecret],
])('reports incomplete Feishu configuration without disclosing credentials (%#)', async (appId, appSecret) => {
  vi.stubEnv('FEISHU_APP_ID', appId);
  vi.stubEnv('FEISHU_APP_SECRET', appSecret);
  const client = request(await createTestApp());
  await client.get('/api/feishu/status').expect(200).expect('Cache-Control', 'no-store').expect({enabled:false});
  for (const action of ['open', 'read', 'append']) {
    await client.post('/api/feishu/meeting/' + action).send(source).expect(503).expect('Cache-Control', 'no-store')
      .expect({error:'本站尚未配置飞书会议存储。', code:'FEISHU_NOT_CONFIGURED'});
  }
});

async function bootstrapFixture() {
  vi.stubEnv('FEISHU_APP_ID', config.appId);
  vi.stubEnv('FEISHU_APP_SECRET', config.appSecret);
  const cloud = provider();
  vi.stubGlobal('fetch', cloud.send);
  const databaseSchema = newTestSchema();
  async function participant(name: string) {
    const app = await createTestApp({databaseSchema}), client = request.agent(app);
    const login = await client.post('/api/register').send({name, password:'a-good-password',
      acceptedAgreementVersion:PARTICIPATION_AGREEMENT_VERSION}).expect(201);
    function send(action: string, body: object) {
      return client.post('/api/feishu/meeting/' + action).set('x-csrf-token', login.body.csrf).send(body);
    }
    return send;
  }
  return {cloud, participant};
}

it('initializes a selected blank table once across API instances, then reopens and exchanges messages normally', async () => {
  const {cloud, participant} = await bootstrapFixture();
  const first = await participant('首次打开飞书表'), second = await participant('同时打开空表');
  const blankRows = structuredClone([cloud.add(source, {}), cloud.add(source, {'文本':''})]);
  const selected = {...source, initialize:true};
  const initialSchema = structuredClone(cloud.fields(source));
  const unrelatedSchema = structuredClone(cloud.fields(other));
  await first('open', source).expect(403);
  await first('read', source).expect(403);
  await first('read', selected).expect(400);
  await first('append', {...selected, delta:{}}).expect(400);
  expect(cloud.fields(source)).toEqual(initialSchema);
  expect(cloud.records(source)).toEqual(blankRows);
  cloud.state.createDelay = 20;
  const opens = await Promise.all([first('open', selected), second('open', selected)]);
  expect(opens.map(response => response.status)).toEqual([200, 200]);
  const identity: FeishuMeetingIdentity = opens[0].body;
  expect(opens[1].body.meetingId).toBe(identity.meetingId);
  const names = cloud.fields(source).map(f => f.field_name);
  expect([...names].sort()).toEqual(['文本', ...meetingFields].sort());
  expect(cloud.fields(source).filter(f => meetingFields.includes(f.field_name)).every(f => f.type === 1)).toBe(true);
  expect(cloud.records(source).slice(0, blankRows.length)).toEqual(blankRows);
  expect(cloud.records(source).filter(row => row.fields['公论类型'] === '会议邀请').map(row => row.fields['公论编号']))
    .toEqual([FEISHU_MEETING_PUBLIC_GRANT]);
  const batch = delta(identity, textEntry(identity, '自动建好后发表的第一条'));
  await first('append', {...source, delta:batch}).expect(200);
  await second('open', source).expect(200);
  expect((await second('read', source).expect(200)).body).toEqual({deltas:[batch], nextCursor:null, integrity:1});
  const before = structuredClone(cloud.records(source));
  cloud.state.readOnly = true;
  await second('open', selected).expect(200);
  await second('open', {...selected, privateMeeting:true, invite:randomUUID()}).expect(409);
  expect(cloud.records(source)).toEqual(before);
  expect(cloud.fields(other)).toEqual(unrelatedSchema);
  expect(cloud.records(other)).toEqual([]);
});

it('resumes after a failed field creation from another API instance and preserves a later revocation', async () => {
  const {cloud, participant} = await bootstrapFixture();
  const first = await participant('首次连接故障'), second = await participant('恢复连接');
  const selected = {...source, initialize:true};
  cloud.state.failFieldCreationAt = 2;
  const failed = await first('open', selected);
  expect(failed.status).toBeGreaterThanOrEqual(400);
  expect(cloud.fields(source).filter(f => meetingFields.includes(f.field_name))).toHaveLength(1);
  expect(cloud.records(source)).toHaveLength(0);
  await second('open', source).expect(403);
  await second('open', selected).expect(200);
  expect(cloud.fields(source).map(f => f.field_name).sort()).toEqual(['文本', ...meetingFields].sort());
  expect(cloud.records(source)).toHaveLength(1);
  cloud.records(source).length = 0;
  await first('open', selected).expect(403);
  await second('read', source).expect(403);
  expect(cloud.records(source)).toHaveLength(0);
  cloud.fields(source).splice(1); // Even clearing all meeting columns does not make a revoked meeting new again.
  await second('open', selected).expect(403);
  expect(cloud.fields(source).map(field => field.field_name)).toEqual(['文本']);
});

it('keeps private meetings, unrelated business records and read-only tables intact on explicit open', async () => {
  const {cloud, participant} = await bootstrapFixture();
  const send = await participant('粘贴飞书表链接');
  cloud.grant(other);
  const privateRows = structuredClone(cloud.records(other)), privateSchema = structuredClone(cloud.fields(other));
  await send('open', {...other, invite:undefined, initialize:true}).expect(403);
  await send('open', {...other, invite:randomUUID(), initialize:true}).expect(403);
  await send('open', other).expect(200);
  expect(cloud.records(other)).toEqual(privateRows);
  cloud.state.rejectFieldList = true; // Existing grants still work with the legacy record-only permission set.
  const legacy = {...source, tableId:'tblLegacy'};
  cloud.grant(legacy);
  await send('open', {...legacy, initialize:true}).expect(200);
  const noFieldAccess = await send('open', {...source, initialize:true}).expect(403);
  expect(noFieldAccess.body.code).toBe('FEISHU_DOCUMENT_ACCESS_REQUIRED');
  expect(cloud.records(source)).toHaveLength(0);
  cloud.state.rejectFieldList = false;
  cloud.records(other).length = 0; // A previously configured table whose organizer removed its only grant.
  await send('open', {...other, invite:undefined, initialize:true}).expect(403);
  expect(cloud.records(other)).toHaveLength(0);
  expect(cloud.fields(other)).toEqual(privateSchema);

  const business = {baseToken:source.baseToken, tableId:'tblBusiness'};
  const businessField = cloud.addField(business, '客户');
  cloud.add(business, {}); // Page one is blank; the second page contains the protected business row.
  cloud.add(business, {[businessField.field_name]:'应保留的客户'});
  const beforeRows = structuredClone(cloud.records(business)), beforeFields = structuredClone(cloud.fields(business));
  const result = await send('open', {...business, initialize:true});
  expect(result.status).toBeGreaterThanOrEqual(400);
  expect(JSON.stringify(result.body)).not.toContain('应保留的客户');
  expect(cloud.records(business)).toEqual(beforeRows);
  expect(cloud.fields(business)).toEqual(beforeFields);
  const numeric = {...business, tableId:'tblNumbers'};
  cloud.addField(numeric, '库存', 2);
  const zero = structuredClone(cloud.add(numeric, {'库存':0}));
  expect((await send('open', {...numeric, initialize:true})).status).toBeGreaterThanOrEqual(400);
  expect(cloud.records(numeric)).toEqual([zero]);
  expect(cloud.fields(numeric)).toHaveLength(2);

  cloud.state.readOnly = true;
  const readOnlySchema = structuredClone(cloud.fields(source));
  await send('open', {...source, initialize:true, privateMeeting:true, invite:randomUUID()}).expect(403);
  expect(cloud.fields(source)).toEqual(readOnlySchema);
  expect(cloud.records(source)).toEqual([]);
  cloud.state.readOnly = false;
  await send('open', {...source, initialize:true}).expect(200);
  expect(cloud.records(source)[0].fields['公论编号']).toBe(FEISHU_MEETING_PUBLIC_GRANT);
});

it('finishes publication after a provider failure, and respects organizer changes to a pending invitation', async () => {
  const {cloud, participant} = await bootstrapFixture();
  const first = await participant('发起建表'), second = await participant('建表故障恢复');
  const selected = {...source, initialize:true};
  cloud.state.rejectUpdate = true;
  expect((await first('open', selected)).status).toBeGreaterThanOrEqual(400);
  expect(cloud.records(source)).toHaveLength(1);
  expect(cloud.records(source)[0].fields['公论类型']).toBe('会议初始化');
  const rowId = cloud.records(source)[0].record_id;
  cloud.state.rejectUpdate = false;
  cloud.state.dropUpdateResponse = true;
  await second('open', selected); // The provider updated the grant, but the acknowledgement was lost.
  await first('open', selected).expect(200);
  expect(cloud.records(source)).toHaveLength(1);
  expect(cloud.records(source)[0]).toMatchObject({record_id:rowId, fields:{公论类型:'会议邀请', 公论编号:FEISHU_MEETING_PUBLIC_GRANT}});

  const another = {baseToken:source.baseToken, tableId:'tblPendingChange'};
  cloud.state.rejectUpdate = true;
  expect((await first('open', {...another, initialize:true})).status).toBeGreaterThanOrEqual(400);
  const invite = randomUUID();
  const newGrant = {公论类型:'会议邀请', 公论编号:createHash('sha256').update(invite).digest('hex')};
  Object.assign(cloud.records(another)[0].fields, newGrant);
  cloud.state.rejectUpdate = false;
  await second('open', {...another, initialize:true}).expect(409);
  expect(cloud.records(another)).toHaveLength(1);
  expect(cloud.records(another)[0].fields).toMatchObject(newGrant);
  await second('open', {...another, invite}).expect(200);
});

it('preserves the selected private grant through setup, retry and subsequent discovery by raw URL', async () => {
  const {cloud, participant} = await bootstrapFixture();
  const host = await participant('创建受邀讨论'), guest = await participant('持有共享链接');
  const invite = randomUUID();
  const selected = {...source, initialize:true, privateMeeting:true, invite};
  const digest = createHash('sha256').update(invite).digest('hex');
  cloud.state.failFieldCreationAt = 2;
  expect((await host('open', selected)).status).toBeGreaterThanOrEqual(400);
  for (const wrongMode of [{...source, initialize:true}, {...selected, invite:randomUUID()}]) {
    expect((await guest('open', wrongMode)).status).toBeGreaterThanOrEqual(400);
    expect(cloud.records(source).some(row => row.fields['公论编号'] === FEISHU_MEETING_PUBLIC_GRANT)).toBe(false);
  }
  await host('open', selected).expect(200);
  expect(cloud.records(source).filter(row => row.fields['公论类型'] === '会议邀请').map(row => row.fields['公论编号'])).toEqual([digest]);
  expect(JSON.stringify(cloud.records(source))).not.toContain(invite);
  await guest('open', {...source, initialize:true}).expect(403);
  await guest('open', {...source, invite}).expect(200);
  await guest('read', source).expect(403);
  expect(cloud.records(source)).toHaveLength(1);
});

it('confines access to opt-in tables and checks the table grant before every operation', async () => {
  const cloud = provider(), db = new FeishuStore(config, cloud.send);
  expect(feishuConfig({FEISHU_APP_ID:config.appId, FEISHU_APP_SECRET:config.appSecret})).toEqual(config);
  cloud.add(source, {'公论类型':'私密记录', '公论编号':FEISHU_MEETING_PUBLIC_GRANT, '公论内容':'私人数据'});
  await expect(db.open(source, actor)).rejects.toMatchObject({status:403});
  await expect(db.read(source)).rejects.toMatchObject({status:403});
  cloud.grant(other);
  await expect(db.read({...other, invite:undefined})).rejects.toMatchObject({status:403});
  await expect(db.read({...other, invite:randomUUID()})).rejects.toMatchObject({status:403});
  expect(cloud.queries.every(q => !q.fields.includes('公论内容'))).toBe(true);
  const first = await db.open(other, actor);
  expect(cloud.records(other)[0].fields['公论编号']).not.toBe(other.invite);
  cloud.grant(source);
  const open = await db.open(source, actor);
  expect(first.meetingId).not.toBe(open.meetingId);
  expect(open.baseHash).toBe(createHash('sha256').update(JSON.stringify([open.meetingId, []])).digest('hex'));
  expect(await db.read(source)).toEqual({deltas:[], nextCursor:null});
  const attempted = delta(first, textEntry(first, '只写入乙表'));
  await expect(db.append(source, actor, attempted)).rejects.toMatchObject({status:409});
  cloud.records(other).splice(0, 1);
  await expect(db.read(other, '1')).rejects.toMatchObject({status:403});
  await expect(db.append(other, actor, attempted)).rejects.toMatchObject({status:403});
  expect(cloud.records(other)).toHaveLength(0);
  const queued = delta(open, textEntry(open, '等待写入'));
  await expect(db.append(source, actor, queued, save => {
    cloud.records(source).pop(); // The organizer removes the grant while this batch waits for the lock.
    return save();
  })).rejects.toMatchObject({status:403});
  expect(cloud.records(source)).toHaveLength(1);
});

it('commits the text and its graph edge together and reopens both pages from their source table', async () => {
  const cloud = provider(), db = new FeishuStore(config, cloud.send);
  cloud.grant(source); cloud.grant(other);
  const open = await db.open(source, actor), root = textEntry(open, '公交专道有效吗？');
  const first = delta(open, root);
  await db.append(source, actor, first);
  const authorB = {id:'user-b', name:'乙'}, otherParticipant = await db.open(source, authorB);
  const reply = { ...textEntry(otherParticipant, '这里有数据'), speakerTitle:'伯爵' };
  const edge: FeishuMeetingEntry = {id:entryId(), speakerId:reply.speakerId, speaker:reply.speaker, at,
    type:'reply', source:reply.id, targets:[root.id], speakerTitle:reply.speakerTitle};
  const second = delta(open, reply, edge);
  await expect(db.append(source, authorB, delta(open, {...reply, speakerTitle:'<冒名>'}))).rejects.toMatchObject({status:400});
  await expect(db.append(source, actor, second)).rejects.toMatchObject({status:409});
  await expect(db.append(source, authorB, delta(open, reply, {...edge, targets:[entryId()]}))).rejects.toMatchObject({status:400});
  cloud.state.rejectCreate = true;
  await expect(db.append(source, authorB, second)).rejects.toMatchObject({status:503});
  expect(cloud.records(source)).toHaveLength(2);
  cloud.state.rejectCreate = false;
  cloud.state.dropResponse = true;
  expect(await db.append(source, authorB, second)).toEqual(second);
  const reopened = new FeishuStore(config, cloud.send);
  expect(await reopened.open(source, actor)).toEqual(open);
  expect(await reopened.append(source, authorB, second)).toEqual(second);
  await expect(reopened.append(source, authorB, delta(open, {...reply, speakerTitle:'侯爵'}, edge))).rejects.toMatchObject({status:409});
  await expect(reopened.append(source, authorB, delta(open, reply, {...edge, id:entryId()}))).rejects.toMatchObject({status:409});
  await expect(reopened.append(source, authorB, delta(open, textEntry(otherParticipant, '一'), edge))).rejects.toMatchObject({status:409});
  await expect(reopened.append(source, actor, delta(open, textEntry(open, '长'.repeat(20000))))).rejects.toMatchObject({status:413});
  expect(cloud.records(source)).toHaveLength(3);
  expect(cloud.records(source)[2].fields['公论编号']).toBe([reply.id, edge.id].join('\n'));
  const page = await reopened.read(source);
  expect(page).toEqual({deltas:[first], nextCursor:'1'});
  cloud.state.rejectNextToken = true;
  expect(await reopened.read(source, page.nextCursor)).toEqual({deltas:[second], nextCursor:null});
  expect(cloud.state.tokens).toBe(3);
  expect(await reopened.read(other)).toEqual({deltas:[], nextCursor:null});
});

it('isolates a broken cell and an unsigned row, and verifies each speech in an edited cell independently', async () => {
  const cloud = provider(), db = new FeishuStore(config, cloud.send);
  cloud.grant(source);
  const identity = await db.open(source, actor);
  const first = textEntry(identity, '原文'), next = textEntry(identity, '同一行的正常发言');
  const unsigned = delta(identity, textEntry(identity, '手填的发言'));
  cloud.add(source, { '公论类型': '会议增量', '公论编号': unsigned.entries[0].id, '公论内容': '{' });
  cloud.add(source, { '公论类型': '会议增量', '公论编号': unsigned.entries[0].id, '公论内容': JSON.stringify(unsigned) });
  await db.append(source, actor, delta(identity, first, next));
  const row = cloud.records(source).at(-1)!, wire = JSON.parse(String(row.fields['公论内容']));
  wire.entries[0].speaker = '手填署名'; wire.entries[0].text = '修改后的文字';
  row.fields['公论内容'] = JSON.stringify(wire);
  const batches = [];
  let cursor: string | null = null;
  do {
    const page = await db.read(source, cursor);
    batches.push(...page.deltas); cursor = page.nextCursor;
  } while (cursor);
  expect(batches.flatMap(d => d.entries)).toEqual([next]);
  expect(batches.flatMap(d => d.modified ?? [])).toMatchObject([{ id: first.id, speaker: identity.speaker, currentText: '修改后的文字' }]);
});

it('coordinates independent API instances for concurrent distinct writers and overlapping batches', async () => {
  vi.stubEnv('FEISHU_APP_ID', config.appId); vi.stubEnv('FEISHU_APP_SECRET', config.appSecret);
  const cloud = provider();
  cloud.grant(source); vi.stubGlobal('fetch', cloud.send);
  const databaseSchema = newTestSchema();
  const [appA, appB] = [await createTestApp({databaseSchema}), await createTestApp({databaseSchema})];
  const clients = [request.agent(appA), request.agent(appB)];
  const path = '/api/feishu/meeting/';
  const participants = await Promise.all(clients.map(async (client, i) => {
    const login = await client.post('/api/register').send({name:'跨实例用户' + i, password:'a-good-password',
      acceptedAgreementVersion:PARTICIPATION_AGREEMENT_VERSION}).expect(201);
    const headers = {'x-csrf-token':login.body.csrf};
    const open: FeishuMeetingIdentity = (await client.post(path + 'open').set(headers).send(source).expect(200)).body;
    const send = (batch: FeishuMeetingDelta) => client.post(path + 'append').set(headers).send({...source, delta:batch});
    return {open, send};
  }));
  expect(participants[0].open.meetingId).toBe(participants[1].open.meetingId);
  expect(participants[0].open.speakerId).not.toBe(participants[1].open.speakerId);
  cloud.state.createDelay = 50;
  const independent = await Promise.all(participants.map(({open, send}) => send(delta(open, textEntry(open, '独立发言')))));
  expect(independent.map(response => response.status)).toEqual([200,200]);
  const overlap = entryId();
  const concurrent = await Promise.all(participants.map(({open, send}) =>
    send(delta(open, textEntry(open, '独立的首条'), {...textEntry(open, '编号冲突'), id:overlap}))));
  expect(concurrent.map(response => response.status).sort()).toEqual([200,409]);
  const entries = cloud.records(source).slice(1).flatMap(row => (JSON.parse(String(row.fields['公论内容'])) as FeishuMeetingDelta).entries);
  expect(entries).toHaveLength(4);
  expect(entries.filter(entry => entry.id === overlap)).toHaveLength(1);
});

it('requires session and CSRF, resumes a Douyin account, and replays concurrent writes exactly once', async () => {
  vi.stubEnv('FEISHU_APP_ID', config.appId); vi.stubEnv('FEISHU_APP_SECRET', config.appSecret);
  const oauth = '/api/auth/douyin';
  vi.stubEnv('DOUYIN_CLIENT_KEY', 'local-discussion');
  vi.stubEnv('DOUYIN_CLIENT_SECRET', 'test-only');
  vi.stubEnv('DOUYIN_REDIRECT_URI', 'https://gonglun.example.test' + oauth + '/callback');
  const cloud = provider();
  cloud.grant(source);
  vi.stubGlobal('fetch', (async (url, init) => {
    if (String(url) === 'https://open.douyin.com/oauth/access_token/') {
      expect((init?.body as URLSearchParams).get('grant_type')).toBe('authorization_code');
      return Response.json({data:{error_code:0, open_id:'same-test-douyin-participant', access_token:'test-token'}});
    }
    return cloud.send(url, init);
  }) satisfies typeof fetch);
  const app = await createTestApp(), user = request.agent(app), path = '/api/feishu/meeting/';
  const destination = '/';
  const firstCookie = (response: request.Response) => (response.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
  async function login(client: typeof user, newAccount: boolean) {
    const start = await client.post(oauth + '/start').send({returnTo:destination, hashRouter:true}).expect(200);
    const state = new URL(start.body.url).searchParams.get('state');
    const callback = await client.get(oauth + '/callback').set('Cookie', firstCookie(start)).query({state, code:randomUUID()}).expect(303);
    const grant = firstCookie(callback);
    const pending = await client.get(oauth + '/status').set('Cookie', grant).expect(200);
    expect(pending.body.pending).toMatchObject({returnTo:destination, needsAgreement:newAccount});
    const publicKey = JSON.stringify(generateKeyPairSync('ed25519').publicKey.export({format:'jwk'}));
    const accepted = newAccount ? {name:'飞书读者', acceptedAgreementVersion:PARTICIPATION_AGREEMENT_VERSION} : {};
    const done = await client.post(oauth + '/complete').set('Cookie', grant)
      .send({deviceId:randomUUID(), publicKey, ...accepted}).expect(200);
    return done.body;
  }
  await user.get('/api/feishu/status').expect(200).expect('Cache-Control', 'no-store').expect({enabled:true});
  for (const action of ['open','read','append']) await user.post(path + action).send(source).expect(401);
  const session = await login(user, true);
  await user.post(path + 'open').send(source).expect(403);
  const headers = {'x-csrf-token':session.csrf};
  const open = (await user.post(path + 'open').set(headers).send(source).expect(200)).body;
  expect(open.speaker).toBe('飞书读者');
  await user.post(path + 'open').set(headers).send({...source, tableId:'../tblPrivate'}).expect(400);
  const batch = delta(open, textEntry(open, '新会议'));
  const simultaneous = await Promise.all([1,2].map(() => user.post(path + 'append').set(headers)
    .send({...source, delta:batch}).expect(200)));
  expect(simultaneous.map(result => result.body.delta)).toEqual([batch, batch]);
  expect(cloud.records(source)).toHaveLength(2);
  await user.post('/api/logout').set(headers).expect(200);
  const reopened = request.agent(app), session2 = await login(reopened, false);
  expect(session2.user.id).toBe(session.user.id);
  const restored = await reopened.post(path + 'read').set('x-csrf-token', session2.csrf).send(source).expect(200);
  expect(restored.body).toEqual({deltas:[batch], nextCursor:null, integrity:1});
});
