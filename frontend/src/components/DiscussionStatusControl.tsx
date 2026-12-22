import { useTranslation } from '../i18n/useTranslation';
import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import type { DiscussionPageState } from '../data/discussionClient';
import DiscussionNavigation from './DiscussionNavigation';
import { DiscussionLoadMoreButton } from './DiscussionReplies';
import PromptModal from './PromptModal';
import { dialogStyles } from './dialogStyles';

export default function DiscussionStatusControl({ state, navigation, onLoadMore, onRefresh, onOpenFull, onOpenReader }: {
  state: DiscussionPageState | null;
  navigation?: ComponentProps<typeof DiscussionNavigation>;
  onLoadMore?: (messageId: string) => Promise<void>;
  onRefresh: () => void;
  onOpenFull: () => void;
  onOpenReader?: () => void;
}) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  useLayoutEffect(() => { if (open) closeButton.current?.focus({ preventScroll: true }); }, [open]);
  const status = state?.error ? t('加载失败') : state?.loading ? t('正在加载') : state ? t('已加载 {0} 条关联消息', state.loadedCount) : t('完整工作台');
  const scopeNotice = state?.error ? t('当前范围加载未完成。')
    : state?.loading ? t('正在加载当前范围的关联消息。')
    : !state?.hasMore ? t('当前范围的关联消息已全部加载。')
    : onLoadMore ? null : t('还可继续加载更多消息。');
  return <>
    {onOpenReader && <button type="button" className="workbench-toolbar-action" style={{ ...dialogStyles.button, whiteSpace: 'nowrap', fontSize: 12, padding: '2px 8px' }}
      title={t('阅读原文、参与情况和直接回应')} onClick={onOpenReader}>{t('阅读讨论')}</button>}
    <button ref={trigger} type="button" className="workbench-toolbar-action" aria-haspopup="dialog" aria-expanded={open}
      title={t('讨论详情：{0}', status)} onClick={() => setOpen(true)}
      style={{ position: 'relative', flexShrink: 0, whiteSpace: 'nowrap', padding: '2px 8px', borderRadius: 4,
        border: '1px solid var(--line-666)', background: 'var(--surface-333)', color: 'var(--ink-fff)',
        fontSize: 12, fontWeight: 400, cursor: 'pointer' }}>{t('讨论详情')}{state?.error && <span aria-label={t('加载失败')} style={{ position: 'absolute', top: 1, right: 1, width: 6, height: 6, borderRadius: '50%', background: 'var(--ink-f87171)' }} />}
    </button>
    <PromptModal open={open} title={t('讨论详情')} closeOnly confirmButtonRef={closeButton}
      onConfirm={close} lockScroll={false}
      dialogProps={{ onKeyDown: event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key === 'Tab') {
          const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), summary');
          const first = controls[0], last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      } }}
      message={<section aria-label={t('当前讨论范围')} style={{ display: 'grid', gap: 12, whiteSpace: 'normal' }}>
        <strong>{state ? state.classificationId === 'root' ? t('根目录') : t('当前讨论') : t('完整工作台')}</strong>
        {state ? <>
          <span role="status">{t('已加载 {0} 条关联消息{1}', state.loadedCount, state.loading ? t('，正在更新…') : '')}</span>
          {onOpenReader && !state.classificationId && <span>{t('这里统计分页加载的关联消息。随原文载入的表态和批注不占分页名额，阅读页会把附带的理由列为回应。')}</span>}
          {scopeNotice && <span>{scopeNotice}</span>}
          <span>{t('筛选与对比作用于已加载的消息')}</span>
          {state.error && <div role="alert">{state.error}</div>}
        </> : <span>{t('消息随浏览按需加载。')}</span>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {state && onLoadMore && <DiscussionLoadMoreButton state={state} style={dialogStyles.button} onMore={id => {
            closeButton.current?.focus({ preventScroll: true });
            return onLoadMore(id);
          }} />}
          <button type="button" style={dialogStyles.button} disabled={state?.loading} onClick={onRefresh}>
            {state?.loading && !state.loadingMore ? t('正在更新…') : state ? t('刷新讨论') : t('刷新工作台')}
          </button>
          {state && <button type="button" style={dialogStyles.button} onClick={() => { close(); onOpenFull(); }}>{t('打开完整工作台')}</button>}
        </div>
        {navigation && <DiscussionNavigation {...navigation}
          onCategory={id => { close(); navigation.onCategory(id); }}
          onRelated={() => { close(); navigation.onRelated(); }} />}
      </section>} />
  </>;
}
