import { useTranslation } from '../../i18n/useTranslation';
import { useId } from 'react';
import { participationCost, type DiscussionBalance, type Participation } from '@gonglun/core';
import { useReaderPoints } from '../../components/readerPoints';
import { actionNames, isVote, reasonCost, waitText, type PriceRules } from './participation';

function EntryHint({ owner, prices }: { owner?: string; prices: PriceRules }) {
  const t = useTranslation();
  const balance = useReaderPoints(owner);
  const minimum = participationCost('agree', false, 1, prices).total;
  const short = !balance?.failed && balance?.available != null ? minimum - balance.available : 0;
  const eta = short > 0 && waitText(short, balance?.timer ?? null);
  return <p className="reader-note reader-entry">{t('表态时附上理由另需 {0} 点。{1}', reasonCost(prices), !owner ? t('登录后保持页面开启可积累贡献点。') : short > 0 ?
      t('只表态还差 {0} 点{1}。', short, eta ? t('，保持页面开启{0}', eta) : t('，保持页面开启可积累贡献点')) : t('预览免费，确认后才发布。'))}</p>;
}

interface Options {
  choices: Participation[];
  active?: Participation;
  prices?: PriceRules;
  owner?: string;
  showHint: boolean;
  disabled: boolean;
  choose: (choice: Participation) => void;
}

export function ParticipationOptions({ choices, active, prices, owner, showHint, disabled, choose }: Options) {
  const t = useTranslation();
  const id = useId();
  return <>
    <div className="reader-actions" role="group" aria-label={t('选择参与方式')}>
      {choices.map(choice => <button key={choice} type="button" disabled={disabled} aria-label={actionNames[choice]}
        aria-describedby={prices ? id + choice : undefined} aria-pressed={choice === active}
        onClick={() => choose(choice)} data-action={choice}>
        {actionNames[choice]}
        {prices && <small id={id + choice}>{t('{0} 点', participationCost(choice, false, 1, prices).total)}{isVote(choice) && t('起')}</small>}
      </button>)}
    </div>
    {!active && prices && showHint && <EntryHint owner={owner} prices={prices} />}
  </>;
}

export function VotePreview({ stance, action, points }: {
  stance?: DiscussionBalance | null; action: Participation; points: number;
}) {
  const t = useTranslation();
  if (stance?.status === 'frozen') return <p className="reader-note">{t('本轮已冻结，请先核对最新状态。')}</p>;
  const agree = action === 'agree';
  const before = (agree ? stance?.pro : stance?.con)?.points ?? 0;
  const mine = stance?.mine;
  return <p className="reader-note">{t('按当前页面估算，{0} {1} → {2} 点。', actionNames[action], before, before + points)}{mine && t('你的累计投入将变为支持 {0} 点、反对 {1} 点。', mine.pro + (agree ? points : 0), mine.con + (agree ? 0 : points))}
    {stance?.status === 'settled' ? t('这次表态会开启新一轮，结算时会撤回上轮分配并重新计算。') : t('实际点数以发布时的记录为准。')}</p>;
}

/** A second, independently published reply has its own link and fee. Never
 * switch the public content in response to a balance change alone. */
export function ReasonChoice({ action, points, alone, rules, available, omitted, disabled, change }: {
  action: Participation; points: number; alone: number; rules: PriceRules; available?: number | null;
  omitted: boolean; disabled: boolean; change: (omit: boolean) => void;
}) {
  const t = useTranslation();
  const description = useId();
  const together = participationCost(action, true, points, rules).total;
  const reply = participationCost('reply', true, 1, rules).total;
  const separate = alone + reply;
  if (!Number.isSafeInteger(separate) || !Number.isSafeInteger(together)) return null;
  if (!omitted && (available == null || available < alone || available >= together)) return null;
  return <div className="reader-reason-choice reader-note">
    <button type="button" disabled={disabled} aria-describedby={description} onClick={() => change(!omitted)}>
      {omitted ? t('预览附理由 · {0} 点', together) : t('预览只表态 · {0} 点', alone)}
    </button>
    <p id={description}>{t('若以后把理由作为普通回复另发，按当前规则再需 {0} 点，两次共 {1} 点。一起发共 {2} 点。', reply, separate, together)}</p>
  </div>;
}
