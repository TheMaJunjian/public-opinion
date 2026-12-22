import { useTranslation } from '../i18n/useTranslation';
import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { openFeishuMeeting } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { isFeishuDocumentAccessError } from '../utils/feishuDocumentAccess';
import { isFeishuSetupRequired } from '../utils/feishuSetup';
import type { ExportViewerRouteState } from '../utils/exportViewerSession';
import { FEISHU_ACCESS_CHANGED, FEISHU_ACCESS_DENIED, feishuAccountArchiveId, feishuSourceFromArchiveId, getFeishuInvite, type FeishuMeetingSource } from '../utils/feishuMeetingSource';
import { PageLoadingPrompt } from './WorkbenchStartup';

function VerifiedTable({ source, archiveId, children }: { source: FeishuMeetingSource; archiveId: string; children: ReactNode }) {
  const t = useTranslation();
  const { user, loading } = useAuth();
  const [generation, recheck] = useState(0);
  const [result, setResult] = useState<{ key: string; allowed: boolean; error?: string; documentAccess?: boolean; inviteRequired?: boolean; setupRequired?: boolean }>();
  const key = JSON.stringify([archiveId, user?.id, generation]);
  const { baseToken, tableId } = source;
  useEffect(() => {
    function sameTable(event: Event) {
      const table = (event as CustomEvent<FeishuMeetingSource>).detail;
      return !table || table.baseToken === baseToken && table.tableId === tableId;
    }
    function changed(event: Event) {
      if (sameTable(event)) recheck(value => value + 1);
    }
    function denied(event: Event) {
      if (!sameTable(event)) return;
      const detail = (event as CustomEvent).detail;
      const documentAccess = isFeishuDocumentAccessError(detail);
      const inviteRequired = detail?.code === 'FEISHU_INVITE_REQUIRED';
      setResult({ key, allowed: false, documentAccess, inviteRequired, error: documentAccess
        ? t('飞书应用暂时无法访问这张表。请在飞书中登录，并请表主确认应用的文档权限。')
        : inviteRequired ? t('这张表的讨论邀请已失效，请向表主索取新的邀请。') : t('当前无法继续访问这张表，请重新打开。') });
    }
    window.addEventListener(FEISHU_ACCESS_CHANGED, changed);
    window.addEventListener(FEISHU_ACCESS_DENIED, denied);
    return () => {
      window.removeEventListener(FEISHU_ACCESS_CHANGED, changed);
      window.removeEventListener(FEISHU_ACCESS_DENIED, denied);
    };
  }, [baseToken, tableId, key]);
  useEffect(() => {
    if (!user || loading) return;
    const controller = new AbortController();
    const table = { kind: 'feishu' as const, baseToken, tableId };
    openFeishuMeeting(table, getFeishuInvite(table), controller.signal).then(identity => {
      const expected = feishuAccountArchiveId(table, identity);
      if (!controller.signal.aborted) setResult({ key, allowed: expected === archiveId });
    }, cause => {
      if (!controller.signal.aborted) setResult({ key, allowed: false, setupRequired: isFeishuSetupRequired(cause),
        documentAccess: isFeishuDocumentAccessError(cause), inviteRequired: cause?.code === 'FEISHU_INVITE_REQUIRED',
        error: cause instanceof Error ? cause.message : t('无法连接飞书，请稍后重新加入。') });
    });
    return () => controller.abort();
  }, [archiveId, baseToken, tableId, key, loading, user]);
  if (loading || (user && result?.key !== key)) return <PageLoadingPrompt />;
  if (!user || !result?.allowed) return <Navigate replace to={'/feishu?' + new URLSearchParams({ base: baseToken, table: tableId })}
    state={user && result?.error ? { inviteError: result.error, feishuDocumentAccess: result.documentAccess,
      feishuInviteRequired: result.inviteRequired, feishuSetupRequired: result.setupRequired } : null} />;
  return children;
}

export default function FeishuViewerAccess({ children }: { children: ReactNode }) {
  const location = useLocation();
  const state = location.state as ExportViewerRouteState | null;
  const id = state?.viewerCacheRef?.archiveId;
  const source = feishuSourceFromArchiveId(id);
  if (id && source) return <VerifiedTable archiveId={id} source={source}>{children}</VerifiedTable>;
  if (id?.startsWith('feishu-table:')) return <Navigate replace to="/feishu" />;
  return children;
}
