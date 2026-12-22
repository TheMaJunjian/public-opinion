import { useTranslation } from '../i18n/useTranslation';
import { useState } from 'react';
import type { ClassificationPathEntry } from '@gonglun/core';
import { dialogStyles } from './dialogStyles';
import './DiscussionNavigation.css';

export default function DiscussionNavigation({ recommended, personal, perspective, onCategory, onRelated }: {
  recommended: ClassificationPathEntry[]; personal: ClassificationPathEntry[];
  perspective?: string;
  onCategory(id: string): void; onRelated(): void;
}) {
  const t = useTranslation();
  const [openChoice, setOpenChoice] = useState<boolean | null>(null);
  const expanded = openChoice ?? (recommended.length <= 3 && personal.length <= 3);
  const differs = recommended.length !== personal.length || recommended.some((part, i) => part.id !== personal[i].id);
  const linkedIds = new Set<string>();
  const path = (parts: ClassificationPathEntry[]) => <>
    <span>{t('根目录')}</span>{parts.map((part, index) => {
      const link = part.id && !linkedIds.has(part.id);
      linkedIds.add(part.id);
      return <span key={`${part.id}:${index}`}> / {link
        ? <button type="button" onClick={() => onCategory(part.id)} title={part.title}>{part.title}</button> : part.title}</span>;
    })}
  </>;
  const parent = personal.at(-1), recommendedParent = recommended.at(-1);
  return <section aria-label={t('讨论分类路径')} className="discussion-navigation">
    <details open={expanded} onToggle={event => {
      if (event.currentTarget.open !== expanded) setOpenChoice(event.currentTarget.open);
    }}>
      <summary>{t('分类路径')}{!expanded && ` · ${parent?.title ?? t('根目录')}`}
      </summary>
      {expanded && <>
        <nav aria-label={t('统计推荐分类')}>{t('推荐分类：')}{path(recommended)}</nav>
        {differs && <nav aria-label={t('个人显示分类')}>{perspective ? <><bdi>{perspective}</bdi>{t(' 的视角 · ')}</> : t('你的显示：')}{path(personal)}<small>{t('个人选择与推荐分类不同，关注范围按推荐分类计算。')}</small></nav>}
      </>}
    </details>
    <div className="discussion-navigation-actions">
      {!expanded && parent?.id && <button type="button" style={dialogStyles.button} title={parent.title} onClick={() => onCategory(parent.id)}>{t('查看所属分类')}</button>}
      {!expanded && recommendedParent?.id && recommendedParent.id !== parent?.id &&
        <button type="button" style={dialogStyles.button} title={recommendedParent.title} onClick={() => onCategory(recommendedParent.id)}>{t('查看推荐分类')}</button>}
      <button type="button" style={dialogStyles.button} onClick={onRelated}>{t('展开相关内容')}</button>
    </div>
  </section>;
}
