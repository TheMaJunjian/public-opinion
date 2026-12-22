import { useTranslation } from '../i18n/useTranslation';
import { useRef, useState, type FormEvent } from 'react';
import type { MailMeetingIdentity } from '@gonglun/core';
import { mailRequest } from '../utils/mailMeeting';
import { dialogStyles } from './dialogStyles';
import PromptModal from './PromptModal';

type Publish = () => Promise<string>;
function InvitationForm({ identity, publish }: { identity: MailMeetingIdentity; publish?: Publish }) {
  const t = useTranslation();
  const [recipients, setRecipients] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [entryId, setEntryId] = useState<string>();
  const inFlight = useRef(false);
  async function invite(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const emails = [
      ...new Set(
        recipients
          .trim()
          .split(/[\s,;，；]+/)
          .filter(Boolean),
      ),
    ];
    if (
      !emails.length ||
      emails.length > 50 ||
      emails.some((email) => !/^\S+@[^\s@]+\.[^\s@]+$/.test(email))
    ) {
      setError(t('请填写有效的收件邮箱，每次最多邀请 50 人。'));
      return;
    }
    inFlight.current = true;
    setError('');
    setNotice('');
    setBusy(true);
    let savedId = entryId;
    try {
      if (publish && !savedId) {
        savedId = await publish();
        setEntryId(savedId);
      }
      const result = await mailRequest<{ count: number; remaining?: string[] }>(
        '/' + identity.meetingId + '/invite',
        {
          recipients: emails,
          entryId: savedId,
        },
      );
      if (result.remaining?.length) {
        setRecipients(result.remaining.join(', '));
        setError(t('已发给 ') + result.count + t(' 位成员。请重试输入框中剩余的地址。'));
        return;
      }
      setNotice(t('邀请已发给 ') + result.count + t(' 位成员。'));
      setRecipients('');
    } catch (cause) {
      setError(
        (savedId ? t('发言已归档，可单独重试邀请。') : '') +
          (cause instanceof Error ? cause.message : t('请稍后重试。')),
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void invite(event)} className="cloud-source-form">
      <label className="cloud-source-label">{t('受邀邮箱')}<input
          required
          value={recipients}
          disabled={busy}
          placeholder={t('多个邮箱用逗号分隔')}
          style={dialogStyles.input}
          onChange={(event) => setRecipients(event.target.value)}
        />
      </label>
      <small>{t('受邀人验证邮箱后可查看本场讨论的全部历史发言。')}</small>
      <button type="submit" disabled={busy || !!(publish && notice)} style={dialogStyles.primaryButton}>
        {busy
          ? t('正在处理…')
          : notice && publish
            ? t('邀请已发送')
            : entryId
              ? t('重试邀请')
              : publish
                ? t('确认发表并邀请')
                : t('邀请成员')}
      </button>
      {notice && <small role="status">{notice}</small>}
      {error && <small role="alert">{error}</small>}
    </form>
  );
}

export function MailComposerInvite({
  identity,
  enabled,
  publish,
}: {
  identity: MailMeetingIdentity;
  enabled: boolean;
  publish: Publish;
}) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="workbench-action"
        style={dialogStyles.button}
        disabled={!enabled}
        onClick={() => setOpen(true)}
      >{t('发表并邀请')}</button>
      {open && (
        <PromptModal
          open
          closeOnly
          title={t('发表并邀请')}
          onConfirm={() => setOpen(false)}
          message={<InvitationForm identity={identity} publish={publish} />}
        />
      )}
    </>
  );
}

export default function MailMeetingExchange({
  identity,
  syncNow,
}: {
  identity: MailMeetingIdentity;
  syncNow: () => Promise<void> | undefined;
}) {
  const t = useTranslation();
  return (
    <>
      {identity.owner && <small>{t('受邀人在自己的公论打开「我的邮箱邀请」，连接收件邮箱后即可加入。')}</small>}
      <button type="button" style={dialogStyles.button} onClick={() => void syncNow()}>{t('立即同步')}</button>
      {identity.owner && <InvitationForm identity={identity} />}
    </>
  );
}
