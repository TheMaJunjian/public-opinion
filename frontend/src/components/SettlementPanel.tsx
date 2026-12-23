import { getLocale } from '../i18n/messages';
import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { api } from '../api';
import { useAuth, useOptionalAuth } from '../context/AuthContext';
import type { SettlementRoundItem, MessageStakes } from '../types';
import { operationLog } from '../utils/debugLog';
import PromptModal from './PromptModal';
import { useViewedBodyReference } from './MessageDisplayHints';
import ThemeIcon, { ThemeLabel } from '../theme/ThemeIcon';
import ArbitrationVoteForm from './ArbitrationVoteForm';

interface Props {
  messageId: string;
  scopeMessageId: string;
  highlightRoundId?: string | null;
  entryHighlight?: {
    side?: 'PRO' | 'CON';
    vote?: 'TRUE' | 'FALSE';
    username?: string;
    stakeId?: string;
    voteId?: string;
  } | null;
  onMessageCreated?: (msg: {
    id: string;
    content: string;
    createdAt: string;
    author: string;
    kind: string;
    backendKind?: string;
    settlementTargetId?: string;
    roundPayload?: Record<string, unknown>;
  }) => void;
  /** If set, only show rounds of this settlement type */
  filterSettlementType?: 'TRUTH' | 'VALUE';
}

type PersonalSettlement = NonNullable<SettlementRoundItem['personalSettlement']>;

/**
 * SettlementPanel — 消息结算面板
 * 显示押注池状态、结算轮次、投票和结算操作
 */
