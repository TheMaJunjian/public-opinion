import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { DomainError, type Store } from './db.js';
import type { MailAccount } from './mail-archive.js';

export const emailAddress = z
  .string()
  .trim()
  .max(254)
  .email()
  .transform((value) => value.toLowerCase());
export const displayName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]+$/u);
export type MailConfig = { key: Buffer };
export function mailMeetingConfig(env: NodeJS.ProcessEnv): MailConfig | undefined {
  const secret = env.MAIL_MEETING_KEY?.trim();
  if (secret && /^[\da-f]{64}$/i.test(secret)) return { key: Buffer.from(secret, 'hex') };
}

export function sealCredential(account: MailAccount, config: MailConfig) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', config.key, iv);
  cipher.setAAD(Buffer.from(account.email));
  const encrypted = Buffer.concat([cipher.update(account.password, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}
export function openCredential(email: string, sealed: string, config: MailConfig): MailAccount {
  try {
    const bytes = Buffer.from(sealed, 'base64'),
      decipher = createDecipheriv('aes-256-gcm', config.key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(email));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return {
      email,
      password: Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'),
    };
  } catch {
    throw new DomainError('无法解密归档邮箱凭据，请联系站点管理员核对邮箱存储密钥。', 503);
  }
}
export const codeHash = (config: MailConfig, room: string, email: string, code: string) =>
  createHmac('sha256', config.key)
    .update(JSON.stringify([room, email, code]))
    .digest('hex');
const cookieName = 'gonglun_mail_session';
const cookiePath = '/api/mail';
const lifetime = 30 * 86_400_000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
function mailSession(req: Request) {
  const raw = req.headers.cookie
    ?.split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1);
  // Hash the scope together with the random token so changing it invalidates the cookie.
  const match = /^(account|[a-f0-9-]{36})\.[a-f0-9]{64}$/.exec(raw ?? '');
  return match && { hash: hash(match[0]), scope: match[1] };
}
export async function verifiedEmail(store: Store, req: Request, meetingId?: string): Promise<string | undefined> {
  const current = mailSession(req);
  if (current && (current.scope === 'account' || current.scope === meetingId?.toLowerCase()))
    return (
      await store.db
        .prepare('SELECT email FROM mail_verified_sessions WHERE token_hash=$1 AND expires>$2')
        .get(current.hash, Date.now())
    )?.email;
}
export async function endMailSession(store: Store, req: Request, res: Response) {
  const current = mailSession(req);
  if (current) await store.db.prepare('DELETE FROM mail_verified_sessions WHERE token_hash=$1').run(current.hash);
  res.clearCookie(cookieName, { path: cookiePath, httpOnly: true, sameSite: 'lax', secure: req.secure });
}
export async function establishMailSession(store: Store, req: Request, res: Response, email: string, scope: string) {
  const token = scope + '.' + randomBytes(32).toString('hex');
  await store.sessionTransaction(async () => {
    await store.db
      .prepare('DELETE FROM mail_verified_sessions WHERE expires<=$1 OR token_hash=$2')
      .run(Date.now(), mailSession(req)?.hash ?? '');
    await store.db
      .prepare('INSERT INTO mail_verified_sessions VALUES ($1,$2,$3)')
      .run(hash(token), email, Date.now() + lifetime);
  });
  res.cookie(cookieName, token, {
    path: cookiePath,
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: lifetime,
  });
}
