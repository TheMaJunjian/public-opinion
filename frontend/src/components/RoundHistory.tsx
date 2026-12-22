import { getLocale } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { api } from '../api';
import type { SettlementRoundItem } from '../types';

interface Props {
  messageId: string;
  compact?: boolean;
}

/**
 * RoundHistory — 结算轮次历史与推翻链展示
 */
export default function RoundHistory({ messageId, compact = false }: Props) {
  const t = useTranslation();
  const [rounds, setRounds] = useState<SettlementRoundItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedRound, setExpandedRound] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await api.getMessageRounds(messageId);
      setRounds(data.data);
    } catch (e: unknown) {
      setError((e as Error)?.message ?? t('加载失败'));
    } finally {
      setLoading(false);
    }
  }, [messageId]);

  useLayoutEffect(() => { load(); }, [load]);

  function resultLabel(result: string | null): string {
    if (!result) return '—';
    const labels: Record<string, string> = { TRUE: 'TRUE', FALSE: 'FALSE', UNKNOWN: 'UNKNOWN' };
    return labels[result] ?? result;
  }

  function resultColor(result: string | null): string {
    if (!result) return 'text-[color:var(--ink-utility-gray-400)]';
    if (result === 'TRUE') return 'text-[color:var(--ink-utility-green-700)]';
    if (result === 'FALSE') return 'text-[color:var(--ink-utility-red-700)]';
    return 'text-[color:var(--ink-utility-amber-700)]';
  }

  function statusLabel(status: string): string {
    const labels: Record<string, string> = {
      OPEN: t('待投票'), VOTING: t('投票中'), SETTLED: t('已结算'), CANCELLED: t('已取消'),
    };
    return labels[status] ?? status;
  }

  // Build chain order: follow previousRoundId links
  const chain = buildChain(rounds);

  if (loading) {
    return <div className="text-xs text-[color:var(--text-muted)] py-2">{t('加载结算历史...')}</div>;
  }

  if (error) {
    return <div className="text-xs text-[color:var(--ink-f87171)] py-2">{error}</div>;
  }

  if (rounds.length === 0) {
    return <div className="text-xs text-[color:var(--text-muted)] py-2">{t('暂无结算记录')}</div>;
  }

  if (compact) {
    // Compact view: just show latest result
    const latest = rounds.filter(r => r.status === 'SETTLED')[0];
    if (!latest) return <span className="text-xs text-[color:var(--text-muted)]">{t('未结算')}</span>;
    return (
      <span className={`round-history text-xs font-semibold ${resultColor(latest.result)}`}>
        {resultLabel(latest.result)}
      </span>
    );
  }

  return (
    <div className="round-history space-y-2">
      {/* Chain visualization */}
      <div className="flex flex-col gap-1 text-xs">
        <div className="flex items-center gap-1 flex-wrap">
          {chain.map((round, idx) => (
            <span key={round.id} className="inline-flex items-center gap-1">
              {idx > 0 && <ChainArrow rounds={rounds} currentRound={round} />}
              <button
                onDoubleClick={(e) => { e.stopPropagation(); setExpandedRound(expandedRound === round.id ? null : round.id); }}
                className={`px-2 py-0.5 rounded-full border text-xs font-mono transition-colors cursor-pointer select-none ${
                  round.status === 'SETTLED'
                    ? `border-[color:var(--line-d1d5db)] ${resultColor(round.result)} bg-[color:var(--surface-card)] hover:bg-[color:var(--surface-panel)]`
                    : round.status === 'VOTING'
                      ? 'border-[color:var(--line-a5b4fc)] text-[color:var(--ink-4f46e5)] bg-[color:var(--surface-eef2ff-2)]'
                      : 'border-[color:var(--border-default)] text-[color:var(--ink-6b7280-3)] bg-[color:var(--surface-panel)]'
                }`}
                title={`${statusLabel(round.status)} · ${resultLabel(round.result)}`}
              >
                {round.status === 'CANCELLED' && '⊘'}
                {resultLabel(round.result)}
              </button>
            </span>
          ))}
        </div>
        {/* Per-round settlement summaries */}
        {chain.some(r => r.status === 'SETTLED' && r.result && r.result !== 'UNKNOWN') && (
          <div className="space-y-0.5">
            {chain.filter(r => r.status === 'SETTLED' && r.result && r.result !== 'UNKNOWN').map(r => (
              <RoundFlowSummary key={r.id} round={r} />
            ))}
          </div>
        )}
      </div>

      {/* Expanded round detail */}
      {expandedRound && (
        <RoundDetail
          roundId={expandedRound}
          messageId={messageId}
          round={rounds.find(r => r.id === expandedRound) ?? null}
          onClose={() => setExpandedRound(null)}
        />
      )}
    </div>
  );
}

