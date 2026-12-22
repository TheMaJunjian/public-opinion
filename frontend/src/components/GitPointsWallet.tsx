import { getLocale } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useEffect, useMemo, useState } from 'react';
import { historyPageSize, usageDay, type PointReceipt, type RecoveredPointProof } from '@gonglun/core';
import type { GitPointsView } from '../utils/gitRepositoryPoints';
import { dialogStyles } from './dialogStyles';

function RecoveredProofs({ records, repository }: { records: ReadonlyMap<number, RecoveredPointProof>; repository: string }) {
  const t = useTranslation();
  const [selected, setSelected] = useState(0);
  const rows = useMemo(() => [...records.values()], [records]);
  const pages = Math.ceil(rows.length / historyPageSize), page = Math.min(selected, pages - 1);
  return <details><summary>{t('已从本机凭据恢复 {0} 条记录', records.size)}</summary>
    <small>{t('原始凭据与事前保存的指纹吻合，余额已按原规则重算。')}</small>
    <ul className="git-issue-list">{rows.slice(page * historyPageSize, (page + 1) * historyPageSize).map(r =>
      <li key={r.comment}>{t('{0} · Issue #{1} · 评论 {2} ', r.kind === 'beat' ? t('使用计时') : t('发言请求'), r.issue, r.comment)}<a href={repository + '/issues/' + r.issue + (r.edited ? '#issuecomment-' + r.comment : '')}
          target="_blank" rel="noreferrer">{r.edited ? t('查看修改历史') : t('查看所在 Issue')}</a></li>)}</ul>
    {pages > 1 && <nav className="git-issue-pagination" aria-label={t('恢复凭据分页')}>
      <button type="button" disabled={page === 0} onClick={() => setSelected(page - 1)}>{t('上一页')}</button>
      <span>{t('第 {0} / {1} 页', page + 1, pages)}</span>
      <button type="button" disabled={page + 1 === pages} onClick={() => setSelected(page + 1)}>{t('下一页')}</button>
    </nav>}
  </details>;
}

