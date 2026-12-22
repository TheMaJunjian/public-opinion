import { contextualLabel, dateFormatter } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Relation, User } from '../types';
import type { DemoEdge, DemoMessage } from '../utils/modelBridge';
import { buildLeaderboardMetrics } from '../utils/leaderboardMetrics';
import LeaderboardWindow from './LeaderboardWindow';
import { buildLeaderboardRows } from '../utils/leaderboardRows';
import { readLeaderboardPreferences, saveLeaderboardPreferences } from '../utils/leaderboardPreferences';
import type { LeaderboardWindowSize } from '../utils/leaderboardPreferences';
import LeaderboardTable from './LeaderboardTable';
import LeaderboardRefreshButton from './LeaderboardRefreshButton';
import { dialogStyles } from './dialogStyles';

const USER_COLUMNS = [
  { label: '#', width: 48 }, { label: '与会者ID', width: 180 }, { label: '与会者', width: 120 },
  { label: '充值贡献', width: 100 }, { label: '发送消息总数', width: 112 }, { label: '文本消息数', width: 100 },
  { label: '关系消息数', width: 100 }, { label: '被站队贡献点', width: 112 }, { label: '被表态贡献点', width: 112 },
  { label: '净支持率%', width: 100 }, { label: '被引用热度', width: 100 }, { label: '结算活跃度', width: 100 },
  { label: '累计使用贡献', width: 128 }, { label: '注册时间', width: 190 },
];
const MESSAGE_COLUMNS = [
  { label: '#', width: 48 }, { label: '消息ID', width: 180 }, { label: '消息摘要', width: 280 },
  { label: '议事人', width: 120 }, { label: '被押注总点', width: 100 }, { label: '被站队贡献点', width: 112 },
  { label: '被表态贡献点', width: 112 }, { label: '净支持率%', width: 100 }, { label: '被引用热度', width: 100 },
  { label: '结算活跃度', width: 100 }, { label: '正反差', width: 80 }, { label: '押注人数', width: 88 },
  { label: '激烈度', width: 88 }, { label: '议事人ID', width: 180 },
];

type UserSortKey =
  | 'rechargeContribution'
  | 'messageCount'
  | 'textMessageCount'
  | 'relationMessageCount'
  | 'usageContribution'
  | 'receivedTruthStake'
  | 'receivedStanceStake'
  | 'netSupportRate'
  | 'referenceHeat'
  | 'settlementActivity'
  | 'registeredAt';
type MessageSortKey =
  | 'stakeTotal'
  | 'sideGap'
  | 'bettors'
  | 'intensity'
  | 'truthStake'
  | 'stanceStake'
  | 'netSupportRate'
  | 'referenceHeat'
  | 'settlementActivity';

interface StakeCountItem {
  truth: { pro: number; con: number };
  value: { pro: number; con: number };
}

