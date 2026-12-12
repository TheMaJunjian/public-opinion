import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Client, Pool, types, type PoolClient, type QueryResultRow } from 'pg';
import type { LedgerEntry } from '@gonglun/core';
import { timeQuery } from './query-timing.js';

type Row = QueryResultRow;
type Transaction = { client: PoolClient; ledger: LedgerEntry[]; settings: Map<string,string>; savepoint: number; pending: Promise<void>; readOnly?: boolean; serialized?: boolean; operationId?: string };

export class RollbackUnconfirmedError extends Error {
  constructor(error: unknown, rollbackError?: unknown) {
    super(`${error instanceof Error ? error.message : String(error)}；${rollbackError ? '数据库未确认回滚' : '提交结果未确认，不能保证回滚完成'}`, { cause: error });
  }
}

function safeInteger(value: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new RangeError('数据库整数超出安全范围');
  return number;
}

/** Native PostgreSQL queries. A transaction always uses one checked-out connection. */
export class Postgres {
  private readonly pool: Pool;
  private readonly context = new AsyncLocalStorage<Transaction>();
  private closing?: Promise<void>;
  private writerTail: Promise<void> = Promise.resolve();
  readonly schema: string;

  constructor(private readonly databaseUrl: string, schema = 'public') {
    if (!databaseUrl) throw new Error('请设置 DATABASE_URL，连接 PostgreSQL 数据库');
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('数据库 schema 名称无效');
    this.schema = schema;
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      options: `-c search_path=${schema}`,
      types: { getTypeParser: (oid, format) => oid === 20 ? safeInteger : types.getTypeParser(oid, format) },
    });
    this.pool.on('error', error => console.error('PostgreSQL 空闲连接出错', error));
  }

  /** LISTEN is session state. Keep it off the query pool, including during reconnects. */
  listen(channel: string, receive: (payload: string) => void, ready: () => void) {
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(channel)) throw new Error('无效的通知频道');
    let active: Client | undefined, stopped = false, connected = false, delay = 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      if (stopped) return;
      const client = new Client({connectionString:this.databaseUrl, connectionTimeoutMillis:10_000, keepAlive:true});
      active = client;
      const lost = () => {
        if (stopped || active !== client) return;
        connected = false;
        active = undefined;
        void client.end().catch(() => {});
        timer = setTimeout(connect, delay).unref();
        delay = Math.min(delay * 2, 30_000);
      };
      client.on('error', lost);
      client.once('end', lost);
      client.on('notification', event => {
        if (!stopped && active === client && event.channel === channel && event.payload) receive(event.payload);
      });
      try {
        await client.connect();
        if (stopped || active !== client) return;
        await client.query('LISTEN ' + channel);
        if (stopped || active !== client) return;
        delay = 1000;
        connected = true;
        ready();
      } catch { lost(); }
    };
    void connect();
    return {
      connected: () => connected,
      close: async () => {
        stopped = true;
        connected = false;
        clearTimeout(timer);
        await active?.end().catch(() => {});
      },
    };
  }

  private async query<R extends Row = Row>(sql: string, values: unknown[] = []) {
    const transaction = this.context.getStore();
    if (!transaction) return timeQuery(() => this.pool.query<R>(sql, values));
    // Projections may request several reads together, but one PostgreSQL client
    // executes one query at a time. Drain this queue before commit or rollback.
    const result = transaction.pending.then(() => timeQuery(() => transaction.client.query<R>(sql, values)));
    transaction.pending = result.then(() => {}, () => {});
    return result;
  }

  prepare(sql: string) {
    return {
      get: async <R extends Row = Row>(...values: unknown[]): Promise<R | undefined> => (await this.query<R>(sql, values)).rows[0],
      all: async <R extends Row = Row>(...values: unknown[]): Promise<R[]> => (await this.query<R>(sql, values)).rows,
      run: async (...values: unknown[]) => {
        const result = await this.query(sql, values);
        return { rowCount: result.rowCount ?? 0, rows: result.rows };
      },
    };
  }

  async exec(sql: string): Promise<void> { await this.query(sql); }

  /** Keep the same lock across separately committed remote-operation checkpoints. */
  async withSessionLock<T>(scope: string, key: string, run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let reusable = false;
    try {
      await client.query('SELECT pg_advisory_lock(hashtext($1), hashtext($2))', [scope, key]);
      try { return await run(client); }
      finally {
        const result = await client.query<{ unlocked: boolean }>('SELECT pg_advisory_unlock(hashtext($1), hashtext($2)) AS unlocked', [scope, key]);
        reusable = result.rows[0]?.unlocked === true;
      }
    } finally {
      // An interrupted lock/unlock may have taken effect. Do not pool that session.
      client.release(!reusable);
    }
  }

  /** Serialized writers and repeatable-read snapshots have stable settings. */
  async cachedSetting(key: string, load: () => Promise<string>): Promise<string> {
    const transaction = this.context.getStore();
    if (!transaction?.serialized && !transaction?.readOnly) return load();
    if (!transaction.settings.has(key)) transaction.settings.set(key, await load());
    return transaction.settings.get(key)!;
  }

  rememberSetting(key: string, value: string): void {
    this.context.getStore()?.settings.set(key, value);
  }

  get ledger(): LedgerEntry[] {
    const transaction = this.context.getStore();
    if (!transaction?.serialized) throw new Error('消息和账本修改必须在串行写事务中执行');
    return transaction.ledger;
  }

  /** One committed user action, including all nested commands and generated records. */
  get ledgerOperationId(): string {
    const transaction = this.context.getStore();
    if (!transaction?.serialized) throw new Error('账本操作必须在串行写事务中执行');
    return transaction.operationId ??= randomUUID();
  }

  async transaction<T>(fn: () => T | Promise<T>): Promise<T> {
    return this.write(fn, true);
  }

  /** Session/key changes are atomic but do not participate in the public ledger. */
  async session<T>(fn: () => T | Promise<T>): Promise<T> {
    return this.write(fn, false);
  }

  private async write<T>(fn: () => T | Promise<T>, serialized: boolean): Promise<T> {
    const parent = this.context.getStore();
    if (parent) {
      if (parent.readOnly) throw new Error('不能在只读事务中修改消息');
      if (serialized && !parent.serialized) throw new Error('会话事务不能升级为账本事务');
      const savepoint = `nested_${++parent.savepoint}`;
      const ledgerStart = parent.ledger.length;
      const previousSettings = new Map(parent.settings);
      await this.exec(`SAVEPOINT ${savepoint}`);
      try {
        const result = await fn();
        await this.exec(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        await this.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await this.exec(`RELEASE SAVEPOINT ${savepoint}`);
        parent.ledger.length = ledgerStart;
        parent.settings = previousSettings;
        throw error;
      }
    }
    // One local writer competes for the cross-process lock. Queued writers do
    // not borrow connections needed by readers, projections and sessions.
    let releaseWriter = () => {};
    if (serialized) {
      const previous = this.writerTail;
      this.writerTail = new Promise<void>(resolve => { releaseWriter = resolve; });
      await previous;
    }
    try { return await this.writeOnConnection(fn, serialized); }
    finally { releaseWriter(); }
  }

  private async writeOnConnection<T>(fn: () => T | Promise<T>, serialized: boolean): Promise<T> {
    const client = await this.pool.connect();
    const transaction: Transaction = { client, ledger: [], settings: new Map(), savepoint: 0, pending: Promise.resolve(), serialized };
    let releaseError: Error | undefined;
    let committing = false;
    try {
      await client.query('BEGIN');
      // Commands share a treasury and an ordered change stream. Serialize their
      // commits across API processes; readers and other regions remain independent.
      if (serialized) await client.query("SELECT pg_advisory_xact_lock(hashtext('gonglun'), hashtext(current_database() || ':' || $1))", [this.schema]);
      const result = await this.context.run(transaction, fn);
      await transaction.pending;
      committing = true;
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await transaction.pending;
      try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError as Error; }
      if (releaseError || committing) throw new RollbackUnconfirmedError(error, releaseError);
      throw error;
    } finally { client.release(releaseError); }
  }

  /** HTTP response filtering may outlive its route's read transaction. */
  detachedRead<T>(fn: () => T | Promise<T>): Promise<T> {
    return this.context.exit(() => this.read(fn));
  }

  async read<T>(fn: () => T | Promise<T>): Promise<T> {
    if (this.context.getStore()) return fn();
    const client = await this.pool.connect();
    const transaction: Transaction = { client, ledger: [], settings: new Map(), savepoint: 0, readOnly: true, pending: Promise.resolve() };
    let releaseError: Error | undefined;
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const result = await this.context.run(transaction, fn);
      await transaction.pending;
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await transaction.pending;
      try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError as Error; }
      throw error;
    } finally { client.release(releaseError); }
  }

  close(): Promise<void> { return this.closing ??= this.writerTail.then(() => this.pool.end()); }
}
