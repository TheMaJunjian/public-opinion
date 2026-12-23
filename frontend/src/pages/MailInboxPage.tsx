import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { MailInboxItem } from '@gonglun/core';
import { mailRequest, markMailSession, type MailAccountStatus } from '../utils/mailMeeting';
import { dialogStyles } from '../components/dialogStyles';
import '../components/ExportViewerModal.css';

export default function MailInboxPage() {
  const t = useTranslation();
  const [account, setAccount] = useState<MailAccountStatus>();
  const [items, setItems] = useState<MailInboxItem[]>();
  const [switching, setSwitching] = useState(false);
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const [error, setError] = useErrorNotice(),
    [busy, setBusy] = useState(false),
    [reload, setReload] = useState(0);
  useEffect(() => {
    if (switching) return;
    const controller = new AbortController(),
      { signal } = controller;
    let timer: number;
    async function list() {
      try {
        setItems(await mailRequest<MailInboxItem[]>('/inbox', undefined, signal));
      } catch (e) {
        if (!signal.aborted) setError(e instanceof Error ? e : '读取邀请失败。');
      } finally {
        if (!signal.aborted) timer = window.setTimeout(list, 8000);
      }
    }
    void mailRequest<MailAccountStatus>('/account', undefined, signal)
      .then(async (info) => {
        if (signal.aborted) return;
        setAccount(info);
        if (info.connected) {
          try {
            setItems(await mailRequest<MailInboxItem[]>('/inbox/refresh', {}, signal));
          } catch (e) {
            if (!signal.aborted) setError(e instanceof Error ? e : '收取邀请失败。');
          }
          if (!signal.aborted) void list();
        }
      })
      .catch((e) => {
        if (!signal.aborted) setError(e instanceof Error ? e : '读取邀请失败。');
      });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [reload, switching]);
  async function connect(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await mailRequest('/account/connect', { email, password });
      setPassword('');
      setSwitching(false);
      markMailSession();
      setItems(undefined);
      setReload((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e : '连接邮箱失败。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="viewer-source feishu-meeting-entry" aria-labelledby="mail-inbox-title">
      <h2 id="mail-inbox-title">{t('我的邮箱邀请')}</h2>
      {account?.enabled === false ? (
        <p>{t('本站尚未启用邮箱存储。')}</p>
      ) : account?.connected && !switching ? (
        <>
          <p>{account.email}</p>
          <button
            type="button"
            style={dialogStyles.button}
            onClick={() => {
              setError('');
              setItems(undefined);
              setReload((n) => n + 1);
            }}
          >{t('收取邀请和回信')}</button>
          {!items ? (
            <p role="status">{t('正在收取邀请…')}</p>
          ) : items.length ? (
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <Link to={'/mail/' + item.id}>{item.title}</Link> · {item.owner} ·{' '}
                  {item.state === 'waiting'
                    ? t('等待归档端确认')
                    : item.state === 'member'
                      ? t('已加入')
                      : t('待加入')}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('这个邮箱暂时没有收到讨论邀请。')}</p>
          )}
          <button
            type="button"
            style={dialogStyles.button}
            onClick={() => {
              setSwitching(true);
              setItems(undefined);
              setError('');
            }}
          >{t('连接其他邮箱')}</button>
        </>
      ) : account ? (
        <form className="cloud-source-form" onSubmit={connect}>
          <p>{t('连接收到邀请的邮箱，公论会自动识别邀请和同步邮件。')}</p>
          <label className="cloud-source-label">{t('受邀邮箱')}<input
              required
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={dialogStyles.input}
            />
          </label>
          <label className="cloud-source-label">{t('邮箱客户端授权码')}<input
              required
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={dialogStyles.input}
            />
          </label>
          <small>{t('请在邮箱开启 IMAP 和 SMTP。支持 {0}。', account.domains.join(t('、')))}</small>
          <button disabled={busy} style={dialogStyles.primaryButton}>
            {busy ? t('正在连接…') : t('连接并收取邀请')}
          </button>
        </form>
      ) : (
        <p role="status">{t('正在读取邮箱设置…')}</p>
      )}
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            onClick={() => {
              setError('');
              setReload((n) => n + 1);
            }}
          >{t('重试')}</button>
        </p>
      )}
      <Link to="/mail">{t('创建邮箱讨论')}</Link>
    </section>
  );
}
