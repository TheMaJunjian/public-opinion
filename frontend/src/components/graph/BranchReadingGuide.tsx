import { translate } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { branchShare, shareLabel, type BranchReading } from '../../utils/branchReading';
import { getMessageCardContent } from '../../utils/messageDisplay';
import type { DemoMessage } from '../../utils/modelBridge';
import './branchReadingGuide.css';

export interface BranchGuideControls {
  dock: HTMLDivElement | null;
  selection: { canvas: string; id: string } | null;
  select: (selection: BranchGuideControls['selection']) => void;
  partial: boolean;
  locate: (id: string) => void;
}

function measure(tree: BranchReading, id: string, partial: boolean) {
  const share = branchShare(tree, id);
  if (!share) return null;
  const label = share.ratio !== null ? shareLabel(share.ratio) :
    share.only ? (partial ? translate('已加载 1 支') : translate('图内唯一分支')) : translate('分支起点');
  return { ...share, label };
}

export function BranchShareBadge({ tree, id, partial, active }: {
  tree: BranchReading; id: string; partial: boolean; active: boolean;
}) {
  const t = useTranslation();
  const value = measure(tree, id, partial);
  if (!value) return null;
  return <span className="branch-share-badge" data-branch-share={id} data-active={active || undefined}
    title={t('条数含本条及其主树后续消息，占比按当前图中已加载的同级分支计算')}>
    {value.ratio !== null && <span className="branch-share-track" aria-hidden="true"><i style={{width: value.ratio * 100 + '%'}} /></span>}
    <span>{t('{0} 条 · {1}', value.count, value.label)}</span>
  </span>;
}

export function BranchReadingGuide({ dock, tree, id, catalog, partial, onSelect, onLocate, onClose }: {
  dock: HTMLElement; tree: BranchReading; id: string; catalog: ReadonlyMap<string, DemoMessage>;
  partial: boolean; onSelect: (id: string) => void; onLocate: () => void; onClose: () => void;
}) {
  const t = useTranslation();
  const [host] = useState(() => document.createElement('div'));
  const current = useRef<HTMLSpanElement>(null);
  const focusPath = useRef(false);
  const [childLimit, setChildLimit] = useState(12);
  // Parked workbench views detach layout effects; their dock must disappear with their canvas.
  useLayoutEffect(() => { dock.append(host); return () => host.remove(); }, [dock, host]);
  useLayoutEffect(() => {
    setChildLimit(12);
    if (focusPath.current) current.current?.focus({preventScroll: true});
    focusPath.current = false;
  }, [id]);
  const navigate = (target: string) => { focusPath.current = true; onSelect(target); };
  const title = (target: string) => getMessageCardContent(catalog.get(target)).trim() || target;
  const ancestors = [];
  for (let owner = tree.parent.get(id); owner !== undefined; owner = tree.parent.get(owner)) ancestors.push(owner);
  ancestors.reverse();
  const children = tree.children.get(id) ?? [];
  const parentLink = (target: string) => <Fragment key={target}>
    <button type="button" onClick={() => navigate(target)} title={title(target)}>{title(target)}</button>
    <span aria-hidden="true">›</span>
  </Fragment>;
  return createPortal(<section className="branch-reading-guide" aria-label={t('当前消息的阅读路径')} onDoubleClick={event => event.stopPropagation()}>
    <header><strong>{t('阅读路径')}</strong><span>{t('按本图已加载消息计算')}</span>
      <button type="button" className="branch-close" onClick={onClose} aria-label={t('收起阅读路径')}>{t('收起')}</button></header>
    <nav aria-label={t('上级分支')}>
      {ancestors.length > 4 ? <>{parentLink(ancestors[0])}<details><summary>{t('另 {0} 级', ancestors.length - 3)}</summary>
        {ancestors.slice(1, -2).map(parentLink)}</details>{ancestors.slice(-2).map(parentLink)}</> : ancestors.map(parentLink)}
      <span className="branch-current" aria-current="location" tabIndex={-1} ref={current} title={title(id)}>{title(id)}</span>
      <button type="button" onClick={onLocate}>{t('在图中定位')}</button>
    </nav>
    <div className="branch-children"><span>{t('下一层')}</span>
      {children.length ? children.slice(0, childLimit).map(child => {
        const value = measure(tree, child, partial)!;
        return <button type="button" key={child} onClick={() => navigate(child)} title={title(child)}>
          <span>{title(child)}</span><small>{t('{0} 条 · {1}', value.count, value.label)}</small>
        </button>;
      }) : <span>{t('当前图中未见后续分支')}</span>}
      {children.length > childLimit && <button type="button" onClick={() => setChildLimit(n => n + 12)}>{t('更多分支（余 {0}）', children.length - childLimit)}</button>}
    </div>
  </section>, host);
}
