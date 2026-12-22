import { getLocale, translate } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { messageScopePath } from '../utils/messageRoutes';
import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { StanceRelation, StanceStake, StanceTag } from '../types';
import ThemeIcon from '../theme/ThemeIcon';

interface Props {
  userId: string;
  scopeMessageId?: string;
}

const TYPE_ICON: Record<string, ReactNode> = {
  AGREE: <ThemeIcon name="agree" fallback="👍" />, DISAGREE: <ThemeIcon name="disagree" fallback="👎" />,
  SELF_AGREE: <ThemeIcon name="agree" fallback="✍️" />,
};
const TYPE_LABEL: Record<string, string> = {
  get AGREE() { return translate('赞同'); }, get DISAGREE() { return translate('反对'); }, get SELF_AGREE() { return translate('赞同自己'); },
};
const TAG_TYPE_LABEL: Record<string, string> = {
  get RECOMMEND() { return translate('推荐'); }, get ARCHIVE() { return translate('冷藏'); },
};
const SUB_TYPE_LABEL: Record<string, string> = {
  get SPAM() { return translate('垃圾'); }, get OFFTOPIC() { return translate('跑题'); }, get LOWVALUE() { return translate('低质'); }, get IMPORTANT() { return translate('重要'); }, get CUSTOM() { return translate('自定义'); },
};
const MESSAGE_KIND_LABEL: Record<string, string> = {
  get TEXT() { return translate('文本消息'); }, get RELATION() { return translate('关系消息'); }, get ROUND() { return translate('结算轮次'); },
  get ROUND_RESULT() { return translate('结算结果'); }, get GOVERNANCE() { return translate('治理提案'); }, get CODE() { return translate('代码变更'); },
};
const RELATION_TYPE_LABEL: Record<string, string> = {
  get CLASSIFY() { return translate('分类'); }, get SUMMARY() { return translate('总结'); }, get MERGE() { return translate('归并'); }, get ARRANGE() { return translate('排列'); },
  get PROPOSAL() { return translate('提案'); }, get CODE_CHANGE() { return translate('代码变更'); }, get OPERATIONS() { return translate('运营'); },
  get AGREE() { return translate('赞同'); }, get DISAGREE() { return translate('反对'); }, get TAG() { return translate('标签'); },
  get REFERENCE() { return translate('引用'); }, get REPLY() { return translate('回复'); }, get CORRECT() { return translate('更正'); }, get ANNOTATION() { return translate('批注'); },
};

type TabKey = 'relations' | 'stakes' | 'tags';

const STANCE_PAGE_SIZE = 50;

/**
 * StanceHistoryPanel — 与会者表态历史面板
 * 站队（赞同/反对/赞同自己） + 立场（发消息消耗的贡献点） + 表态（标注）
 */