export default function SettlementPanel({ messageId, highlightRoundId, entryHighlight, onMessageCreated, filterSettlementType }: Props) {
  const t = useTranslation();
  const viewedReference=useViewedBodyReference(messageId);
  const { user: currentUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [stakes, setStakes] = useState<MessageStakes | null>(null);
  const [allStakes,setAllStakes]=useState<MessageStakes|null>(null);
  const [rounds, setRounds] = useState<SettlementRoundItem[]>([]);
  const [activeRounds, setActiveRounds] = useState<SettlementRoundItem[]>([]);
  const [latestPersonalSettlement, setLatestPersonalSettlement] = useState<PersonalSettlement | null>(null);
  const [error, setError] = useErrorNotice();
  const [creatingRound, setCreatingRound] = useState(false);
  const creatingRoundRef = useRef(false);

  // Vote form state — removed (now per-round inside ActiveRoundCard)
  const [expandedSettledRound, setExpandedSettledRound] = useState<string | null>(null);

  const loadIdRef = useRef(0);

  const load = useCallback(async () => {
    const loadId = ++loadIdRef.current;
    try {
      setLoading(true);
      setError('');
      const [stakesData, roundsData] = await Promise.all([
        api.getMessageStakes(messageId),
        api.getMessageRounds(messageId),
      ]);
      if (loadId !== loadIdRef.current) return; // cancelled by newer load
      setAllStakes(stakesData);
      setStakes(stakesData);
      setRounds(roundsData.data);

      // Find ALL active (VOTING/OPEN) rounds — filter by settlementType if specified
      let allActive = roundsData.data.filter(r => r.status === 'VOTING' || r.status === 'OPEN');
      if (filterSettlementType) {
        allActive = allActive.filter(r => r.settlementType === filterSettlementType);
      }
      if (allActive.length > 0) {
        const details = await Promise.all(allActive.map(r => api.getRoundDetail(r.id)));
        if (loadId !== loadIdRef.current) return;
        setActiveRounds(details);
        setLatestPersonalSettlement(null);
      } else {
        setActiveRounds([]);
        const latestSettled = roundsData.data.find(r =>
          r.status === 'SETTLED' && (!filterSettlementType || r.settlementType === filterSettlementType)
          ,
        );
        if (latestSettled) {
          const detail = await api.getRoundDetail(latestSettled.id);
          if (loadId !== loadIdRef.current) return;
          setLatestPersonalSettlement(detail.personalSettlement ?? null);
        } else {
          setLatestPersonalSettlement(null);
        }
      }
    } catch (e: unknown) {
      if (loadId !== loadIdRef.current) return;
      setError(e instanceof Error ? e : '加载失败');
    } finally {
      if (loadId === loadIdRef.current) setLoading(false);
    }
  }, [messageId, filterSettlementType]);

  useLayoutEffect(() => { load(); }, [load]);

  // Listen for stakes-refresh to reload when new stakes are placed (e.g. via agree/disagree)
  useLayoutEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as { messageId?: string };
      if (!detail.messageId || detail.messageId === messageId) {
        void load();
      }
    };
    window.addEventListener('stakes-refresh', handler);
    return () => window.removeEventListener('stakes-refresh', handler);
  }, [messageId, load]);

  // Auto-expand highlighted round from points-navigate
  useEffect(() => {
    if (highlightRoundId && rounds.some(r => r.id === highlightRoundId)) {
      setExpandedSettledRound(highlightRoundId);
      sessionStorage.removeItem('settlementHighlightRound');
    }
  }, [highlightRoundId, rounds]);

  // Phase 5: Auto-expand most recent settled round when entryHighlight is set
  useEffect(() => {
    if (!entryHighlight || rounds.length === 0) return;
    const settled = rounds.filter(r => r.status === 'SETTLED');
    if (settled.length > 0) {
      setExpandedSettledRound(settled[0].id);
    }
  }, [entryHighlight, rounds]);

  async function handleCreateRound() {
    if (creatingRoundRef.current) return;
    creatingRoundRef.current = true;
    try {
      setError('');
      setCreatingRound(true);
      const stype = filterSettlementType ?? 'TRUTH';
      const round = await api.createRound(messageId, { settlementType: stype,reference:viewedReference });
      operationLog(t('发起结算'), `message=${messageId} round=${round.id} type=${stype}`);
      setActiveRounds(prev => [...prev, round]);
      setRounds(prev => [round, ...prev]);
      window.dispatchEvent(new Event('points-refresh'));
      if (onMessageCreated) {
        // Message records keep their original language, independent of the UI.
        const settlementLabel = round.settlementType === 'VALUE' ? '价值仲裁' : '真假仲裁';
        onMessageCreated({
          id: round.roundMessageId || round.id,
          content: `发起${settlementLabel}：目标消息 ${messageId.slice(-8)}；轮次 ${round.id.slice(-8)}`,
          createdAt: new Date().toISOString(),
          author: '',
          kind: 'round',
          backendKind: 'ROUND',
          settlementTargetId: messageId,
          roundPayload: { settlementType: round.settlementType ?? 'TRUTH', roundId: round.id },
        });
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e : '创建轮次失败');
    } finally {
      creatingRoundRef.current = false;
      setCreatingRound(false);
    }
  }

  function resultLabel(result: string | null): string {
    if (!result) return t('未结算');
    const labels: Record<string, string> = { TRUE: '✅ TRUE', FALSE: '❌ FALSE', UNKNOWN: '⚪ UNKNOWN' };
    return labels[result] ?? result;
  }

  function resultColor(result: string | null): string {
    if (!result) return 'text-[color:var(--ink-utility-gray-400)]';
    if (result === 'TRUE') return 'text-[color:var(--ink-utility-green-700)]';
    if (result === 'FALSE') return 'text-[color:var(--ink-utility-red-700)]';
    return 'text-[color:var(--ink-utility-amber-700)]';
  }

  // Only count stakes from the filtered rounds for the footer
  const filteredRoundIds = new Set(rounds.filter(r => (!filterSettlementType || r.settlementType === filterSettlementType)).map(r => r.id));
  const filteredStakes = (stakes?.stakes ?? []).filter(s => s.roundId ? filteredRoundIds.has(s.roundId)
    : !filterSettlementType || (s.settlementType ?? 'TRUTH') === filterSettlementType);
  const participants = (side: 'PRO' | 'CON') => new Set(filteredStakes.filter(s => s.side === side)
    .map(s => s.user.id || s.user.username)).size;
  const filteredPro = filteredStakes.filter(s => s.side === 'PRO').reduce((sum, s) => sum + s.amount, 0);
  const filteredCon = filteredStakes.filter(s => s.side === 'CON').reduce((sum, s) => sum + s.amount, 0);
  const totalStaked = filteredPro + filteredCon;
  const hasAnyActive = activeRounds.length > 0;
  const allSettled = filteredRoundIds.size > 0 && rounds.every(r => !filteredRoundIds.has(r.id) || r.status === 'SETTLED')
    && filteredStakes.every(s => s.roundId);
  const currentActive=activeRounds;
  const hasCurrentActive=currentActive.length>0;

  const titleLabel = filterSettlementType === 'VALUE' ? t('💎 价值仲裁') : filterSettlementType === 'TRUTH' ? t('⚖️ 真假仲裁') : t('⚖️ 结算市场');
  const settledRounds = rounds.filter(r => r.status === 'SETTLED' && (!filterSettlementType || r.settlementType === filterSettlementType));
  const allRoundStake = totalStaked, allRoundPro = filteredPro, allRoundCon = filteredCon;
  const currentUserStakes = currentUser
    ? filteredStakes.filter(stake => stake.user.username === currentUser.username)
    : [];
  const currentUserStake = currentUserStakes.reduce((sum, stake) => sum + stake.amount, 0);
  const currentUserProStake = currentUserStakes.filter(stake => stake.side === 'PRO').reduce((sum, stake) => sum + stake.amount, 0);
  const currentUserConStake = currentUserStakes.filter(stake => stake.side === 'CON').reduce((sum, stake) => sum + stake.amount, 0);
  const projectedResult = allRoundPro > allRoundCon ? 'TRUE' : allRoundCon > allRoundPro ? 'FALSE' : 'UNKNOWN';
  const projectedWinnerTotal = projectedResult === 'TRUE' ? allRoundPro : allRoundCon;
  const projectedLoserTotal = projectedResult === 'TRUE' ? allRoundCon : allRoundPro;
  const projectedProfit = projectedWinnerTotal > 0 ? projectedLoserTotal / projectedWinnerTotal : 0;
  const projectedPayout = projectedResult === 'UNKNOWN'
    ? currentUserStake
    : Math.round((projectedResult === 'TRUE' ? currentUserProStake : currentUserConStake) * (1 + projectedProfit))
      - (projectedResult === 'TRUE' ? currentUserConStake : currentUserProStake);
  const personalSettlement = currentActive[0]?.personalSettlement ?? latestPersonalSettlement;
  const investedContribution = personalSettlement?.principal ?? currentUserStake;
  const projectedAfter = hasCurrentActive
    ? Math.max(0, projectedPayout)
    : personalSettlement?.after ?? currentUserStake;
  const projectedChange = hasCurrentActive
    ? projectedAfter - investedContribution
    : personalSettlement?.change ?? 0;

  if (loading) {
    return (
      <div className="border border-[color:var(--border-default)] rounded-lg p-4 bg-[color:var(--surface-card)]">
        <div className="text-sm text-[color:var(--text-muted)]">{t('加载结算数据...')}</div>
      </div>
    );
  }

  return (
    <div className="settlement-panel border border-[color:var(--border-default)] rounded-lg p-4 bg-[color:var(--surface-card)] space-y-4" onClick={e => e.stopPropagation()}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-[color:var(--text-primary)] text-sm">
          <ThemeLabel text={titleLabel} />
        </h3>
        {!hasCurrentActive && (
          <button
            onClick={handleCreateRound}
            disabled={creatingRound}
            className="record-action px-3 py-1.5 bg-[color:var(--surface-4f46e5)] hover:bg-[color:var(--surface-4338ca)] disabled:bg-[color:var(--surface-a5b4fc)] text-[color:var(--ink-fff-2)] text-xs font-medium rounded transition-colors"
          >
            {creatingRound ? t('创建中...') : t('发起结算')}
          </button>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="text-xs text-[color:var(--ink-f87171)] bg-[color:var(--surface-fef2f2)] border border-[color:var(--line-fecaca)] rounded px-3 py-2">
          {error}
        </div>
      )}

      {/* Pool Summary — cumulative stakes */}
      {totalStaked > 0 && (
        <div>
          <div className="text-xs text-[color:var(--text-muted)] mb-1.5">
            <ThemeIcon name="operations" fallback="📊" />{t(' 累计投入{0} · 每侧人数按账号去重', hasAnyActive ? t('（含进行中）') : allSettled ? t('（已结算）') : '')}</div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="bg-[color:var(--surface-f0fdf4)] border border-[color:var(--line-bbf7d0)] rounded px-3 py-2 text-center">
              <div className="text-[color:var(--ink-4ade80)] font-semibold text-lg">{t('{0} 点', filteredPro)}</div>
              <div className="text-[color:var(--ink-166534)]">{t('{0} · {1} 人', filterSettlementType === 'VALUE' ? t('有价值') : t('支持'), participants('PRO'))}</div>
            </div>
            <div className="bg-[color:var(--surface-fef2f2)] border border-[color:var(--line-fecaca)] rounded px-3 py-2 text-center">
              <div className="text-[color:var(--ink-f87171)] font-semibold text-lg">{t('{0} 点', filteredCon)}</div>
              <div className="text-[color:var(--ink-991b1b)]">{t('{0} · {1} 人', filterSettlementType === 'VALUE' ? t('低价值') : t('反对'), participants('CON'))}</div>
            </div>
          </div>
        </div>
      )}

      {/* Active Rounds — each TRUTH/VALUE round in its own card */}
      {activeRounds.map(round => <div key={round.id}>
        <div style={{fontSize:11,color:'var(--ink-64748b)'}}>{t('投票和结算保留本轮原依据，各显示版本共享本消息的投入。')}</div>
        <ActiveRoundCard
          key={round.id}
          round={round}
          messageId={messageId}
          stakes={allStakes}
          rounds={rounds}
          totalRoundStake={allRoundStake}
          totalRoundPro={allRoundPro}
          totalRoundCon={allRoundCon}
          entryHighlight={entryHighlight}
          onMessageCreated={onMessageCreated}
          onSettled={(settledId) => {
            setActiveRounds(prev => prev.filter(r => r.id !== settledId));
            load();
          }}
        />
      </div>)}

      {/* Settled Rounds History */}
      {settledRounds.length > 0 && (
        <div>
          <div className="text-xs font-semibold text-[color:var(--text-muted)] mb-2">{t('结算历史（双击查看详情）')}</div>
          <div className="text-xs text-[color:var(--text-secondary)] bg-[color:var(--surface-eef2ff)] border border-[color:var(--line-c7d2fe)] rounded px-3 py-2 mb-2">{t('所有轮次总押注 {0} 点（PRO {1}，CON {2}）· {3}', allRoundStake, allRoundPro, allRoundCon, currentUser
              ? t('当前与会者投入 {0} 点 → {1}贡献点 {2} 点，{3}{4} 点', investedContribution, activeRounds.length > 0 ? t('预计结算后') : t('当前'), projectedAfter, projectedChange >= 0 ? t('收益') : t('损失'), Math.abs(projectedChange))
              : t('当前与会者未登录，无法显示个人变化'))}</div>
          <div className="space-y-2">
            {settledRounds.slice(0, 5).map(round => (
              <div key={round.id}>
                <div
                  data-guide-settlement-history={round.id}
                  className={`bg-[color:var(--surface-panel)] border rounded px-3 py-2 text-xs cursor-pointer hover:bg-[color:var(--surface-f3f4f6)] transition-colors select-none ${expandedSettledRound === round.id ? 'border-[color:var(--line-a5b4fc-2)]' : 'border-[color:var(--border-default)]'}`}
                  onDoubleClick={() => setExpandedSettledRound(expandedSettledRound === round.id ? null : round.id)}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[color:var(--text-muted)] font-mono">{round.id.slice(-6)}</span>
                    <span className={resultColor(round.result)}>{resultLabel(round.result)}</span>
                  </div>
                  {round.previousRoundId && round.result !== null && (() => {
                    const previousRound = rounds.find(r => r.id === round.previousRoundId);
                    return previousRound?.result && previousRound.result !== round.result;
                  })() && (
                    <div className="text-[color:var(--text-muted)] mt-1">{t('↩ 推翻自 {0}', round.previousRoundId.slice(-6))}</div>
                  )}
                  {round.closedAt && (
                    <div className="text-[color:var(--text-muted)] mt-0.5">
                      {new Date(round.closedAt).toLocaleString(getLocale())}
                    </div>
                  )}
                  <div className="text-[color:var(--text-muted)] mt-1">{t('本轮押注 {0} 点 · 收益 {1} 点', (round.settlementPro ?? round.weights?.TRUE ?? 0) + (round.settlementCon ?? round.weights?.FALSE ?? 0), round.result === 'TRUE' ? (round.settlementCon ?? round.weights?.FALSE ?? 0) : round.result === 'FALSE' ? (round.settlementPro ?? round.weights?.TRUE ?? 0) : 0)}</div>
                </div>
                {expandedSettledRound === round.id && (
                  <div className="mt-1 border border-[color:var(--line-c7d2fe)] rounded">
                    <SettledRoundDetail roundId={round.id} messageId={messageId} entryHighlight={entryHighlight} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Summary footer */}
      {!hasAnyActive && totalStaked > 0 && rounds.filter(r => r.status === 'SETTLED').length === 0 && (
        <div className="text-xs text-[color:var(--text-muted)] text-center">{t('尚无结算记录。点击「发起结算」创建新一轮投票，发送请求需投入价值 1 点并另付协议费。')}</div>
      )}

      {totalStaked === 0 && (
        <div className="text-xs text-[color:var(--text-muted)] text-center">{t('暂无押注。发布消息或赞同/反对即可参与押注。')}</div>
      )}
    </div>
  );
}

/**
 * ActiveRoundCard — renders one active settlement round with its own vote form.
 * Each round (TRUTH or VALUE) is displayed independently.
 */
function ActiveRoundCard({ round, messageId, stakes, rounds, totalRoundStake, totalRoundPro, totalRoundCon, entryHighlight, onMessageCreated, onSettled }: {
  round: SettlementRoundItem;
  messageId: string;
  stakes: MessageStakes | null;
  rounds: SettlementRoundItem[];
  totalRoundStake: number;
  totalRoundPro: number;
  totalRoundCon: number;
  entryHighlight?: { side?: 'PRO' | 'CON'; vote?: 'TRUE' | 'FALSE'; username?: string; stakeId?: string; voteId?: string } | null;
  onMessageCreated?: (msg: {
    id: string;
    content: string;
    createdAt: string;
    author: string;
    kind: string;
    backendKind?: string;
    settlementTargetId?: string;
    roundPayload?: Record<string, unknown>;
  }) => void;
  onSettled: (settledId: string) => void;
}) {
  const t = useTranslation();
  const { user: currentUser } = useAuth();
  const [voteDirection, setVoteDirection] = useState<'TRUE' | 'FALSE'>('TRUE');
  const [voteAmount, setVoteAmount] = useState<number | ''>(1);
  const [voting, setVoting] = useState(false);
  const [settling, setSettling] = useState(false);
  const [localRound, setLocalRound] = useState(round);
  const [roundDetails, setRoundDetails] = useState<Record<string, SettlementRoundItem>>({});
  const [settleError, setSettleError] = useState<string | null>(null);
  const [settleNotice, setSettleNotice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const mutationPending = useRef(false);
  const isWaiting = !!localRound.endsAt && localRound.status !== 'SETTLED';

  useEffect(() => { setLocalRound(round); }, [round]);

  useLayoutEffect(() => {
    if (!isWaiting || !localRound.endsAt) return;
    const deadline = new Date(localRound.endsAt).getTime();
    if (!Number.isFinite(deadline)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (cancelled) return;
      if (Date.now() < deadline) { timer = setTimeout(check, Math.min(60_000, deadline - Date.now() + 100)); return; }
      try {
        const detail = await api.getRoundDetail(localRound.id);
        if (cancelled) return;
        setLocalRound(detail);
        if (detail.status === 'SETTLED') {
          onSettled(localRound.id);
          window.dispatchEvent(new Event('points-refresh'));
          window.dispatchEvent(new CustomEvent('stakes-refresh', { detail: { messageId } }));
          window.dispatchEvent(new Event('revenue-refresh'));
          return;
        }
      } catch { /* The deadline is a scheduled check, not proof that settlement completed. */ }
      timer = setTimeout(check, 2_000);
    };
    timer = setTimeout(check, Math.min(60_000, Math.max(100, deadline - Date.now() + 100)));
    return () => { cancelled = true; clearTimeout(timer); };
  }, [isWaiting, localRound.endsAt, localRound.id, messageId, onSettled]);

  const isValue = round.settlementType === 'VALUE';
  const weights = localRound.weights ?? { TRUE: 0, FALSE: 0, UNKNOWN: 0 };
  const totalWeight = weights.TRUE + weights.FALSE + weights.UNKNOWN;

  const previousRound = localRound.previousRoundId
    ? rounds.find(r => r.id === localRound.previousRoundId)
    : null;

  useEffect(() => {
    const relevantRounds = rounds.filter(r => r.settlementType === localRound.settlementType && r.status === 'SETTLED');
    void Promise.all([
      ...relevantRounds.map(async r => [r.id, await api.getRoundDetail(r.id)] as const),
      api.getRoundDetail(localRound.id).then(detail => [localRound.id, detail] as const),
    ]).then(details => setRoundDetails(Object.fromEntries(details))).catch(() => {});
  }, [rounds, localRound.settlementType]);

  async function handleVote() {
    if (mutationPending.current) return;
    if (typeof voteAmount !== 'number' || !Number.isInteger(voteAmount) || voteAmount <= 0) {
      setSettleError(t('投票押注必须是大于 0 的整数'));
      return;
    }
    mutationPending.current = true;
    try {
      setSettleError(null);
      setSettleNotice(null);
      setVoting(true);
      const result = await api.castVote(localRound.id, { vote: voteDirection, amount: voteAmount });
      operationLog(t('投票'), `round=${localRound.id} vote=${voteDirection} amount=${voteAmount}`);
      setVoteAmount(1);
      window.dispatchEvent(new Event('points-refresh'));
      window.dispatchEvent(new CustomEvent('stakes-refresh', { detail: { messageId } }));
      window.dispatchEvent(new CustomEvent('relation-created', { detail: result }));
      try {
        const updated = await api.getRoundDetail(localRound.id);
        setLocalRound(updated);
      } catch {
        setSettleNotice(t('投票已获服务器确认，但最新数据读取失败。请刷新查看，勿重复投票。'));
      }
    } catch (e: unknown) {
      setSettleError((e as Error)?.message ?? t('投票失败'));
    } finally {
      mutationPending.current = false;
      setVoting(false);
    }
  }

  async function handleSettle() {
    if (mutationPending.current || isWaiting) return;
    setConfirmOpen(true);
  }

  const totalStake = weights.TRUE + weights.FALSE;
  const settlementWeights = { TRUE: totalRoundPro, FALSE: totalRoundCon };
  const settlementResult = settlementWeights.TRUE > settlementWeights.FALSE
    ? 'TRUE'
    : settlementWeights.FALSE > settlementWeights.TRUE
      ? 'FALSE'
      : 'UNKNOWN';
  const winningWeight = settlementResult === 'TRUE' ? settlementWeights.TRUE : settlementResult === 'FALSE' ? settlementWeights.FALSE : 0;
  const profitPool = settlementResult === 'TRUE' ? settlementWeights.FALSE : settlementResult === 'FALSE' ? settlementWeights.TRUE : 0;
  const winnerRate = winningWeight > 0 ? Math.round((profitPool / winningWeight) * 100) / 100 : 0;
  const getMyVotes = (roundItem: SettlementRoundItem) => {
    if (!currentUser) return [];
    const roundStakes = (stakes?.stakes ?? []).filter(stake =>
      (stake.roundId === roundItem.id || !stake.roundId) && stake.user.username === currentUser.username,
    );
    const stakeVotes = roundStakes.map(stake => ({
      vote: (stake.side === 'PRO' ? 'TRUE' : 'FALSE') as 'TRUE' | 'FALSE',
      amount: stake.amount,
    }));
    return stakeVotes;
  };
  const personalDetail = roundDetails[localRound.id]?.personalSettlement;
  const personalStakePrincipal = personalDetail?.stakePrincipal ?? getMyVotes(localRound).reduce((sum, vote) => sum + vote.amount, 0);
  const personalProtocolFee = personalDetail?.protocolFee ?? 0;
  const personalPrincipal = personalDetail?.principal ?? personalStakePrincipal + personalProtocolFee;
  const currentUserCumulativeVotes = rounds
    .filter(item => item.settlementType === localRound.settlementType)
    .flatMap(item => getMyVotes(item));
  const currentUserCumulativeStake = currentUserCumulativeVotes.reduce((sum, vote) => sum + vote.amount, 0);
  const currentUserWinnerStake = currentUserCumulativeVotes
    .filter(vote => vote.vote === settlementResult)
    .reduce((sum, vote) => sum + vote.amount, 0);
  const currentUserLoserStake = currentUserCumulativeVotes
    .filter(vote => vote.vote !== settlementResult)
    .reduce((sum, vote) => sum + vote.amount, 0);
  const winnerTotal = settlementResult === 'TRUE' ? totalRoundPro : totalRoundCon;
  const loserTotal = settlementResult === 'TRUE' ? totalRoundCon : totalRoundPro;
  const currentRoundPayout = settlementResult === 'UNKNOWN'
    ? currentUserCumulativeStake
    : currentUserCumulativeStake === 0
      ? 0
      : Math.round(currentUserWinnerStake * (1 + (loserTotal / winnerTotal || 0))) - currentUserLoserStake;
  const previousAfter = personalDetail?.previousAfter ?? personalPrincipal;
  const projectedAfter = Math.max(0, currentRoundPayout > 0 ? currentRoundPayout : previousAfter + currentRoundPayout);
  const projectedChange = projectedAfter - previousAfter;
  const personalSettlementPrompt = currentUser && personalPrincipal > 0
    ? t('截至本轮累计投入贡献 {0} 点（押注{1}点，协议费{2}点） → 上一轮结算为 {3} 点 → 本轮预计结算后贡献点为 {4} 点；本轮预计贡献点变化：{5}{6} 点。', personalPrincipal, personalStakePrincipal, personalProtocolFee, previousAfter, projectedAfter, projectedChange >= 0 ? t('收益') : t('损失'), Math.abs(projectedChange))
    : t('当前与会者未贡献押注点');
  const settlementPrompt = t('本轮押注：{0} 点（PRO {1}，CON {2}）。\n总押注：{3} 点（PRO {4}，CON {5}）。\n结算结果：{6}。\n总收益池：{7} 点；\n胜方每点押注收益：{8}。\n当前与会者贡献结算：{9}', totalStake, weights.TRUE, weights.FALSE, totalRoundStake, totalRoundPro, totalRoundCon, settlementResult === 'TRUE' ? t('赞同胜出') : settlementResult === 'FALSE' ? t('反对胜出') : t('UNKNOWN 平局'), profitPool, settlementResult === 'UNKNOWN' ? t('无（平局，双方贡献点全部返还）') : t('{0} 点', winnerRate), personalSettlementPrompt);

  async function handleSettleConfirmed() {
    if (mutationPending.current) return;
    mutationPending.current = true;
    try {
      setSettleError(null);
      setSettling(true);
      setConfirmOpen(false);
      const result = await api.closeAndSettle(localRound.id);
      if (result.result === null || result.status && result.status !== 'SETTLED') {
        operationLog(t('请求终止结算'), `round=${localRound.id} status=${result.status ?? t('等待截止')}`);
        setLocalRound(previous => ({ ...previous, status: result.status ?? 'VOTING', endsAt: result.endsAt, result: null, weights: result.weights }));
        setSettleNotice(result.message || t('已请求终止，等待规则规定的截止时间'));
        window.dispatchEvent(new Event('points-refresh'));
        return;
      }
      operationLog(t('完成结算'), `round=${localRound.id} result=${result.result}`);
      const settlementLabel = localRound.settlementType === 'VALUE' ? '价值仲裁' : '真假仲裁';
      const resultLabel = result.result === 'TRUE' ? '赞成胜出' : result.result === 'FALSE' ? '反对胜出' : '平局';
      const resultContent = result.resultContent
        ?? `${settlementLabel}完成：目标消息 ${messageId.slice(-8)}；结果：${resultLabel}（${result.result}）；TRUE 权重 ${result.weights.TRUE}，FALSE 权重 ${result.weights.FALSE}`;

      const resultMsgId = result.resultMessage?.id;
      const resultCreatedAt = result.resultMessage?.createdAt;
      const resultAuthor = result.resultMessage?.createdBy?.username ?? '';

      if (onMessageCreated && resultMsgId && resultCreatedAt) {
        onMessageCreated({
          id: resultMsgId,
          content: resultContent,
          createdAt: resultCreatedAt,
          author: resultAuthor,
          kind: 'round_result',
          settlementTargetId: messageId,
          backendKind: 'ROUND_RESULT',
          roundPayload: { roundId: localRound.id, result: result.result, settlementType: localRound.settlementType },
        });
      }
      if (!resultMsgId || !resultCreatedAt) {
        // A confirmed result is not permission to invent an authoritative record.
        window.dispatchEvent(new Event('gonglun:catch-up'));
      }
      window.dispatchEvent(new CustomEvent('guide-settlement-confirmed', { detail: { roundId: localRound.id, resultMessageId: resultMsgId } }));
      onSettled(localRound.id);
      window.dispatchEvent(new Event('points-refresh'));
      window.dispatchEvent(new CustomEvent('stakes-refresh', { detail: { messageId } }));
      window.dispatchEvent(new CustomEvent('points-flash'));
      window.dispatchEvent(new Event('revenue-refresh'));
    } catch (e: unknown) {
      setSettleError((e as Error)?.message ?? t('结算失败'));
    } finally {
      mutationPending.current = false;
      setSettling(false);
      setConfirmOpen(false);
    }
  }

  const roundStakes = (stakes?.stakes ?? []).filter(s => s.roundId === localRound.id);
  const entries = roundStakes.map(s => ({
    id: s.id, entryId: s.id, kind: 'stake' as const, username: s.user.username,
    label: s.side, amount: s.amount, createdAt: s.createdAt,
  })).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const headerEmoji = isValue ? '💎' : '🔵';
  const headerLabel = isValue ? t('价值仲裁') : t('真假仲裁');
  const trueLabel = isValue ? t('推荐') : t('赞同');
  const falseLabel = isValue ? t('冷藏') : t('反对');

  return (
    <div className="border border-[color:var(--line-a5b4fc-2)] bg-[color:var(--surface-eef2ff)] rounded-lg p-3 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-semibold text-[color:var(--ink-3730a3)]">
            <ThemeIcon name={isValue ? 'value' : 'truth'} fallback={headerEmoji} />{t(' {0} · 轮次 {1}', headerLabel, localRound.id.slice(-6))}</span>
          {previousRound && previousRound.result && previousRound.result !== settlementResult && (
            <span className="ml-2 text-xs text-[color:var(--ink-fbbf24)] bg-[color:var(--surface-fef3c7)] rounded px-1.5 py-0.5">{t('推翻 {0} → {1}', previousRound.result === 'TRUE' ? '✅ TRUE' : previousRound.result === 'FALSE' ? '❌ FALSE' : '⚪ UNKNOWN', settlementResult === 'TRUE' ? '✅ TRUE' : settlementResult === 'FALSE' ? '❌ FALSE' : '⚪ UNKNOWN')}</span>
          )}
        </div>
        <button
          onClick={() => { window.dispatchEvent(new Event('guide-settle-selected')); void handleSettle(); }}
          data-guide-settle="true"
          disabled={totalWeight === 0 || voting || settling || isWaiting}
          className={`px-2 py-1 text-[color:var(--ink-fff-2)] text-xs font-medium rounded transition-colors ${totalWeight === 0 || voting || settling || isWaiting ? 'bg-[color:var(--surface-9ca3af)] cursor-not-allowed' : 'bg-[color:var(--surface-f59e0b)] hover:bg-[color:var(--surface-d97706)]'}`}
          title={isWaiting ? t('已请求终止，等待截止后结算') : totalWeight === 0 ? t('暂无押注，无法结算') : voting ? t('投票请求处理中') : settling ? t('结算请求处理中') : t('结算')}
        >
          {settling ? t('结算中...') : isWaiting ? t('等待结算') : t('结算')}
        </button>
      </div>

      {/* Settlement error */}
      {(settleNotice || isWaiting) && (
        <div role="status" className="text-xs text-[color:var(--ink-1d4ed8)] bg-[color:var(--surface-eff6ff)] border border-[color:var(--line-bfdbfe)] rounded px-3 py-2">
          {settleNotice || t('已请求终止，等待规则规定的截止时间')}
          {localRound.endsAt && t('（{0}）', new Date(localRound.endsAt).toLocaleString(getLocale()))}
        </div>
      )}
      {settleError && (
        <div className="text-xs text-[color:var(--ink-f87171)] bg-[color:var(--surface-fef2f2)] border border-[color:var(--line-fecaca)] rounded px-3 py-2">
          {settleError}
        </div>
      )}

      {/* Weights summary */}
      {totalWeight > 0 && (
        <div>
          <div className="text-xs text-[color:var(--text-muted)] mb-1">{t('本轮投票权重（按投票押注点数计算）')}</div>
          {weights.TRUE === weights.FALSE && (
            <div className="text-xs text-[color:var(--ink-fbbf24)] bg-[color:var(--surface-fffbeb)] border border-[color:var(--line-fde68a)] rounded px-2 py-1 mb-1">{t('当前平局，结算结果将为 UNKNOWN')}</div>
          )}
          <div className="flex items-stretch gap-1 text-center text-xs">
          <div className={`flex-1 bg-[color:var(--surface-card)] rounded px-2 py-1 border-2 ${weights.TRUE > weights.FALSE ? 'border-[color:var(--line-4ade80-2)]' : 'border-[color:var(--border-default)]'}`}>
            <div className="font-semibold text-[color:var(--ink-166534)]">{weights.TRUE}</div>
            <div className="text-[color:var(--ink-4ade80)]">{trueLabel}</div>
          </div>
          <div className="flex items-center justify-center px-1">
            <span className={`text-lg font-bold ${weights.TRUE > weights.FALSE ? 'text-[color:var(--ink-4ade80)]' : weights.FALSE > weights.TRUE ? 'text-[color:var(--ink-dc2626)]' : 'text-[color:var(--ink-d97706)]'}`}>
              {weights.TRUE > weights.FALSE ? '>' : weights.FALSE > weights.TRUE ? '<' : '='}
            </span>
          </div>
          <div className={`flex-1 bg-[color:var(--surface-card)] rounded px-2 py-1 border-2 ${weights.FALSE > weights.TRUE ? 'border-[color:var(--line-f87171-2)]' : 'border-[color:var(--border-default)]'}`}>
            <div className="font-semibold text-[color:var(--ink-991b1b)]">{weights.FALSE}</div>
            <div className="text-[color:var(--ink-f87171)]">{falseLabel}</div>
          </div>
          </div>
        </div>
      )}

      {/* 我的押注 */}
      {currentUser && (
        <MyStakesInRound votes={localRound.votes ?? []} currentUsername={currentUser.username} />
      )}

      {/* Vote Form */}
      <ArbitrationVoteForm direction={voteDirection} onDirection={value=>setVoteDirection(value as 'TRUE'|'FALSE')}
        options={[{value:'TRUE',label:trueLabel + t('（{0}）', 'PRO')},{value:'FALSE',label:falseLabel + t('（{0}）', 'CON')}]}
        amount={voteAmount} onAmount={value=>setVoteAmount(value===''?'':Number(value))}
        busy={voting||settling} voting={voting} onVote={()=>void handleVote()}/>

      {/* Round entries */}
      {entries.length > 0 && (
        <div>
          <div className="text-xs text-[color:var(--text-muted)] mb-1">{t('记录 ({0}):', entries.length)}</div>
          <ul className="divide-y divide-[color:var(--border-default)] max-h-32 overflow-y-auto bg-[color:var(--surface-card)] rounded">
            {entries.map(e => {
              const isHighlighted = entryHighlight
                ? (entryHighlight.stakeId && e.kind === 'stake' && e.entryId === entryHighlight.stakeId) ||
                  ((!entryHighlight.stakeId && !entryHighlight.voteId) && (
                    (e.kind === 'stake' && entryHighlight.side && e.label === entryHighlight.side && (!entryHighlight.username || entryHighlight.username === e.username))
                  ))
                : false;
              const colorClass = e.label === 'PRO' ? 'text-[color:var(--ink-utility-green-700)]' : 'text-[color:var(--ink-utility-red-700)]';
              return (
                <li key={e.id} className={`py-1 flex justify-between px-1.5 rounded text-xs ${isHighlighted ? 'bg-[color:var(--surface-utility-yellow-100)] border border-[color:var(--line-utility-yellow-300)]' : ''}`}>
                  <span className="text-[color:var(--text-primary)]">{e.username}</span>
                  <span className={colorClass}>{t('{0} {1}点', e.label, e.amount)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <PromptModal
        open={confirmOpen}
        title={t('确认结算')}
        guideSettlementConfirm
        message={t('{0}\n\n发送终止请求需投入价值 1 点并另付协议费。发送后按当前规则终止并分配押注池贡献点；若规则设有等待时间，将在截止后计算。之后的结算可更新结果并重新分配。\n确定要终止此轮次吗？', settlementPrompt)}
        confirmText={settling ? t('结算中...') : t('确认结算')}
        confirmDisabled={settling}
        cancelText={t('取消')}
        danger
        onConfirm={() => {
          if (!settling) {
            void handleSettleConfirmed();
          }
        }}
        onCancel={() => {
          if (!settling) {
            setConfirmOpen(false);
          }
        }}
      />
    </div>
  );
}

/** Mini detail view for a settled round inside SettlementPanel */
function SettledRoundDetail({ roundId, messageId, entryHighlight }: {
  roundId: string;
  messageId: string;
  entryHighlight?: { side?: 'PRO' | 'CON'; vote?: 'TRUE' | 'FALSE'; username?: string; stakeId?: string; voteId?: string } | null;
}) {
  const t = useTranslation();
  const [detail, setDetail] = useState<import('../types').SettlementRoundItem | null>(null);
  const [previousDetail, setPreviousDetail] = useState<import('../types').SettlementRoundItem | null>(null);
  const [stakes, setStakes] = useState<Array<{ id: string; side: string; amount: number; createdAt: string; roundId?: string | null; user: { username: string } }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.getRoundDetail(roundId).then(async d => {
      const [previous, s] = await Promise.all([
        d.previousRoundId ? api.getRoundDetail(d.previousRoundId) : Promise.resolve(null),
        api.getMessageStakes(messageId),
      ]);
      setDetail(d);
      setPreviousDetail(previous);
      setStakes(s.stakes);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [roundId, messageId]);

  if (loading) return <div className="text-xs text-[color:var(--text-muted)] p-2">{t('加载中...')}</div>;
  if (!detail) return <div className="text-xs text-[color:var(--text-muted)] p-2">{t('加载失败')}</div>;

  return <SettledRoundDetailView detail={detail} previousDetail={previousDetail} stakes={stakes} roundId={roundId} entryHighlight={entryHighlight} />;
}

/** Pure render — all data already loaded, no early returns */
function SettledRoundDetailView({ detail, previousDetail, stakes, roundId, entryHighlight }: {
  detail: import('../types').SettlementRoundItem;
  previousDetail: import('../types').SettlementRoundItem | null;
  stakes: Array<{ id: string; side: string; amount: number; createdAt: string; roundId?: string | null; user: { username: string } }>;
  roundId: string;
  entryHighlight?: { side?: 'PRO' | 'CON'; vote?: 'TRUE' | 'FALSE'; username?: string; stakeId?: string; voteId?: string } | null;
}) {
  const t = useTranslation();
  const auth = useOptionalAuth();
  const currentUser = auth?.user ?? null;

  const roundStakes = stakes.filter(s => s.roundId === roundId);
  const entries = roundStakes.map(s => ({
    id: s.id, entryId: s.id, kind: 'stake' as const, username: s.user.username,
    label: s.side, amount: s.amount, createdAt: s.createdAt,
  })).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const prevStakes = detail.previousRoundId ? stakes.filter(s => s.roundId === detail.previousRoundId) : [];
  const clawbackPro = prevStakes.filter(s => s.side === 'PRO').reduce((sum, s) => sum + s.amount, 0);
  const clawbackCon = prevStakes.filter(s => s.side === 'CON').reduce((sum, s) => sum + s.amount, 0);

  const roundWeights = detail.roundWeights ?? { TRUE: 0, FALSE: 0, UNKNOWN: 0 };
  const totalProAtSettlement = detail.totalProAtSettlement ?? null;
  const totalConAtSettlement = detail.totalConAtSettlement ?? null;

  return (
    <div className="p-2 space-y-2 text-xs bg-[color:var(--surface-panel)] text-[color:var(--text-primary)]">
      <div className="flex justify-between text-[color:var(--text-muted)]">
        <span className="text-[color:var(--text-secondary)]">{t('发起者: {0}', detail.createdBy?.username)}</span>
        <span>{new Date(detail.openedAt).toLocaleString(getLocale())}</span>
      </div>

      {detail.result && (
        <SettlementSummary
          weights={roundWeights}
          result={detail.result}
          previousResult={previousDetail?.result ?? null}
          totalProAtSettlement={totalProAtSettlement}
          totalConAtSettlement={totalConAtSettlement}
          showPersonal={!!currentUser && Boolean(detail.personalSettlement)}
          cumulativeWeights={detail.weights ?? { TRUE: 0, FALSE: 0, UNKNOWN: 0 }}
          personalSettlement={detail.personalSettlement}
        />
      )}

      {(clawbackPro > 0 || clawbackCon > 0) && (
        <div className="bg-[color:var(--surface-fffbeb)] border border-[color:var(--line-fde68a)] rounded px-2 py-1.5 text-xs">
          <span className="text-[color:var(--ink-fbbf24)] font-medium">{t('↩ 推翻扣回')}</span>
          <span className="text-[color:var(--text-muted)] ml-2">{t('PRO {0} · CON {1} · 合计 {2} 点', clawbackPro, clawbackCon, clawbackPro + clawbackCon)}</span>
        </div>
      )}

      <div>
        <div className="font-medium text-[color:var(--text-secondary)] mb-1">{t('记录 ({0}):', entries.length)}</div>
        {entries.length > 0 ? (
          <ul className="divide-y divide-[color:var(--border-default)] max-h-48 overflow-y-auto">
            {entries.map(e => {
              const isHighlighted = entryHighlight
                ? (entryHighlight.stakeId && e.kind === 'stake' && e.entryId === entryHighlight.stakeId) ||
                  ((!entryHighlight.stakeId && !entryHighlight.voteId) && (
                    (e.kind === 'stake' && entryHighlight.side && e.label === entryHighlight.side && (!entryHighlight.username || entryHighlight.username === e.username))
                  ))
                : false;
              const colorClass = e.label === 'PRO' ? 'text-[color:var(--ink-utility-green-700)]' : 'text-[color:var(--ink-utility-red-700)]';
              return (
                <li key={e.id} className={`py-1 flex justify-between px-1 rounded ${isHighlighted ? 'bg-[color:var(--surface-utility-yellow-100)] border border-[color:var(--line-utility-yellow-300)]' : ''}`}>
                  <span className="text-[color:var(--text-primary)]">{e.username}</span>
                  <span className={colorClass}>{t('{0} {1}点', e.label, e.amount)}</span>
                </li>
              );
            })}
          </ul>
        ) : <div className="text-[color:var(--text-muted)]">{t('无记录')}</div>}
      </div>
    </div>
  );
}

/** 我的押注 — 当前与会者在活跃轮次中的投票 */
function MyStakesInRound({ votes, currentUsername }: { votes: SettlementRoundItem['votes']; currentUsername: string }) {
  const t = useTranslation();
  if (!votes) return null;
  const myVotes = votes.filter(v => v.user.username === currentUsername);
  if (myVotes.length === 0) {
    return <div className="text-xs text-[color:var(--text-muted)]">{t('我的押注：尚未投票')}</div>;
  }
  const trueVotes = myVotes.filter(v => v.vote === 'TRUE');
  const falseVotes = myVotes.filter(v => v.vote === 'FALSE');
  const parts: string[] = [];
  if (trueVotes.length > 0) {
    parts.push(t('TRUE {0} 点', trueVotes.reduce((s, v) => s + v.amount, 0)));
  }
  if (falseVotes.length > 0) {
    parts.push(t('FALSE {0} 点', falseVotes.reduce((s, v) => s + v.amount, 0)));
  }
  return <div className="text-xs text-[color:var(--ink-4338ca)]">{t('我的押注：{0}', parts.join('  '))}</div>;
}

/** 结算结果摘要 — 纯展示：公开资金流向 + 个人收益 */
function SettlementSummary({ weights, result, previousResult, totalProAtSettlement, totalConAtSettlement, showPersonal, cumulativeWeights, personalSettlement }: {
  weights: { TRUE: number; FALSE: number };
  result: 'TRUE' | 'FALSE' | 'UNKNOWN';
  previousResult: 'TRUE' | 'FALSE' | 'UNKNOWN' | null;
  totalProAtSettlement: number | null;
  totalConAtSettlement: number | null;
  showPersonal: boolean;
  cumulativeWeights: { TRUE: number; FALSE: number; UNKNOWN: number };
  personalSettlement?: { principal: number; stakePrincipal: number; protocolFee: number; change: number; after: number; previousAfter?: number };
}) {
  const t = useTranslation();
  const totalStake = weights.TRUE + weights.FALSE;
  const totalAtSettlement = totalProAtSettlement !== null && totalConAtSettlement !== null
    ? totalProAtSettlement + totalConAtSettlement
    : null;
  const resultLabel = result === 'TRUE' ? t('TRUE（PRO 胜出）') : result === 'FALSE' ? t('FALSE（CON 胜出）') : t('UNKNOWN（PRO、CON 相等）');
  const resultChanged = previousResult !== null && previousResult !== result;
  const cumulativeTotal = cumulativeWeights.TRUE + cumulativeWeights.FALSE;

  if (result === 'UNKNOWN') {
    return (
      <div className="bg-[color:var(--surface-card)] rounded border border-[color:var(--border-default)] px-3 py-2 space-y-1 text-xs">
        <div className="text-[color:var(--text-secondary)]">{t('本轮本金 {0} 点：PRO 方 {1} 点，CON 方 {2} 点。', totalStake, weights.TRUE, weights.FALSE)}</div>
        <div className="text-[color:var(--text-secondary)]">{t('结算累计总计 {0} 点：PRO 方 {1} 点，CON 方 {2} 点。', cumulativeTotal, cumulativeWeights.TRUE, cumulativeWeights.FALSE)}</div>
        {totalAtSettlement !== null && (
          <div className="text-[color:var(--text-secondary)]">{t('本次结算完成时总押注 {0} 点：PRO 方 {1} 点，CON 方 {2} 点。', totalAtSettlement, totalProAtSettlement, totalConAtSettlement)}</div>
        )}
        <div className="text-[color:var(--ink-fbbf24)]">{t('本次结算结果：{0}。', resultLabel)}</div>
        {resultChanged && previousResult && (
          <div className="text-[color:var(--ink-fbbf24)]">{t('上轮结果：{0}；本轮结果不同，构成推翻，双方所有贡献点返还。', previousResult)}</div>
        )}
        {showPersonal && personalSettlement && (
          <div className="text-[color:var(--text-muted)] border-t border-[color:var(--border-default)] pt-1 mt-1">{t('截至本轮累计投入贡献 {0} 点（押注{1}点，协议费{2}点）', personalSettlement.principal, personalSettlement.stakePrincipal, personalSettlement.protocolFee)}{personalSettlement.previousAfter !== undefined && t(' → 上一轮结算为 {0} 点', personalSettlement.previousAfter)}
            {t(' → 本轮结算后贡献点为 {0} 点；本轮贡献点变化：{1}{2} 点。', personalSettlement.after, personalSettlement.change >= 0 ? t('收益') : t('损失'), Math.abs(personalSettlement.change))}
          </div>
        )}
      </div>
    );
  }

  const loserTotal = result === 'TRUE' ? weights.FALSE : weights.TRUE;
  const winnerTotal = result === 'TRUE' ? weights.TRUE : weights.FALSE;
  const rate = winnerTotal > 0 ? Math.round((loserTotal / winnerTotal) * 100) / 100 : 0;

  return (
    <div className="bg-[color:var(--surface-card)] rounded border border-[color:var(--border-default)] px-3 py-2 space-y-1 text-xs">
      {/* Public */}
      <div className="text-[color:var(--text-secondary)]">{t('本轮本金 {0} 点：PRO 方 {1} 点，CON 方 {2} 点。', totalStake, weights.TRUE, weights.FALSE)}</div>
      <div className="text-[color:var(--text-secondary)]">{t('结算累计总计 {0} 点：PRO 方 {1} 点，CON 方 {2} 点。', cumulativeTotal, cumulativeWeights.TRUE, cumulativeWeights.FALSE)}</div>
      {totalAtSettlement !== null && (
        <div className="text-[color:var(--text-secondary)]">{t('本次结算完成时总押注 {0} 点：PRO 方 {1} 点，CON 方 {2} 点。', totalAtSettlement, totalProAtSettlement, totalConAtSettlement)}</div>
      )}
      <div className="text-[color:var(--text-secondary)]">{t('本次结算结果：{0}。累计收益池 {1} 点；胜方每点押注收益 {2} 点，胜方贡献本金返还后按权重分配收益。', resultLabel, loserTotal, rate)}</div>
      {resultChanged && previousResult && (
        <div className="text-[color:var(--ink-fbbf24)]">{t('上轮结果：{0}；本轮结果不同，构成推翻，重新分配贡献点。', previousResult)}</div>
      )}
      {/* Personal */}
      {showPersonal && personalSettlement && (
        <div className="text-[color:var(--text-muted)] border-t border-[color:var(--border-default)] pt-1 mt-1">
          <span>{t('截至本轮累计投入贡献 {0} 点（押注{1}点，协议费{2}点）', personalSettlement.principal, personalSettlement.stakePrincipal, personalSettlement.protocolFee)}</span>
          {personalSettlement.previousAfter !== undefined && <span>{t(' → 上一轮结算为 {0} 点', personalSettlement.previousAfter)}</span>}
          <span>{t(' → 本轮结算后贡献点为 {0} 点；本轮贡献点变化：{1}{2} 点', personalSettlement.after, personalSettlement.change >= 0 ? t('收益') : t('损失'), Math.abs(personalSettlement.change))}</span>
        </div>
      )}
    </div>
  );
}