const registrationTimeFormat = dateFormatter({
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function RegistrationTime({ value }: { value: string }) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? <time dateTime={value}>{registrationTimeFormat(timestamp)}</time> : <>-</>;
}

export interface LeaderboardModalProps {
  scopeLabel?: string;
  globalRows?: ReturnType<typeof buildLeaderboardRows>;
  open: boolean;
  onClose: () => void;
  messages: DemoMessage[];
  edges: DemoEdge[];
  relations: Relation[];
  users: User[];
  onRefresh: () => void | Promise<boolean>;
  stakeCounts: Record<string, StakeCountItem>;
  messageBettorCounts: Record<string, number>;
}

function LeaderboardModal({
  scopeLabel,
  globalRows,
  open,
  onClose,
  messages,
  edges,
  relations,
  users,
  onRefresh,
  stakeCounts,
  messageBettorCounts,
}: LeaderboardModalProps) {
  const t = useTranslation();
  const [tab, setTab] = useState<'user' | 'message'>('user');
  const [userSort, setUserSort] = useState<UserSortKey>('messageCount');
  const [messageSort, setMessageSort] = useState<MessageSortKey>('stakeTotal');
  const [userSortDir, setUserSortDir] = useState<'desc' | 'asc'>('desc');
  const [messageSortDir, setMessageSortDir] = useState<'desc' | 'asc'>('desc');
  const [userMinTruthSample, setUserMinTruthSample] = useState(0);
  const [messageMinTruthSample, setMessageMinTruthSample] = useState(0);
  const [userKeyword, setUserKeyword] = useState('');
  const [messageKeyword, setMessageKeyword] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [messagePage, setMessagePage] = useState(1);
  const [savedPreferences] = useState(readLeaderboardPreferences);
  const [pageSize, setPageSize] = useState(savedPreferences.pageSize);
  const [windowSize, setWindowSize] = useState<LeaderboardWindowSize | null>(savedPreferences.windowSize);
  const [columnWidths, setColumnWidths] = useState(() => ({
    user: USER_COLUMNS.map(column => savedPreferences.columnWidths.user[column.label] ?? column.width),
    message: MESSAGE_COLUMNS.map(column => savedPreferences.columnWidths.message[column.label] ?? column.width),
  }));
  const persistedSettings = useRef({ pageSize, windowSize, columnWidths });
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const { userRows, messageRows } = useMemo(() => globalRows ?? buildLeaderboardRows(
    buildLeaderboardMetrics(messages, edges, relations, users), users, stakeCounts, messageBettorCounts),
    [globalRows, messages, edges, relations, users, stakeCounts, messageBettorCounts]);

  const sortedUserRows = useMemo(() => [...userRows].sort((a, b) => {
    if (userSort === 'registeredAt') {
      const left = Date.parse(a.registeredAt), right = Date.parse(b.registeredAt);
      // Unknown registration dates stay last in either direction.
      const validLeft = Number.isFinite(left), validRight = Number.isFinite(right);
      return Number(validRight) - Number(validLeft)
        || (validLeft && validRight ? (right - left) * (userSortDir === 'desc' ? 1 : -1) : 0)
        || a.userId.localeCompare(b.userId) || a.username.localeCompare(b.username);
    }
    return (b[userSort] - a[userSort]) * (userSortDir === 'desc' ? 1 : -1);
  }), [userRows, userSort, userSortDir]);

  const filteredUserRows = useMemo(() => {
    const normalized = userKeyword.trim().toLowerCase();
    let rows = sortedUserRows;
    if (userSort === 'netSupportRate') {
      rows = rows.filter(row => row.receivedTruthStake >= userMinTruthSample);
    }
    if (!normalized) return rows;
    return rows.filter(row =>
      row.userId.toLowerCase().includes(normalized) ||
      row.username.toLowerCase().includes(normalized)
    );
  }, [sortedUserRows, userSort, userMinTruthSample, userKeyword]);

  const sortedMessageRows = useMemo(() => [...messageRows].sort((a, b) =>
    (b[messageSort] - a[messageSort]) * (messageSortDir === 'desc' ? 1 : -1)), [messageRows, messageSort, messageSortDir]);

  const filteredMessageRows = useMemo(() => {
    const normalized = messageKeyword.trim().toLowerCase();
    let rows = sortedMessageRows;
    if (messageSort === 'netSupportRate') {
      rows = rows.filter(row => row.truthStake >= messageMinTruthSample);
    }
    if (!normalized) return rows;
    return rows.filter(row => row.messageId.toLowerCase().includes(normalized)
      || row.userId.toLowerCase().includes(normalized) || row.username.toLowerCase().includes(normalized));
  }, [sortedMessageRows, messageSort, messageMinTruthSample, messageKeyword]);

  const userPageCount = Math.max(1, Math.ceil(filteredUserRows.length / pageSize));
  const messagePageCount = Math.max(1, Math.ceil(filteredMessageRows.length / pageSize));
  const currentUserPage = Math.min(userPage, userPageCount);
  const currentMessagePage = Math.min(messagePage, messagePageCount);
  const currentPage = tab === 'user' ? currentUserPage : currentMessagePage;
  const pageCount = tab === 'user' ? userPageCount : messagePageCount;
  const totalRows = tab === 'user' ? filteredUserRows.length : filteredMessageRows.length;
  const userOffset = (currentUserPage - 1) * pageSize;
  const messageOffset = (currentMessagePage - 1) * pageSize;
  const offset = tab === 'user' ? userOffset : messageOffset;
  const setPage = tab === 'user' ? setUserPage : setMessagePage;
  const columns = tab === 'user' ? USER_COLUMNS : MESSAGE_COLUMNS;
  const resizeColumn = (index: number, width: number) => setColumnWidths(previous => previous[tab][index] === width ? previous : ({
    ...previous,
    [tab]: previous[tab].map((value, columnIndex) => columnIndex === index ? width : value),
  }));

  useEffect(() => {
    const previous = persistedSettings.current;
    if (previous.pageSize === pageSize && previous.windowSize === windowSize && previous.columnWidths === columnWidths) return;
    persistedSettings.current = { pageSize, windowSize, columnWidths };
    saveLeaderboardPreferences({
      pageSize, windowSize, columnWidths: {
        user: Object.fromEntries(USER_COLUMNS.map((column, index) => [column.label, columnWidths.user[index]])),
        message: Object.fromEntries(MESSAGE_COLUMNS.map((column, index) => [column.label, columnWidths.message[index]])),
      },
    });
  }, [pageSize, windowSize, columnWidths]);

  useEffect(() => { setUserPage(page => Math.min(page, userPageCount)); }, [userPageCount]);
  useEffect(() => { setMessagePage(page => Math.min(page, messagePageCount)); }, [messagePageCount]);
  useEffect(() => {
    if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0;
  }, [tab, currentPage, pageSize, filteredUserRows, filteredMessageRows]);

  if (!open) return null;

  return (
    <LeaderboardWindow
      size={windowSize}
      contentWidth={columnWidths[tab].reduce((total, width) => total + width, 0) + 26}
      onSizeChange={setWindowSize}
      onClose={onClose}
      scrollResetKey={`${tab}:${currentPage}:${pageSize}:${userSort}:${messageSort}:${userSortDir}:${messageSortDir}:${userKeyword}:${messageKeyword}:${userMinTruthSample}:${messageMinTruthSample}`}
      header={(
        <div style={{ ...dialogStyles.header, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-e2e8f0)' }}>{scopeLabel ? t('{0}排行榜', scopeLabel) : t('排行榜')}</div>
            <LeaderboardRefreshButton onRefresh={onRefresh} />
            <button
              onClick={() => setWindowSize(null)}
              style={{ border: '1px solid var(--line-475569)', background: 'var(--surface-1e293b)', color: 'var(--ink-cbd5e1)', borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 12 }}
              title={t('按当前列宽和本页内容自动调整窗口大小')}
            >{t('自适应窗口')}</button>
            <button
              onClick={() => setColumnWidths(previous => columns.every((column, index) => previous[tab][index] === column.width)
                ? previous : ({ ...previous, [tab]: columns.map(column => column.width) }))}
              style={{ border: '1px solid var(--line-475569)', background: 'var(--surface-1e293b)', color: 'var(--ink-cbd5e1)', borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 12 }}
              title={t('恢复当前榜单的默认列宽')}
            >{t('重置列宽')}</button>
          </div>
          <button
            onClick={onClose}
            style={{
              ...dialogStyles.button,
              flexShrink: 0,
            }}
          >{t('关闭')}</button>
        </div>
      )}
      footer={(<>
        <nav aria-label={t('排行榜分页')} style={{ flexShrink: 0, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, padding: '8px 12px', borderTop: '1px solid var(--line-2b3440)', color: 'var(--ink-cbd5e1)', fontSize: 12 }}>
          <span role="status">{t('共 {0} 条 · 第 {1}–{2} 条', totalRows, totalRows === 0 ? 0 : offset + 1, Math.min(offset + pageSize, totalRows))}</span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{t('每页')}<select aria-label={t('每页条数')} value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setUserPage(1); setMessagePage(1); }} style={{ background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '3px 6px' }}>
              {[20, 50, 100].map(size => <option key={size} value={size}>{t('{0} 条', size)}</option>)}
            </select>
          </label>
          {[
            { label: contextualLabel('pagination', '首页'), page: 1, disabled: currentPage <= 1 },
            { label: t('上一页'), page: currentPage - 1, disabled: currentPage <= 1 },
          ].map(item => <button key={item.label} disabled={item.disabled} onClick={() => setPage(item.page)} style={{ background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '3px 8px', cursor: item.disabled ? 'default' : 'pointer', opacity: item.disabled ? 0.4 : 1 }}>{item.label}</button>)}
          <span>{t('第 {0} / {1} 页', currentPage, pageCount)}</span>
          {[
            { label: t('下一页'), page: currentPage + 1, disabled: currentPage >= pageCount },
            { label: t('末页'), page: pageCount, disabled: currentPage >= pageCount },
          ].map(item => <button key={item.label} disabled={item.disabled} onClick={() => setPage(item.page)} style={{ background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '3px 8px', cursor: item.disabled ? 'default' : 'pointer', opacity: item.disabled ? 0.4 : 1 }}>{item.label}</button>)}
        </nav>
        <div style={{ flexShrink: 0, padding: '4px 24px 6px 12px', borderTop: '1px solid var(--line-2b3440)', color: 'var(--ink-94a3b8)', fontSize: 11, textAlign: 'right' }}>{t('设置自动保存 · 拖动右下角调整宽高，松开后居中')}</div>
      </>)}
    >
        <div style={{ flex: 'var(--leaderboard-body-flex, 0 1 auto)', minHeight: 0, overflow: 'var(--leaderboard-body-overflow, visible)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: 12, display: 'flex', gap: 8, borderBottom: '1px solid var(--line-2b3440)', flexShrink: 0 }}>
          <button
            className="leaderboard-tab" aria-pressed={tab === 'user'}
            onClick={() => setTab('user')}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: tab === 'user' ? '1px solid var(--line-38bdf8)' : '1px solid var(--line-475569)',
              background: tab === 'user' ? 'var(--surface-rgba-56-189-248-0-15)' : 'var(--surface-0f172a)',
              color: tab === 'user' ? 'var(--ink-7dd3fc)' : 'var(--ink-cbd5e1)',
              cursor: 'pointer',
              fontSize: 12,
            }}
          >{t('人榜')}</button>
          <button
            className="leaderboard-tab" aria-pressed={tab === 'message'}
            onClick={() => setTab('message')}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: tab === 'message' ? '1px solid var(--line-f59e0b)' : '1px solid var(--line-475569)',
              background: tab === 'message' ? 'var(--surface-rgba-245-158-11-0-15)' : 'var(--surface-0f172a)',
              color: tab === 'message' ? 'var(--ink-fcd34d)' : 'var(--ink-cbd5e1)',
              cursor: 'pointer',
              fontSize: 12,
            }}
          >{t('消息榜')}</button>
        </div>

        <div style={{ padding: '8px 12px', color: 'var(--ink-94a3b8)', fontSize: 11, flexShrink: 0 }}>{t('消息与押注统计当前讨论范围，旧消息继续计入；充值贡献和累计使用贡献按账号统计清零后的实际获得点数。自动发点记录不计消息数。总数 = 文本消息数 + 关系消息数；结算记录按发起人或触发人归属，结算活跃度按轮次去重。')}</div>

        {tab === 'user' ? (
          <>
            <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line-2b3440)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
              <span style={{ fontSize: 12, color: 'var(--ink-94a3b8)' }}>{t('排序条件：')}</span>
              <select
                aria-label={t('排序条件')}
                value={userSort}
                onChange={(e) => { setUserSort(e.target.value as UserSortKey); setUserPage(1); }}
                style={{ background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '4px 8px', fontSize: 12 }}
              >
                <option value="rechargeContribution">{t('按充值贡献')}</option>
                <option value="messageCount">{t('按发送消息总数')}</option>
                <option value="textMessageCount">{t('按文本消息数')}</option>
                <option value="relationMessageCount">{t('按关系消息数')}</option>
                <option value="receivedTruthStake">{t('按被站队贡献点')}</option>
                <option value="receivedStanceStake">{t('按被表态贡献点')}</option>
                <option value="netSupportRate">{t('按净支持率')}</option>
                <option value="referenceHeat">{t('按被引用热度')}</option>
                <option value="settlementActivity">{t('按结算活跃度')}</option>
                <option value="usageContribution">{t('按累计使用贡献')}</option>
                <option value="registeredAt">{t('按注册时间')}</option>
              </select>
              <button
                onClick={() => { setUserSortDir(prev => prev === 'desc' ? 'asc' : 'desc'); setUserPage(1); }}
                style={{ background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}
                title={t('切换排序方向')}
              >
                {userSortDir === 'desc' ? t('降序') : t('升序')}
              </button>
              <input
                type="text"
                value={userKeyword}
                onChange={(e) => { setUserKeyword(e.target.value); setUserPage(1); }}
                placeholder={t('搜索与会者ID/与会者')}
                style={{ minWidth: 180, background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '4px 8px', fontSize: 12 }}
              />
              {userSort === 'netSupportRate' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ink-94a3b8)', fontSize: 12 }}>{t('最小样本(被站队点)')}<input
                    type="number"
                    min={0}
                    value={userMinTruthSample}
                    onChange={(e) => { setUserMinTruthSample(Math.max(0, Number(e.target.value || 0))); setUserPage(1); }}
                    style={{ width: 84, background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '3px 6px', fontSize: 12 }}
                  />
                </label>
              )}
              <span style={{ fontSize: 11, color: 'var(--ink-64748b)' }}>{t('充值贡献按历史已入账金额统计。累计使用贡献含计时获得和零点补发，消费或抵扣欠额不减少累计值。')}</span>
            </div>
            <div ref={tableScrollRef} style={{ overflow: 'var(--leaderboard-table-overflow, visible)', padding: 12, flex: 'var(--leaderboard-table-flex, 0 0 auto)', minHeight: 'var(--leaderboard-table-min-height, 0px)' }}>
              <LeaderboardTable key="user" columns={USER_COLUMNS} widths={columnWidths.user} onResize={resizeColumn} stickyTop="var(--leaderboard-table-sticky-top, var(--leaderboard-header-height, 0px))">
                  {filteredUserRows.slice(userOffset, userOffset + pageSize).map((row, idx) => (
                    <tr key={`${row.userId || 'unknown'}::${row.username}`} style={{ color: 'var(--ink-e2e8f0)' }}>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{userOffset + idx + 1}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)', color: 'var(--ink-94a3b8)' }}>{row.userId || '-'}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)', fontWeight: 600 }}>{row.username}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.rechargeContribution}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.messageCount}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.textMessageCount}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.relationMessageCount}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.receivedTruthStake}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.receivedStanceStake}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.netSupportRate.toFixed(2)}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.referenceHeat}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.settlementActivity}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.usageContribution}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)', whiteSpace: 'nowrap', color: 'var(--ink-94a3b8)' }}><RegistrationTime value={row.registeredAt} /></td>
                    </tr>
                  ))}
              </LeaderboardTable>
              {filteredUserRows.length === 0 && <p style={{ color: 'var(--ink-94a3b8)', fontSize: 12 }}>{t('未找到符合条件的记录')}</p>}
            </div>
          </>
        ) : (
          <>
            <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line-2b3440)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', flexShrink: 0 }}>
              <span style={{ fontSize: 12, color: 'var(--ink-94a3b8)' }}>{t('排序条件：')}</span>
              <select
                aria-label={t('排序条件')}
                value={messageSort}
                onChange={(e) => { setMessageSort(e.target.value as MessageSortKey); setMessagePage(1); }}
                style={{ background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '4px 8px', fontSize: 12 }}
              >
                <option value="stakeTotal">{t('按被押注总点')}</option>
                <option value="truthStake">{t('按被站队贡献点')}</option>
                <option value="stanceStake">{t('按被表态贡献点')}</option>
                <option value="netSupportRate">{t('按净支持率')}</option>
                <option value="referenceHeat">{t('按被引用热度')}</option>
                <option value="settlementActivity">{t('按结算活跃度')}</option>
                <option value="sideGap">{t('按正反差距最大')}</option>
                <option value="bettors">{t('按押注人数')}</option>
                <option value="intensity">{t('按争论激烈程度')}</option>
              </select>
              <button
                onClick={() => { setMessageSortDir(prev => prev === 'desc' ? 'asc' : 'desc'); setMessagePage(1); }}
                style={{ background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}
                title={t('切换排序方向')}
              >
                {messageSortDir === 'desc' ? t('降序') : t('升序')}
              </button>
              <input
                type="text"
                value={messageKeyword}
                onChange={(e) => { setMessageKeyword(e.target.value); setMessagePage(1); }}
                placeholder={t('搜索消息ID/议事人ID/议事人')}
                style={{ minWidth: 180, background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '4px 8px', fontSize: 12 }}
              />
              {messageSort === 'netSupportRate' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ink-94a3b8)', fontSize: 12 }}>{t('最小样本(被站队点)')}<input
                    type="number"
                    min={0}
                    value={messageMinTruthSample}
                    onChange={(e) => { setMessageMinTruthSample(Math.max(0, Number(e.target.value || 0))); setMessagePage(1); }}
                    style={{ width: 84, background: 'var(--surface-0b1220)', color: 'var(--ink-e2e8f0)', border: '1px solid var(--line-334155)', borderRadius: 6, padding: '3px 6px', fontSize: 12 }}
                  />
                </label>
              )}
              <span style={{ fontSize: 11, color: 'var(--ink-64748b)' }}>{t('激烈度综合被押注规模、正反均衡度与押注人数')}</span>
            </div>
            <div ref={tableScrollRef} style={{ overflow: 'var(--leaderboard-table-overflow, visible)', padding: 12, flex: 'var(--leaderboard-table-flex, 0 0 auto)', minHeight: 'var(--leaderboard-table-min-height, 0px)' }}>
              <LeaderboardTable key="message" columns={MESSAGE_COLUMNS} widths={columnWidths.message} onResize={resizeColumn} stickyTop="var(--leaderboard-table-sticky-top, var(--leaderboard-header-height, 0px))">
                  {filteredMessageRows.slice(messageOffset, messageOffset + pageSize).map((row, idx) => (
                    <tr key={row.messageId} style={{ color: 'var(--ink-e2e8f0)' }}>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{messageOffset + idx + 1}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)', maxWidth: 180, wordBreak: 'break-all', color: 'var(--ink-94a3b8)' }}>{row.messageId}</td>
                      <td title={row.preview} style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.preview}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.username}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.stakeTotal}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.truthStake}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.stanceStake}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.netSupportRate.toFixed(2)}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.referenceHeat}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.settlementActivity}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.sideGap}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.bettors}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)' }}>{row.intensity.toFixed(2)}</td>
                      <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--line-1e293b)', maxWidth: 180, wordBreak: 'break-all', color: 'var(--ink-94a3b8)' }}>{row.userId || '-'}</td>
                    </tr>
                  ))}
              </LeaderboardTable>
              {filteredMessageRows.length === 0 && <p style={{ color: 'var(--ink-94a3b8)', fontSize: 12 }}>{t('未找到符合条件的记录')}</p>}
            </div>
          </>
        )}
        </div>
    </LeaderboardWindow>
  );
}

// Keep one cached snapshot after closing, without reacting to background workbench updates.
// Reopening always accepts the latest props; the window DOM and observers only exist while open.
export default memo(LeaderboardModal, (previous, next) =>
  (!previous.open && !next.open) || (Object.keys(previous) as (keyof LeaderboardModalProps)[]).every(key => previous[key] === next[key]));
