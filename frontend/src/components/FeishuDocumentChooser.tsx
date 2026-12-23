import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getFeishuStatus } from '../api/client';
import { feishuJoinPath, parseFeishuEntry, startFeishuDocumentOpen } from '../utils/feishuInvitation';
import { setFeishuInvite } from '../utils/feishuMeetingSource';
import { rememberFeishuDocumentHost, rememberFeishuDocumentLink } from '../utils/feishuDocumentAccess';
import { dialogStyles } from './dialogStyles';
import FeishuSetupDialog from './FeishuSetupDialog';

export default function FeishuDocumentChooser({ disabled = false, expanded = false, onSelect }: {
  disabled?: boolean; expanded?: boolean; onSelect?: () => void;
}) {
  const t = useTranslation();
  const navigate = useNavigate();
  const [link, setLink] = useState('');
  const [error, setError] = useErrorNotice();
  const [privateMeeting, setPrivateMeeting] = useState(false);
  const [disclosed, setDisclosed] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [checkingAgain, setCheckingAgain] = useState(false);
  const [retryMessage, setRetryMessage] = useState('');
  const checking = useRef<AbortController>();
  const submitted = useRef(false);
  const opening = useRef(false);
  const visible = expanded || disclosed;
  let isDocument = false;
  try { isDocument = !!parseFeishuEntry(link).document; } catch { /* Validate when submitted. */ }

  function openTable() {
    if (disabled || opening.current) return;
    try {
      const selected = parseFeishuEntry(link);
      if (selected.document) rememberFeishuDocumentLink(link, selected.source);
      if (selected.documentHost) rememberFeishuDocumentHost(selected.source, selected.documentHost);
      if (selected.invite) setFeishuInvite(selected.source, selected.invite);
      const path = selected.document ? startFeishuDocumentOpen(selected.source, privateMeeting) : feishuJoinPath(selected.source);
      opening.current = true;
      navigate(path);
      onSelect?.();
    } catch (cause) {
      opening.current = false;
      setError(cause instanceof Error ? cause : '请检查飞书数据表链接。');
    }
  }
  async function checkSetup(signal: AbortSignal): Promise<boolean> {
    const { enabled } = await getFeishuStatus(signal);
    signal.throwIfAborted();
    if (typeof enabled !== 'boolean') throw new Error(t('无法确认飞书配置状态。'));
    setSetupRequired(!enabled);
    setSetupOpen(!enabled);
    return enabled;
  }
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    checking.current = controller;
    // The open operation remains authoritative if the status endpoint is offline.
    void checkSetup(controller.signal).catch(() => {});
    return () => { checking.current?.abort(); };
  }, [visible]);

  async function retrySetup() {
    checking.current?.abort();
    const controller = new AbortController();
    checking.current = controller;
    setCheckingAgain(true);
    setRetryMessage('');
    try {
      const enabled = await checkSetup(controller.signal);
      if (controller.signal.aborted) return;
      if (!enabled) setRetryMessage(t('服务器仍未加载飞书凭证。保存配置并重新启动服务后，再点重试。'));
      else {
        setError('');
        if (submitted.current) openTable();
      }
    } catch {
      if (!controller.signal.aborted) {
        setSetupOpen(true);
        setRetryMessage(t('暂时无法连接公论服务器，请恢复连接后重试。'));
      }
    } finally { if (!controller.signal.aborted) setCheckingAgain(false); }
  }

  function closeSetup() {
    checking.current?.abort();
    submitted.current = false;
    setSetupOpen(false);
    setCheckingAgain(false);
    setRetryMessage('');
  }

  const form = <form onSubmit={event => {
    event.preventDefault();
    if (setupRequired) { submitted.current = true; void retrySetup(); }
    else openTable();
  }} className="cloud-source-form">
    <label className="cloud-source-label">{t('飞书数据表或公论邀请链接')}<input required disabled={disabled} value={link} onChange={event => { setLink(event.target.value); setError(''); setPrivateMeeting(false); }}
        inputMode="url" autoCapitalize="none" spellCheck={false} style={dialogStyles.input}
        onPaste={event => {
          const pasted = event.clipboardData.getData('text/plain');
          if (!/[\r\n]/.test(pasted)) return;
          event.preventDefault();
          const field = event.currentTarget;
          setLink(link.slice(0, field.selectionStart ?? 0) + pasted.replace(/[\r\n]+/g, ' ') + link.slice(field.selectionEnd ?? link.length));
          setError(''); setPrivateMeeting(false);
        }}
        placeholder={t('粘贴链接或整段分享文字')} />
    </label>
    <small>{t('首次打开已授权的空表时，公论会自动创建讨论。{0}', privateMeeting ? t('请在工作台复制邀请链接给参与者。') : t('默认持表链接并登录公论的人可以加入。'))}</small>
    <button type="submit" disabled={disabled || !link.trim()} style={dialogStyles.primaryButton}>{t('打开讨论')}</button>
    {error && <small role="alert" className="viewer-source-error">{error}</small>}
    {setupRequired && <button type="button" onClick={() => setSetupOpen(true)} style={dialogStyles.button}>{t('查看飞书配置步骤')}</button>}
    {isDocument && <details><summary>{t('新讨论的加入方式')}</summary>
      <label><input type="checkbox" checked={privateMeeting} disabled={disabled}
        onChange={event => setPrivateMeeting(event.target.checked)} />{t(' 仅限持公论邀请链接的人加入')}</label>
    </details>}
  </form>;
  return <>
    {expanded ? form : <details onToggle={event => {
      if (event.target === event.currentTarget) {
        setDisclosed(event.currentTarget.open);
        if (!event.currentTarget.open) closeSetup();
      }
    }}><summary className="viewer-source-action">{t('使用飞书云文档')}</summary>{form}</details>}
    <FeishuSetupDialog open={visible && setupOpen} checking={checkingAgain} retryMessage={retryMessage}
      onClose={closeSetup} onRetry={() => void retrySetup()} />
  </>;
}