/** Build chain from linked list of rounds */
function buildChain(rounds: SettlementRoundItem[]): SettlementRoundItem[] {
  const byId = new Map(rounds.map(r => [r.id, r]));

  // Find the head (round that no other round points to via previousRoundId)
  let head = rounds.find(r => !r.previousRoundId || !byId.has(r.previousRoundId));
  if (!head) head = rounds[rounds.length - 1]; // fallback

  const chain: SettlementRoundItem[] = [];
  const visited = new Set<string>();
  let cur: SettlementRoundItem | undefined = head;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    chain.push(cur);
    // Find next round that has this round as previous
    cur = rounds.find(r => r.previousRoundId === cur!.id && !visited.has(r.id));
  }

  return chain;
}

/** Expanded detail for a single round */
function RoundDetail({ roundId, messageId, round, onClose }: {
  roundId: string;
  messageId: string;
  round: SettlementRoundItem | null;
  onClose: () => void;
}) {
  const t = useTranslation();
  const [detail, setDetail] = useState<SettlementRoundItem | null>(round);
  const [loading, setLoading] = useState(!round);
  const [stakes, setStakes] = useState<Array<{ id: string; side: string; amount: number; createdAt: string; user: { username: string } }>>([]);
  const [stakesLoading, setStakesLoading] = useState(false);
  const [prevRoundWeights, setPrevRoundWeights] = useState<{ TRUE: number; FALSE: number } | null>(null);
  const [prevRoundResult, setPrevRoundResult] = useState<SettlementRoundItem['result']>(null);

  useEffect(() => {
    if (detail?.votes) return;
    setLoading(true);
    api.getRoundDetail(roundId)
      .then(d => { setDetail(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, [roundId, detail?.votes]);

  // Fetch stakes for the message
  useEffect(() => {
    setStakesLoading(true);
    api.getMessageStakes(messageId)
      .then(s => { setStakes(s.stakes); setStakesLoading(false); })
      .catch(() => setStakesLoading(false));
  }, [messageId]);

  // Fetch previous round's settlement weights for clawback display
  useEffect(() => {
    if (detail?.previousRoundId) {
      api.getRoundDetail(detail.previousRoundId)
        .then(d => {
          setPrevRoundWeights(d.weights ?? null);
          setPrevRoundResult(d.result);
        })
        .catch(() => {
          setPrevRoundWeights(null);
          setPrevRoundResult(null);
        });
    }
  }, [detail?.previousRoundId]);

  if (!detail) {
    return (
      <div className="bg-[color:var(--surface-panel)] border border-[color:var(--border-default)] rounded-lg p-3 text-xs">
        {loading ? t('加载中...') : t('无法加载轮次详情')}
        <button onClick={onClose} className="ml-2 text-[color:var(--ink-4f46e5-2)] hover:underline">{t('关闭')}</button>
      </div>
    );
  }

  const weights = detail.weights ?? { TRUE: 0, FALSE: 0, UNKNOWN: 0 };
  const totalWeight = weights.TRUE + weights.FALSE + weights.UNKNOWN;

  return (
    <div className="bg-[color:var(--surface-panel)] border border-[color:var(--border-default)] rounded-lg p-3 space-y-2">
      <div className="flex items-center justify-between">
          <div className="text-xs font-mono text-[color:var(--text-secondary)]">{detail.id}</div>
        <button onClick={onClose} className="text-xs text-[color:var(--text-muted)] hover:text-[color:var(--text-secondary)]">✕</button>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="text-[color:var(--text-muted)]">{t('状态: ')}<span className="font-semibold text-[color:var(--text-primary)]">{detail.status}</span></div>
        <div className="text-[color:var(--text-muted)]">{t('结果: ')}<span className={`font-semibold ${detail.result === 'TRUE' ? 'text-[color:var(--ink-4ade80)]' : detail.result === 'FALSE' ? 'text-[color:var(--ink-f87171)]' : 'text-[color:var(--ink-fbbf24)]'}`}>
            {detail.result ?? '—'}
          </span>
        </div>
        <div className="text-[color:var(--text-muted)]">{t('发起者: {0}', detail.createdBy?.username ?? '—')}</div>
        <div className="text-[color:var(--text-muted)]">{t('投票数: {0} · 总权重: {1}', detail._count?.votes ?? 0, totalWeight)}</div>
      </div>

      {/* Vote weights bar */}
      {totalWeight > 0 && (
        <div className="flex h-3 rounded-full overflow-hidden border border-[color:var(--border-default)]">
          {weights.TRUE > 0 && (
            <div
              className="bg-[color:var(--surface-4ade80)] h-full"
              style={{ width: `${(weights.TRUE / totalWeight) * 100}%` }}
              title={`TRUE: ${weights.TRUE}`}
            />
          )}
          {weights.FALSE > 0 && (
            <div
              className="bg-[color:var(--surface-f87171)] h-full"
              style={{ width: `${(weights.FALSE / totalWeight) * 100}%` }}
              title={`FALSE: ${weights.FALSE}`}
            />
          )}
          {weights.UNKNOWN > 0 && (
            <div
              className="bg-[color:var(--surface-utility-yellow-400)] h-full"
              style={{ width: `${(weights.UNKNOWN / totalWeight) * 100}%` }}
              title={`UNKNOWN: ${weights.UNKNOWN}`}
            />
          )}
        </div>
      )}

      {/* Vote list */}
      {detail.votes && detail.votes.length > 0 && (
        <div className="max-h-40 overflow-auto">
          <div className="text-xs text-[color:var(--text-muted)] mb-1">{t('投票记录:')}</div>
          <ul className="divide-y divide-[color:var(--border-default)] text-xs">
            {detail.votes.map(v => (
              <li key={v.id} className="py-1 flex justify-between items-center">
                <span className="text-[color:var(--text-secondary)]">{v.user.username}</span>
                <span className="flex items-center gap-2">
                  <span className={`font-semibold ${
                    v.vote === 'TRUE' ? 'text-[color:var(--ink-4ade80)]' : v.vote === 'FALSE' ? 'text-[color:var(--ink-f87171)]' : 'text-[color:var(--ink-fbbf24)]'
                  }`}>
                    {v.vote}
                  </span>
                  <span className="text-[color:var(--text-muted)]">{t('{0} 点', v.amount)}</span>
                  <span className="text-[color:var(--text-muted)]">{new Date(v.createdAt).toLocaleString(getLocale())}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Stakes on this message */}
      <div className="max-h-40 overflow-auto">
        <div className="text-xs text-[color:var(--text-muted)] mb-1">{t('消息押注记录:')}</div>
        {stakesLoading ? (
          <div className="text-xs text-[color:var(--text-muted)]">{t('加载中...')}</div>
        ) : stakes.length === 0 ? (
          <div className="text-xs text-[color:var(--text-muted)]">{t('无押注记录')}</div>
        ) : (
          <ul className="divide-y divide-[color:var(--border-default)] text-xs">
            {stakes.map(s => (
              <li key={s.id} className="py-1 flex justify-between items-center">
                <span className="text-[color:var(--text-secondary)]">{s.user.username}</span>
                <span className="flex items-center gap-2">
                  <span className={`font-semibold ${s.side === 'PRO' ? 'text-[color:var(--ink-4ade80)]' : 'text-[color:var(--ink-f87171)]'}`}>
                    {s.side}
                  </span>
                  <span className="text-[color:var(--text-muted)]">{t('{0} 点', s.amount)}</span>
                  <span className="text-[color:var(--text-muted)]">{new Date(s.createdAt).toLocaleString(getLocale())}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Previous round link — with clawback amount */}
      {detail.previousRoundId && detail.result && prevRoundResult && detail.result !== prevRoundResult && (
        <div className="text-xs text-[color:var(--text-muted)] bg-[color:var(--surface-fffbeb)] border border-[color:var(--line-fde68a)] rounded px-2 py-1">{t('↩ 推翻自 {0}', detail.previousRoundId.slice(-8))}{prevRoundWeights && (prevRoundWeights.TRUE > 0 || prevRoundWeights.FALSE > 0) && (
            <span className="ml-1">{t('· 扣回押注池 {0} 点', prevRoundWeights.TRUE + prevRoundWeights.FALSE)}</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Arrow between rounds in chain — shows clawback amount */
function ChainArrow({ rounds, currentRound }: { rounds: SettlementRoundItem[]; currentRound: SettlementRoundItem }) {
  const t = useTranslation();
  const prevRoundId = currentRound.previousRoundId;
  if (!prevRoundId) return <span className="text-[color:var(--ink-d1d5db)]">→</span>;
  const prevRound = rounds.find(r => r.id === prevRoundId);
  if (!prevRound || prevRound.status !== 'SETTLED') return <span className="text-[color:var(--ink-d1d5db)]">→</span>;
  if (!currentRound.result || !prevRound.result || currentRound.result === prevRound.result) {
    return <span className="text-[color:var(--ink-d1d5db)]">→</span>;
  }
  const prevWeights = prevRound.weights ?? { TRUE: 0, FALSE: 0, UNKNOWN: 0 };
  const clawbackTotal = prevWeights.TRUE + prevWeights.FALSE;
  if (clawbackTotal === 0) return <span className="text-[color:var(--ink-d1d5db)]">→</span>;
  return (
    <span className="text-[color:var(--ink-d97706)]" title={t('推翻扣回 {0} 点', clawbackTotal)}>{t('↻ {0}点 →', clawbackTotal)}</span>
  );
}

/** Per-round fund flow summary — public */
function RoundFlowSummary({ round }: { round: SettlementRoundItem }) {
  const t = useTranslation();
  const weights = round.weights ?? { TRUE: 0, FALSE: 0, UNKNOWN: 0 };
  const result = round.result;
  if (!result || result === 'UNKNOWN' || (weights.TRUE === 0 && weights.FALSE === 0)) return null;
  const winnerSide = result === 'TRUE' ? 'PRO' : 'CON';
  const loserSide = result === 'TRUE' ? 'CON' : 'PRO';
  const winnerTotal = result === 'TRUE' ? weights.TRUE : weights.FALSE;
  const loserTotal = result === 'TRUE' ? weights.FALSE : weights.TRUE;
  const rate = winnerTotal > 0 ? Math.round((loserTotal / winnerTotal) * 100) / 100 : 0;
  return (
    <div className="text-xs text-[color:var(--text-muted)] pl-1">{t('{0} 共计 {1} 点按 {2} 共计 {3} 点分配，胜方每点收益 {4} 点', loserSide, loserTotal, winnerSide, winnerTotal, rate)}</div>
  );
}
