import { getLocale, translate } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { messageScopePath } from '../utils/messageRoutes';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { AuditLogEntry } from '../types';

const ACTION_LABELS: Record<string, string> = {
  get USER_REGISTERED() { return translate('与会者注册'); },
  get MESSAGE_CREATED() { return translate('发布消息'); },
  get RELATION_CREATED() { return translate('建立关系'); },
  get RELATION_SUPERSEDED() { return translate('替换关系'); },
  get RELATION_TARGETS_UPDATED() { return translate('更新关系目标'); },
  get STAKE_PLACED() { return translate('押注'); },
  get ROUND_CREATED() { return translate('发起结算'); },
  get VOTE_CAST() { return translate('投票'); },
  get ROUND_SETTLED() { return translate('结算完成'); },
  get SETTLEMENT_CLAWBACK() { return translate('结算回滚'); },
  get POINT_MINTED() { return translate('贡献点铸造'); },
  get POINT_TRANSFERRED() { return translate('贡献点转移'); },
};

const ACTION_COLORS: Record<string, string> = {
  SETTLE: 'bg-[color:var(--surface-utility-amber-100)] text-[color:var(--ink-utility-amber-700)]',
  CLAW: 'bg-[color:var(--surface-utility-red-100)] text-[color:var(--ink-utility-red-700)]',
  STAKE: 'bg-[color:var(--surface-utility-green-100)] text-[color:var(--ink-utility-green-700)]',
  VOTE: 'bg-[color:var(--surface-utility-purple-100)] text-[color:var(--ink-utility-purple-700)]',
  ROUND: 'bg-[color:var(--surface-utility-orange-100)] text-[color:var(--ink-utility-orange-700)]',
  MINT: 'bg-[color:var(--surface-utility-emerald-100)] text-[color:var(--ink-utility-emerald-700)]',
};

function actionColor(action: string): string {
  for (const [key, cls] of Object.entries(ACTION_COLORS)) {
    if (action.includes(key)) return cls;
  }
  return 'bg-[color:var(--surface-utility-blue-100)] text-[color:var(--ink-utility-blue-700)]';
}

/** 生成可跳转链接的描述文字 */
function entityLinkLabel(entityType: string, entityId: string | null): string | null {
  if (!entityId) return null;
  const short = entityId.slice(-6);
  switch (entityType) {
    case 'Message': return translate('消息 #{0}', short);
    case 'User': return translate('与会者 #{0}', short);
    case 'Stake': return translate('押注 #{0}', short);
    case 'VoteStake': return translate('投票 #{0}', short);
    case 'SettlementRound': return translate('轮次 #{0}', short);
    case 'Relation': return translate('关系 #{0}', short);
    case 'PointTransaction': return translate('积分 #{0}', short);
    default: return `${entityType} #${short}`;
  }
}

/** 结算相关 action：跳转时带 roundId 以自动展开对应轮次 */
const SETTLEMENT_ACTIONS = new Set([
  'ROUND_CREATED', 'VOTE_CAST', 'ROUND_SETTLED', 'SETTLEMENT_CLAWBACK',
]);

/** 根据 entityType + entityId + details 生成跳转 URL */
function resolveNavUrl(e: AuditLogEntry): string | null {

  const d = e.data?.details as Record<string, unknown> | undefined;

  // 优先从 details 取 messageId（结算/关系类 action 都有）
  // 其次：Message 实体的 entityId 就是消息 ID
  // 最后：Relation 实体的 entityId 是关系消息 ID，可作为跳转目标
  const msgId = (d?.messageId as string)
    || (e.entityType === 'Message' && e.entityId ? e.entityId : undefined)
    || (e.entityType === 'Relation' && e.entityId ? e.entityId : undefined);

  if (!msgId) return messageScopePath(e.scopeMessageId);

  const params = new URLSearchParams();
  params.set('msg', msgId);

  // 结算相关记录：设 settlement 参数以触发 SettlementPanel 展开
  const roundId = d?.roundId as string | undefined;
  if (roundId && SETTLEMENT_ACTIONS.has(e.action)) {
    params.set('settlement', msgId);
    params.set('highlightRound', roundId);
  }

  return `${messageScopePath(e.scopeMessageId)}?${params.toString()}`;
}

