import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { MailMeetingAccess, MailMeetingIdentity } from '@gonglun/core';
import { dialogStyles } from '../components/dialogStyles';
import {
  mailMeetingStart,
  mailRequest,
  markMailSession,
  readMailAccess,
  type MailAccountStatus,
} from '../utils/mailMeeting';
import { createExportViewerState } from '../utils/exportViewerSession';
import { prepareMeetingViewer } from '../utils/prepareMeetingViewer';
import '../components/ExportViewerModal.css';

function Entry({ id }: { id?: string }) {
  const navigate = useNavigate();
  const [account, setAccount] = useState<MailAccountStatus>();
  const [access, setAccess] = useState<MailMeetingAccess>();
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [name, setName] = useState(''),
    [title, setTitle] = useState('');
  const [code, setCode] = useState(''),
    [sent, setSent] = useState(false),
    [other, setOther] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  const [creationId] = useState(() => crypto.randomUUID());
  const controller = useRef<AbortController>();
  async function open(identity: MailMeetingIdentity, signal: AbortSignal) {
    const start = await mailMeetingStart(identity);
    const { data, navigation } = await prepareMeetingViewer(
      start,
      { kind: 'mail', meetingId: identity.meetingId, speakerId: identity.speakerId },
      signal,
    );
    signal.throwIfAborted();
    window.dispatchEvent(new Event('prepare-export-viewer'));
    navigate('/viewer', { replace: true, state: createExportViewerState(data, navigation) });
  }
  useEffect(() => {
    const operation = new AbortController();
    controller.current = operation;
    const { signal } = operation;
    setError('');
    void (async () => {
      if (!id) {
        setAccount(await mailRequest<MailAccountStatus>('/account', undefined, signal));
        return;
      }
      const result = await readMailAccess(id, signal);
      signal.throwIfAborted();
      if (result.state === 'member') await open(result.identity, signal);
      else {
        setAccess(result);
        if (result.state === 'invited') {
          setEmail(result.email);
          setName(result.suggestedName ?? '');
          setError(result.error ?? '');
        }
      }
    })().catch((cause) => {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : '无法打开邮箱讨论。');
    });
    return () => operation.abort();
    // The route recreates Entry when the meeting ID changes.
  }, [id, retry]);
  useEffect(() => {
    if (access?.state !== 'waiting') return;
    const timer = window.setInterval(() => setRetry((n) => n + 1), 5000);
    return () => window.clearInterval(timer);
  }, [access?.state]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !controller.current) return;
    const { signal } = controller.current;
    setBusy(true);
    setError('');
    try {
      if (!id) {
        await mailRequest(
          '/meetings',
          {
            id: creationId,
            title,
            name,
            ...(!account?.connected || other ? { account: { email, password } } : {}),
          },
          signal,
        );
        setPassword('');
        markMailSession();
        navigate('/mail/' + creationId, { replace: true });
      } else if (access?.state === 'invited') {
        if (access.viaEmail) {
          const result = await mailRequest<MailMeetingAccess>('/' + id + '/join', { name }, signal);
          if (result.state === 'member') await open(result.identity, signal);
          else setAccess(result);
        } else {
          const identity = await mailRequest<MailMeetingIdentity>('/' + id + '/join', { name }, signal);
          await open(identity, signal);
        }
      } else if (sent) {
        await mailRequest('/' + id + '/verify', { email, code }, signal);
        markMailSession();
        setRetry((value) => value + 1);
      } else {
        await mailRequest('/' + id + '/code', { email }, signal);
        setSent(true);
      }
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : '操作失败，请重试。');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const connecting = !id ? !account : !access;
  return (
    <section className="viewer-source feishu-meeting-entry" aria-labelledby="mail-meeting-title">
      <h2 id="mail-meeting-title">
        {id ? (access?.state === 'invited' ? access.title : '加入邮箱讨论') : '创建邮箱讨论'}
      </h2>
      {connecting ? (
        error ? (
          <button style={dialogStyles.button} onClick={() => setRetry((value) => value + 1)}>
            重试
          </button>
        ) : (
          <p role="status">正在打开讨论…</p>
        )
      ) : account?.enabled === false ? (
        <p role="status">本站尚未启用邮箱存储。站点管理员需设置 MAIL_MEETING_KEY 后重启服务。</p>
      ) : access?.state === 'waiting' ? (
        <p role="status">
          {access.status.error ??
            (access.status.joinSent
              ? '入会请求已发送，等待归档端确认。'
              : '入会请求已排队，等待归档端确认。')}
          收到回信后会自动进入讨论，可以稍后从「我的邮箱邀请」回来。
        </p>
      ) : (
        <form className="cloud-source-form" onSubmit={(event) => void submit(event)}>
          {!id && (
            <>
              <label className="cloud-source-label">
                讨论名称
                <input
                  style={dialogStyles.input}
                  required
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              {account?.connected && (
                <label>
                  <input type="checkbox" checked={other} onChange={(e) => setOther(e.target.checked)} />{' '}
                  使用其他归档邮箱（当前为 {account.email}）
                </label>
              )}
            </>
          )}
          {((!id && (!account?.connected || other)) || (id && access?.state === 'verify')) && (
            <>
              <label className="cloud-source-label">
                {id ? '受邀邮箱' : '归档邮箱'}
                <input
                  style={dialogStyles.input}
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setCode('');
                    setSent(false);
                  }}
                />
              </label>
              {!id && (
                <>
                  <label className="cloud-source-label">
                    邮箱客户端授权码
                    <input
                      style={dialogStyles.input}
                      type="password"
                      required
                      autoComplete="off"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </label>
                  <small>
                    支持 {account?.domains.join('、')}。请在邮箱开启 IMAP 和
                    SMTP，使用客户端授权码或应用专用密码连接。
                  </small>
                </>
              )}
            </>
          )}
          {id && access?.state === 'verify' && sent && (
            <>
              <label className="cloud-source-label">
                邮箱验证码
                <input
                  style={dialogStyles.input}
                  required
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <small>请查收受邀邮箱中的六位验证码。验证码十分钟有效，一分钟后可重发。</small>
              <button
                style={dialogStyles.button}
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    await mailRequest('/' + id + '/code', { email });
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : '发送失败');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                重新发送验证码
              </button>
            </>
          )}
          {(!id || access?.state === 'invited') && (
            <label className="cloud-source-label">
              显示名
              <input
                style={dialogStyles.input}
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          {id && <small>加入后可查看本场讨论的全部历史发言。</small>}
          <button type="submit" style={dialogStyles.primaryButton} disabled={busy}>
            {busy
              ? '正在处理…'
              : !id
                ? '创建并进入讨论'
                : access?.state === 'invited'
                  ? '加入讨论'
                  : sent
                    ? '验证邮箱'
                    : '获取验证码'}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="viewer-source-error">
          {error}
        </p>
      )}
      <Link to="/mail/inbox">我的邮箱邀请</Link>
      <Link to="/">返回首页</Link>
    </section>
  );
}
export default function MailMeetingPage() {
  const { id } = useParams();
  return <Entry key={id ?? 'new'} id={id} />;
}