export default function GitPointsWallet({ view, refresh }: { view: GitPointsView; refresh(): void }) {
  const t = useTranslation();
  const { policy, client, user, balance } = view;
  const [open, setOpen] = useState(false), [older, setOlder] = useState(0);
  const count = balance?.count ?? 0, last = Math.ceil(count / historyPageSize);
  const today = usageDay(client.now());
  const confirmed = balance?.usage?.day === today ? balance.usage.earned : 0;
  const awaiting = view.clockStatus?.day === today ? Math.max(0, (view.clockStatus.earned ?? 0) - confirmed) : 0;
  const page = Math.max(1, last - older);
  const [history, setHistory] = useState<{page: number; rows?: PointReceipt[]; error?: string}>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || !user || !count) return;
    const stop = new AbortController();
    setHistory(undefined);
    client.history(user.id, page, stop.signal).then(rows => {
      if (!stop.signal.aborted) setHistory({page, rows: [...rows].reverse()});
    }).catch(e => { if (!stop.signal.aborted) setHistory({page, error: e instanceof Error ? e.message : t('读取流水失败。')}); });
    return () => stop.abort();
  }, [open, user, client, count, balance?.available, page, retry]);
  return <section aria-label={t('仓库贡献点')} className="git-meeting-form">
    <strong>{t('仓库贡献点')}</strong>
    <small>{t('{0}每条文字或关系收取 {1} 点协议费，入账后显示发言。', policy.service?t('仓库登记的公论服务统一结算使用时长和发言支出。'):t('此仓库使用旧版计时协议。仓库管理员可更新贡献点工作流，启用集中结算。'), policy.fee)}</small>
    {balance ? <span>{t('可用 {0} 点 · 锁定 {1} 点', balance.available, balance.locked)}</span> : <small>{t('连接 GitHub 账号后可查看个人余额和流水。')}</small>}
    {!!view.recovered?.size && <RecoveredProofs records={view.recovered} repository={client.source.repository} />}
    {view.backupUnavailable && <small role="status">{t('本机未能保存完整的恢复凭据。请检查浏览器存储空间和权限后重新同步。')}</small>}
    <small>{policy.service?t('累计前台使用 1 分钟得 1 点。切到后台暂停，同账号在多场讨论的重叠时长合并计算。'):t('连接成员账号并打开讨论即开始计时。当天第 1 点等 1 秒，第 2 点再等 2 秒，逐轮递增。北京时间零点补发等待中的一轮。')}{' '}<a href={client.source.repository + '/issues/' + policy.journal} target="_blank" rel="noreferrer">{policy.service?t('查看仓库服务登记'):t('查看计时记录')}</a></small>
    {user && <small role={view.clockStatus?.failed ? 'alert' : 'status'}>{view.clockStatus?.message ?? (view.member === false ? t('当前账号可只读阅览，仓库成员可累计使用时长。') : t('正在连接仓库计时'))}
      {view.clockStatus?.waitSeconds && t(' · 本轮 ') + view.clockStatus.waitSeconds + t(' 秒')}
      {policy.service ? (view.clockStatus?.duration!==undefined && t(' · 累计 ')+Math.floor(view.clockStatus.duration/60000)+t(' 分钟'))
        : t(' · 今日已确认 ') + confirmed + t(' 轮')}{awaiting > 0 && ' · ' + awaiting + t(' 轮待入账')}</small>}
    {view.pending > 0 && <small role="status">{t('{0} 笔请求等待公论核对', view.pending)}</small>}
    {view.latest && <small role="status">{view.latest.accepted ? t('最近请求已入账') : t('最近请求未入账 · ') + view.latest.reason}</small>}
    {user && <div><button type="button" style={dialogStyles.button} onClick={() => {setOpen(!open); setOlder(0);}}>{t('收支明细')}</button>
      <button type="button" style={dialogStyles.button} onClick={refresh}>{t('刷新余额')}</button></div>}
    {open && <div aria-label={t('贡献点流水')}>{count === 0 ? <small>{t('暂无收支记录。')}</small> : history?.page !== page ? <small>{t('正在读取流水…')}</small>
      : history.error ? <small role="alert">{history.error} <button type="button" onClick={() => setRetry(n => n + 1)}>{t('重试')}</button></small>
      : <ul className="git-issue-list">{history.rows?.map(row => {
        const restored = view.recovered?.get(row.comment);
        const link = client.source.repository + '/issues/' + row.issue + (!row.comment || restored && !restored.edited ? '' : '#issuecomment-' + row.comment);
        return <li key={row.actor + '/' + row.id}>
          <a href={link} target="_blank" rel="noreferrer">
            #{row.issue} · {row.kind === 'usage' ? row.reason ?? t('使用计时贡献') : t('发言协议费')}</a>
          <small>{row.accepted ? (row.amount > 0 ? '+' : '') + row.amount + t(' 点') : t('未入账 · ') + row.reason}
            {row.ruleVersion === 4 && row.kind === 'usage' ? t(' · 最近结算 ') : t(' · 余额 ') + row.balance + t(' 点 · ')}{new Date(row.at).toLocaleString(getLocale())}
            {restored && t(' · 本机凭据')}</small>
        </li>;
      })}</ul>}
      {last > 1 && <nav className="git-issue-pagination" aria-label={t('流水分页')}>
        <button type="button" disabled={page === last} onClick={() => setOlder(n => Math.max(0, n - 1))}>{t('较新记录')}</button>
        <span>{t('第 {0} / {1} 页', last - page + 1, last)}</span>
        <button type="button" disabled={page === 1} onClick={() => setOlder(n => n + 1)}>{t('较早记录')}</button>
      </nav>}
    </div>}
  </section>;
}