export default function StanceHistoryPanel({ userId, scopeMessageId }: Props) {
  const t = useTranslation();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [relations, setRelations] = useState<StanceRelation[]>([]);
  const [stakes, setStakes] = useState<StanceStake[]>([]);
  const [tags, setTags] = useState<StanceTag[]>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('relations');

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const firstPage = await api.getUserStances(userId, { scopeMessageId, page: 1, limit: STANCE_PAGE_SIZE });
      const pageCount = Math.max(
        1,
        Math.ceil(firstPage.pagination.totalRelations / STANCE_PAGE_SIZE),
        Math.ceil(firstPage.pagination.totalStakes / STANCE_PAGE_SIZE),
        Math.ceil(firstPage.pagination.totalTags / STANCE_PAGE_SIZE),
      );
      const remainingPages = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, index) =>
          api.getUserStances(userId, { scopeMessageId, page: index + 2, limit: STANCE_PAGE_SIZE })
        )
      );
      const pages = [firstPage, ...remainingPages];
      setRelations(pages.flatMap(page => page.stances.relations));
      setStakes(pages.flatMap(page => page.stances.stakes));
      setTags(pages.flatMap(page => page.stances.tags ?? []));
    } catch (e: unknown) {
      setError((e as Error)?.message ?? t('加载失败'));
    } finally {
      setLoading(false);
    }
  }, [userId, scopeMessageId]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div className="record-panel text-sm text-[color:var(--ink-6b7280)] p-4">{t('加载中...')}</div>;
  if (error) return <div className="record-panel text-sm text-[color:var(--ink-dc2626)] p-4">{error}</div>;

  const totalCount = relations.length + stakes.length + tags.length;
  if (totalCount === 0) {
    return (
      <div className="record-panel text-sm text-[color:var(--ink-6b7280)] p-4 space-y-2">
        <div>{t('暂无记录')}</div>
        <div className="text-xs text-[color:var(--ink-9ca3af)]">{t('赞同/反对记录在「站队」中，标注记录在「表态」中，其他消息消耗的贡献点记录在「立场」中。')}</div>
      </div>
    );
  }

  const TABS: { key: TabKey; label: string; count: number }[] = [
    { key: 'relations', label: t('站队'), count: relations.length },
    { key: 'stakes', label: t('立场'), count: stakes.length },
    { key: 'tags', label: t('表态'), count: tags.length },
  ];

  function navigateToRecord(recordScopeId: string | null, msgId: string, options?: { settlementId?: string | null; stakeId?: string | null; settlementType?: 'TRUTH' | 'VALUE' }) {
    const params = new URLSearchParams();
    params.set('msg', msgId);
    if (options?.settlementId) params.set('settlement', options.settlementId);
    if (options?.stakeId) params.set('stakeId', options.stakeId);
    if (options?.settlementType) params.set('settlementType', options.settlementType);
    navigate(`${messageScopePath(recordScopeId)}?${params}`);
  }

  return (
    <div className="record-panel space-y-3">
      <div className="flex gap-1 border-b border-[color:var(--line-e5e7eb)]">
        {TABS.map(tab => (
          <button key={tab.key} onClick={() => setActiveTab(tab.key)}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 transition-colors ${
              activeTab === tab.key ? 'border-[color:var(--line-6366f1-2)] text-[color:var(--ink-4338ca)]' : 'border-transparent text-[color:var(--ink-6b7280)] hover:text-[color:var(--ink-374151)]'
            }`}
          >
            {tab.label} ({tab.count})
          </button>
        ))}
      </div>

      <div className="space-y-2 max-h-96 overflow-auto">
        {activeTab === 'relations' && relations.map(r => {
          const scopeSuffix = scopeMessageId ? '' : ` · ${r.scopeTitle}`;
          const targetLabel = r.targetRelationType
            ? (RELATION_TYPE_LABEL[r.targetRelationType] ?? r.targetRelationType)
            : (MESSAGE_KIND_LABEL[r.messageKind] ?? r.messageKind);
          const detail = r.content
            ? (r.content.length > 60 ? r.content.slice(0, 60) + '…' : r.content)
            : `[${targetLabel}]`;
          return (
            <StanceCard
              key={`rel-${r.id}`}
              icon={TYPE_ICON[r.type] ?? '❓'}
              title={`${TYPE_LABEL[r.type] ?? r.type} · ${targetLabel}${scopeSuffix}`}
              subtitle={t('{0} 点 · {1} · {2}', r.amount, detail, r.targetMessageId?.slice(-8) ?? r.relationMessageId.slice(-8))}
              time={r.createdAt}
              onDoubleClick={() => navigateToRecord(r.scopeMessageId, r.relationMessageId, { settlementId: r.targetMessageId, stakeId: r.stakeId })}
            />
          );
        })}

        {activeTab === 'stakes' && stakes.map(s => {
          const scopeSuffix = scopeMessageId ? '' : ` · ${s.scopeTitle}`;
          const kindLabel = MESSAGE_KIND_LABEL[s.messageKind] ?? s.messageKind;
          const detail = s.content
            ? (s.content.length > 60 ? s.content.slice(0, 60) + '…' : s.content)
            : `[${kindLabel}]`;
          return (
            <StanceCard
              key={`stake-${s.id}`}
              icon="🔒"
              title={t('{0} · 消耗 {1} 点{2}', kindLabel, s.amount, scopeSuffix)}
              subtitle={`${detail} · ${s.messageId.slice(-8)}`}
              time={s.createdAt}
              onDoubleClick={() => navigateToRecord(s.scopeMessageId, s.messageId, { settlementId: s.messageId, stakeId: s.id })}
            />
          );
        })}

        {activeTab === 'tags' && tags.map(tag => {
          const typeLabel = TAG_TYPE_LABEL[tag.relationType] ?? tag.relationType;
          const reason = tag.subType
            ? (tag.subType === 'CUSTOM' && tag.customLabel ? tag.customLabel : (SUB_TYPE_LABEL[tag.subType] ?? tag.subType))
            : null;
          const scopeSuffix = scopeMessageId ? '' : ` · ${tag.scopeTitle}`;
          const targetIdShort = tag.targetMessageId?.slice(-8) ?? tag.relationMessageId.slice(-8);
          return (
            <StanceCard
              key={`tag-${tag.id}`}
              icon="🏷️"
              title={`${typeLabel}${reason ? ` · ${reason}` : ''}${scopeSuffix}`}
              subtitle={t('{0} 点 · {1}', tag.amount, targetIdShort)}
              time={tag.createdAt}
              onDoubleClick={() => navigateToRecord(tag.scopeMessageId, tag.relationMessageId, { settlementId: tag.targetMessageId, stakeId: tag.stakeId, settlementType: 'VALUE' })}
            />
          );
        })}
      </div>
    </div>
  );
}

/** Single stance entry card */
function StanceCard({
  icon, title, subtitle, time, highlight, onDoubleClick,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  time: string;
  highlight?: boolean;
  onDoubleClick: () => void;
}) {
  const t = useTranslation();
  return (
    <div
      className={`border rounded-lg px-3 py-2 cursor-pointer hover:shadow-sm transition-shadow bg-[color:var(--surface-fff)] ${highlight ? 'border-[color:var(--line-fcd34d)] bg-[color:var(--surface-fffbeb)]' : 'border-[color:var(--line-e5e7eb)]'}`}
      onDoubleClick={onDoubleClick}
      title={t('双击跳转到对应消息')}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-base">{icon}</span>
          <div>
            <div className="text-xs font-medium text-[color:var(--ink-1f2937)]">{title}</div>
            {subtitle && <div className="text-xs text-[color:var(--ink-6b7280)]">{subtitle}</div>}
          </div>
        </div>
        <span className="text-xs text-[color:var(--ink-9ca3af)]">
          {new Date(time).toLocaleString(getLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
    </div>
  );
}