export default function AuditLogView({ scopeMessageId }: { scopeMessageId?: string }) {
  const t = useTranslation();
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [filterAction, setFilterAction] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    setLoading(true);
    api.getAuditLogs({ scopeMessageId, page, limit: 30, action: filterAction || undefined })
      .then(r => setEntries(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [scopeMessageId, page, filterAction]);

  return (
    <div className="record-panel border border-[color:var(--line-e5e7eb)] rounded-lg p-4 bg-[color:var(--surface-fff)]">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold text-[color:var(--ink-1f2937)] text-sm">{t('📋 审计日志')}</h3>
        <select
          value={filterAction}
          onChange={e => { setFilterAction(e.target.value); setPage(1); }}
          className="text-xs border border-[color:var(--line-d1d5db)] rounded px-2 py-0.5 bg-[color:var(--surface-fff)]"
        >
          <option value="">{t('全部操作')}</option>
          {Object.entries(ACTION_LABELS).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
      </div>
      {loading ? (
        <div className="text-sm text-[color:var(--ink-6b7280)]">{t('加载中...')}</div>
      ) : entries.length === 0 ? (
        <div>
          <div className="text-sm text-[color:var(--ink-9ca3af)]">{t('暂无记录')}</div>
          <div className="text-xs text-[color:var(--ink-6b7280)] mt-1">{t('系统尚无操作记录。当你或他人进行发消息、押注、发起结算、投票等操作后，所有记录会在此透明展示，任何人都可查阅。')}</div>
        </div>
      ) : (
        <div className="space-y-1 max-h-96 overflow-y-auto text-xs">
          {entries.map(e => (
            <div key={e.id}>
              <div
                className="flex items-center gap-2 py-1 border-b border-[color:var(--line-f3f4f6)] cursor-pointer hover:bg-[color:var(--surface-f9fafb)]"
                onClick={() => setExpandedId(expandedId === e.id ? null : e.id)}
              >
                <span className="text-[color:var(--ink-9ca3af)] w-20 flex-shrink-0">
                  {new Date(e.createdAt).toLocaleTimeString(getLocale())}
                </span>
                <span className={`px-1.5 py-0.5 rounded text-xs font-medium flex-shrink-0 ${actionColor(e.action)}`}>
                  {ACTION_LABELS[e.action] ?? e.action}
                </span>
                <span className="text-[color:var(--ink-4b5563)] truncate flex-1">
                  {e.data?.summary ?? e.actor?.username ?? t('系统')}
                </span>
                {e.entityId && (
                  <button
                    onClick={ev => {
                      ev.stopPropagation();
                      const url = resolveNavUrl(e);
                      if (url) navigate(url);
                    }}
                    className="text-[color:var(--ink-3b82f6)] hover:text-[color:var(--ink-1d4ed8)] flex-shrink-0 text-xs font-medium"
                    title={t('查看对应消息')}
                  >{t('查看 →')}</button>
                )}
              </div>
              {expandedId === e.id && (
                <div className="ml-24 mb-1 p-2 bg-[color:var(--surface-f9fafb)] rounded text-xs text-[color:var(--ink-4b5563)]">
                  <div className="flex items-center gap-3 mb-1">
                    <span className="text-[color:var(--ink-9ca3af)]">{e.actor?.username ?? t('系统')}</span>
                    {e.entityType && e.entityId && (
                      <span className="text-[color:var(--ink-6b7280)]">
                        {entityLinkLabel(e.entityType, e.entityId)}
                      </span>
                    )}
                    {e.entityId && (
                      <button
                        onClick={() => {
                          const url = resolveNavUrl(e);
                          if (url) navigate(url);
                        }}
                        className="text-[color:var(--ink-3b82f6)] hover:text-[color:var(--ink-1d4ed8)]"
                      >{t('查看 →')}</button>
                    )}
                  </div>
                  {e.data?.details && Object.keys(e.data.details).length > 0 && (
                    <pre className="mt-1 text-[color:var(--ink-6b7280)] overflow-x-auto max-h-32">
                      {JSON.stringify(e.data.details, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2 mt-2">
        <button
          onClick={() => setPage(p => Math.max(1, p - 1))}
          disabled={page <= 1}
          className="px-2 py-1 text-xs border rounded disabled:opacity-50"
        >{t('上一页')}</button>
        <button
          onClick={() => setPage(p => p + 1)}
          className="px-2 py-1 text-xs border rounded"
        >{t('下一页')}</button>
      </div>
    </div>
  );
}
