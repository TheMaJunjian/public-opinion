import { relationDisplayName } from '../i18n/relations';
import { contextualLabel, translate, systemLabel } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
// CleanFilterPanel.tsx — 聚焦模式过滤器面板
// 提供可视化界面来添加/移除/查看过滤规则，以及匹配结果统计。

import { useState, useRef, useEffect, useId } from 'react';
import {dialogStyles} from './dialogStyles';
import { useToolbarPopover } from '../hooks/useToolbarPopover';
import type { CleanFilterRule } from '../types';
import { CLEAN_FILTER_LABELS, CLEAN_MESSAGE_TYPES, CLEAN_CONTENT_TYPES, defaultCleanRule } from '../types';

interface CleanFilterPanelProps {
  /** 是否激活聚焦模式 */
  active: boolean;
  /** 当前规则列表 */
  filters: CleanFilterRule[];
  /** 匹配的消息数 */
  matchCount: number;
  /** 总消息数 */
  totalCount: number;
  pending?: boolean;
  /** 添加规则 */
  onAdd: (rule: CleanFilterRule) => void;
  /** 移除规则 */
  onRemove: (ruleId: string) => void;
  /** 更新规则 */
  onUpdate: (ruleId: string, updater: (rule: CleanFilterRule) => CleanFilterRule) => void;
  /** 清空所有规则 */
  onClear: () => void;
}

const RULE_KINDS: CleanFilterRule['kind'][] = ['messageType', 'time', 'sender', 'stake', 'participants', 'rounds', 'tag'];

function messageTypeLabel(type: string) {
  const label = CLEAN_MESSAGE_TYPES.find(([value]) => value === type)?.[1];
  return label ? contextualLabel('relation', label) : type;
}

/** 单条规则的简要描述 */
function ruleSummary(rule: CleanFilterRule): string {
  switch (rule.kind) {
    case 'time':
      return translate('发送时间: {0} 至 {1}', rule.from.replace('T',' ')||translate('不限开始'), rule.to.replace('T',' ')||translate('不限结束'));
    case 'messageType':
      return translate('消息类型: {0}', rule.messageTypes.map(type => type === 'CONTENT' ? translate('内容型') : type === 'RELATION' ? translate('关系型') : messageTypeLabel(type)).join(translate('、')) || translate('(未选择)'));
    case 'sender':
      return rule.username ? translate('发送者: {0}', rule.username) : translate('发送者: (未设置)');
    case 'stake': {
      const side = rule.side ? ` (${rule.side === 'PRO' ? translate('赞同方') : translate('反对方')})` : '';
      return translate('押注 ≥ {0} 点{1}', rule.minAmount, side);
    }
    case 'participants':
      return translate('站队人数 ≥ {0}', rule.minCount);
    case 'rounds':
      return translate('结算轮次 ≥ {0}', rule.minRounds);
    case 'tag':
      return translate('{0} 标签 ≥ {1}', relationDisplayName(rule.tagType), rule.minCount);
    case 'relationType':
      return translate('关系类型: {0}', relationDisplayName(rule.relationType));
    default:
      return translate('未知规则');
  }
}

export default function CleanFilterPanel({
  active,
  filters,
  matchCount,
  totalCount,
  pending,
  onAdd,
  onRemove,
  onUpdate,
  onClear,
}: CleanFilterPanelProps) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const [addingKind, setAddingKind] = useState<CleanFilterRule['kind'] | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const popover = useToolbarPopover(open);
  const [tempRule, setTempRule] = useState<CleanFilterRule | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editorId = useId();

  // 点击外部关闭
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
        setAddingKind(null);
        setTempRule(null);
        setEditingId(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleToggle = () => {
    setOpen(value => !value);
  };

  const handleAddKind = (kind: CleanFilterRule['kind']) => {
    const rule = defaultCleanRule(kind);
    setAddingKind(kind);
    setEditingId(null);
    setTempRule(rule);
  };

  const confirmAdd = () => {
    if (tempRule) {
      if (tempRule.kind === 'messageType' && !tempRule.messageTypes.length) return;
      if (tempRule.kind === 'time' && (!tempRule.from&&!tempRule.to || tempRule.from&&tempRule.to&&Date.parse(tempRule.from)>Date.parse(tempRule.to))) return;
      if (editingId) onUpdate(editingId, () => tempRule);
      else onAdd(tempRule);
      setAddingKind(null);
      setTempRule(null);
      setEditingId(null);
    }
  };

  const cancelAdd = () => {
    setAddingKind(null);
    setTempRule(null);
    setEditingId(null);
  };

  return (
    <div ref={panelRef} data-clean-filter={active ? 'active' : 'inactive'} style={{ position: 'relative', flexShrink: 0 }}>
      {/* Toggle 按钮 */}
      <button
        className="workbench-toolbar-action" data-filter-active={active || undefined}
        onClick={handleToggle}
        title={t('打开或编辑过滤规则')}
        aria-expanded={open}
        style={{
          padding: '4px 10px',
          borderRadius: 4,
          border: active ? '1px solid var(--line-3b82f6)' : '1px solid var(--line-555)',
          background: active ? 'var(--surface-2563eb)' : 'var(--surface-333)',
          color: 'var(--ink-eee)',
          cursor: 'pointer',
          fontSize: 12,
          fontWeight: active ? 600 : 400,
        }}
      >
        {active ? t('🔍 过滤中 ({0})', filters.length) : t('过滤')}
      </button>

      {/* 下拉面板 */}
      {open && (
        <div
          ref={popover} role="dialog" aria-label={t('过滤器')}
          style={{
            position: 'absolute',
            top: '100%',
            right: 0,
            marginTop: 4,
            width: 320,
            maxWidth: 'calc(100vw - 24px)',
            maxHeight: 'min(600px, calc(100dvh - 130px))',
            overflowY: 'auto',
            ...dialogStyles.panel,
            padding: 12,
            zIndex: 100,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: 'var(--ink-e2e8f0)' }}>{t('🔍 过滤器')}</div>
          <div style={{display:'flex',gap:6,marginBottom:8}}>
            {(['CONTENT','RELATION'] as const).map(type => <button key={type} type="button" onClick={() => {
              const existing = filters.find(rule => rule.kind === 'messageType');
              const rule: CleanFilterRule = {...defaultCleanRule('messageType'),kind:'messageType',messageTypes:[type]};
              if (existing) onUpdate(existing.id, () => ({...rule,id:existing.id})); else onAdd(rule);
              cancelAdd();
            }}>{type === 'CONTENT' ? t('内容型') : t('关系型')}</button>)}
            {active && <button type="button" onClick={() => {onClear();cancelAdd();}}>{t('清空过滤')}</button>}
          </div>

          {/* 已有规则列表 */}
          {filters.length === 0 && !addingKind && (
            <div style={{ fontSize: 12, color: 'var(--ink-94a3b8)', marginBottom: 8 }}>{t('同一消息类型可多选（满足任一类型）；不同规则需同时满足。')}</div>
          )}
          {filters.map(rule => (
            <div
              key={rule.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '4px 8px',
                marginBottom: 4,
                borderRadius: 4,
                background: 'var(--surface-rgba-59-130-246-0-12)',
                border: '1px solid var(--line-rgba-59-130-246-0-25)',
                fontSize: 12,
                color: 'var(--ink-e2e8f0)',
              }}
            >
              <button type="button" title={t('展开或收起规则')} aria-expanded={editingId === rule.id} aria-controls={editingId === rule.id ? editorId : undefined}
                onClick={() => {if (editingId === rule.id) cancelAdd();else {setEditingId(rule.id);setAddingKind(rule.kind);setTempRule({...rule});}}}
                style={{border:0,background:'transparent',color:'inherit',textAlign:'left',cursor:'pointer',fontSize:'inherit'}}>{ruleSummary(rule)}</button>
              <button
                onClick={() => {onRemove(rule.id);if (editingId === rule.id) cancelAdd();}}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--ink-94a3b8)',
                  cursor: 'pointer',
                  fontSize: 14,
                  padding: '0 2px',
                  lineHeight: 1,
                }}
                title={t('移除此规则')}
              >
                ✕
              </button>
            </div>
          ))}

          {/* 正在添加的规则编辑区 */}
          {addingKind && tempRule && (
            <div id={editorId}><RuleEditor
              rule={tempRule}
              onChange={setTempRule}
              onConfirm={confirmAdd}
              onCancel={cancelAdd}
            /></div>
          )}

          {/* 添加规则按钮区 */}
          {!addingKind && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 11, color: 'var(--ink-64748b)', marginBottom: 4 }}>{t('添加规则：')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {RULE_KINDS.map(kind => (
                  <button
                    key={kind}
                    onClick={() => handleAddKind(kind)}
                    disabled={filters.some(f => f.kind === kind)}
                    style={{
                      padding: '2px 8px',
                      borderRadius: 4,
                      border: '1px solid var(--line-475569)',
                      background: filters.some(f => f.kind === kind) ? 'var(--surface-1e293b)' : 'var(--surface-0f172a)',
                      color: filters.some(f => f.kind === kind) ? 'var(--ink-475569)' : 'var(--ink-cbd5e1)',
                      cursor: filters.some(f => f.kind === kind) ? 'default' : 'pointer',
                      fontSize: 11,
                    }}
                  >
                    {systemLabel(CLEAN_FILTER_LABELS[kind])}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 匹配统计 */}
          {filters.length > 0 && (
            <div
              style={{
                marginTop: 8,
                padding: '4px 8px',
                borderRadius: 4,
                background: 'var(--surface-rgba-34-197-94-0-08)',
                fontSize: 11,
                color: 'var(--ink-86efac)',
              }}
            >
              {pending ? t('正在准备全局筛选结果…') : filters.some(rule => rule.kind === 'messageType'||rule.kind==='time')
                ? t('显示 {0} 条 / 共 {1} 条消息（含必要关联上下文）', matchCount, totalCount)
                : t('匹配 {0} 条 / 共 {1} 条内容消息', matchCount, totalCount)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── 规则编辑器 ──

interface RuleEditorProps {
  rule: CleanFilterRule;
  onChange: (rule: CleanFilterRule) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

function RuleEditor({ rule, onChange, onConfirm, onCancel }: RuleEditorProps) {
  const t = useTranslation();
  switch (rule.kind) {
    case 'time': {
      const invalid=!!rule.from&&!!rule.to&&Date.parse(rule.from)>Date.parse(rule.to);
      return <div style={{marginBottom:8,display:'grid',gap:6,fontSize:12}}>
        <label>{t('开始时间')}<input aria-label={t('开始时间')} type="datetime-local" value={rule.from} onChange={event=>onChange({...rule,from:event.target.value})} style={{display:'block',width:'100%',boxSizing:'border-box'}}/></label>
        <label>{t('结束时间')}<input aria-label={t('结束时间')} type="datetime-local" value={rule.to} onChange={event=>onChange({...rule,to:event.target.value})} style={{display:'block',width:'100%',boxSizing:'border-box'}}/></label>
        <div style={{fontSize:11,color:'var(--ink-94a3b8)'}}>{t('按本地时间筛选，可只填一端；结束时间包含所选整分钟。必要的关联消息会作为上下文保留。')}</div>
        {invalid&&<div role="alert" style={{color:'var(--ink-fca5a5)'}}>{t('结束时间不能早于开始时间')}</div>}
        <EditorButtons onConfirm={onConfirm} onCancel={onCancel}/>
      </div>;
    }
    case 'messageType': {
      const selected = CLEAN_MESSAGE_TYPES.map(([type]) => type).filter(type => rule.messageTypes.includes(type)
        || rule.messageTypes.includes('CONTENT') && CLEAN_CONTENT_TYPES.includes(type)
        || rule.messageTypes.includes('RELATION') && !CLEAN_CONTENT_TYPES.includes(type));
      return <div style={{marginBottom:8}}>
        <div style={{fontSize:11,color:'var(--ink-94a3b8)',marginBottom:4}}>{t('消息类型（可多选）：')}</div>
        <div style={{display:'grid',gap:8,maxHeight:260,overflowY:'auto'}}>
          {(['CONTENT','RELATION'] as const).map(group => <fieldset key={group} style={{border:'1px solid var(--line-475569)',borderRadius:4,padding:8,minWidth:0}}>
            <legend style={{fontSize:12,color:'var(--ink-93c5fd)'}}>{group === 'CONTENT' ? t('内容型') : t('关系型')}</legend>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:4}}>
          {CLEAN_MESSAGE_TYPES.filter(([value]) => CLEAN_CONTENT_TYPES.includes(value) === (group === 'CONTENT')).map(([value,label]) => <label key={value} style={{fontSize:12,color:'var(--ink-e2e8f0)'}}>
            <input type="checkbox" checked={selected.includes(value)} onChange={event => onChange({...rule,messageTypes:event.target.checked
              ? [...selected,value] : selected.filter(type => type !== value)})}/>{contextualLabel('relation', label)}
          </label>)}
            </div>
          </fieldset>)}
        </div>
        <EditorButtons onConfirm={onConfirm} onCancel={onCancel}/>
      </div>;
    }
    case 'sender':
      return (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-94a3b8)', marginBottom: 4 }}>{t('输入与会者名：')}</div>
          <input
            autoFocus
            value={(rule as { username: string }).username}
            onChange={e => onChange({ ...rule, username: e.target.value } as CleanFilterRule)}
            onKeyDown={e => { if (e.key === 'Enter') onConfirm(); if (e.key === 'Escape') onCancel(); }}
            placeholder={t('例如: 张三')}
            style={{
              width: '100%',
              padding: '4px 8px',
              borderRadius: 4,
              border: '1px solid var(--line-475569)',
              background: 'var(--surface-0f172a)',
              color: 'var(--ink-e2e8f0)',
              fontSize: 12,
              boxSizing: 'border-box',
            }}
          />
          <EditorButtons onConfirm={onConfirm} onCancel={onCancel} />
        </div>
      );

    case 'stake':
      return (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-94a3b8)', marginBottom: 4 }}>{t('最小押注额度（点）：')}</div>
          <input
            autoFocus
            type="number"
            min={1}
            value={(rule as { minAmount: number }).minAmount}
            onChange={e => onChange({ ...rule, minAmount: Math.max(1, Number(e.target.value) || 0) } as CleanFilterRule)}
            onKeyDown={e => { if (e.key === 'Enter') onConfirm(); if (e.key === 'Escape') onCancel(); }}
            style={{
              width: '100%',
              padding: '4px 8px',
              borderRadius: 4,
              border: '1px solid var(--line-475569)',
              background: 'var(--surface-0f172a)',
              color: 'var(--ink-e2e8f0)',
              fontSize: 12,
              boxSizing: 'border-box',
              marginBottom: 4,
            }}
          />
          <select
            value={(rule as { side?: string }).side ?? ''}
            onChange={e =>
              onChange({
                ...rule,
                side: e.target.value ? (e.target.value as 'PRO' | 'CON') : undefined,
              } as CleanFilterRule)
            }
            style={{
              width: '100%',
              padding: '4px 8px',
              borderRadius: 4,
              border: '1px solid var(--line-475569)',
              background: 'var(--surface-0f172a)',
              color: 'var(--ink-e2e8f0)',
              fontSize: 12,
              boxSizing: 'border-box',
            }}
          >
            <option value="">{t('不限方向')}</option>
            <option value="PRO">{t('仅赞同方 (PRO)')}</option>
            <option value="CON">{t('仅反对方 (CON)')}</option>
          </select>
          <EditorButtons onConfirm={onConfirm} onCancel={onCancel} />
        </div>
      );

    case 'participants':
      return (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-94a3b8)', marginBottom: 4 }}>{t('最小站队人数：')}</div>
          <input
            autoFocus
            type="number"
            min={1}
            value={(rule as { minCount: number }).minCount}
            onChange={e => onChange({ ...rule, minCount: Math.max(1, Number(e.target.value) || 0) } as CleanFilterRule)}
            onKeyDown={e => { if (e.key === 'Enter') onConfirm(); if (e.key === 'Escape') onCancel(); }}
            style={{
              width: '100%',
              padding: '4px 8px',
              borderRadius: 4,
              border: '1px solid var(--line-475569)',
              background: 'var(--surface-0f172a)',
              color: 'var(--ink-e2e8f0)',
              fontSize: 12,
              boxSizing: 'border-box',
            }}
          />
          <EditorButtons onConfirm={onConfirm} onCancel={onCancel} />
        </div>
      );

    case 'rounds':
      return (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-94a3b8)', marginBottom: 4 }}>{t('最小结算轮次：')}</div>
          <input
            autoFocus
            type="number"
            min={1}
            value={(rule as { minRounds: number }).minRounds}
            onChange={e => onChange({ ...rule, minRounds: Math.max(1, Number(e.target.value) || 0) } as CleanFilterRule)}
            onKeyDown={e => { if (e.key === 'Enter') onConfirm(); if (e.key === 'Escape') onCancel(); }}
            style={{
              width: '100%',
              padding: '4px 8px',
              borderRadius: 4,
              border: '1px solid var(--line-475569)',
              background: 'var(--surface-0f172a)',
              color: 'var(--ink-e2e8f0)',
              fontSize: 12,
              boxSizing: 'border-box',
            }}
          />
          <EditorButtons onConfirm={onConfirm} onCancel={onCancel} />
        </div>
      );

    case 'tag':
      return (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-94a3b8)', marginBottom: 4 }}>{t('标签类型 / 最小次数：')}</div>
          <div style={{ display: 'flex', gap: 4 }}>
            <select
              value={(rule as { tagType: string }).tagType}
              onChange={e => onChange({ ...rule, tagType: e.target.value } as CleanFilterRule)}
              style={{
                flex: 1,
                padding: '4px 8px',
                borderRadius: 4,
                border: '1px solid var(--line-475569)',
                background: 'var(--surface-0f172a)',
                color: 'var(--ink-e2e8f0)',
                fontSize: 12,
              }}
            >
              <option value="ARCHIVE">{t('冷藏 (ARCHIVE)')}</option>
              <option value="RECOMMEND">{t('推荐 (RECOMMEND)')}</option>
              <option value="TAG">{t('标注 (TAG)')}</option>
            </select>
            <input
              type="number"
              min={1}
              value={(rule as { minCount: number }).minCount}
              onChange={e => onChange({ ...rule, minCount: Math.max(1, Number(e.target.value) || 0) } as CleanFilterRule)}
              onKeyDown={e => { if (e.key === 'Enter') onConfirm(); if (e.key === 'Escape') onCancel(); }}
              style={{
                width: 60,
                padding: '4px 8px',
                borderRadius: 4,
                border: '1px solid var(--line-475569)',
                background: 'var(--surface-0f172a)',
                color: 'var(--ink-e2e8f0)',
                fontSize: 12,
                boxSizing: 'border-box',
              }}
            />
          </div>
          <EditorButtons onConfirm={onConfirm} onCancel={onCancel} />
        </div>
      );

    case 'relationType':
      return (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: 'var(--ink-94a3b8)', marginBottom: 4 }}>{t('选择关系类型：')}</div>
          <select
            autoFocus
            value={(rule as { relationType: string }).relationType}
            onChange={e => onChange({ ...rule, relationType: e.target.value } as CleanFilterRule)}
            onKeyDown={e => { if (e.key === 'Escape') onCancel(); }}
            style={{
              width: '100%',
              padding: '4px 8px',
              borderRadius: 4,
              border: '1px solid var(--line-475569)',
              background: 'var(--surface-0f172a)',
              color: 'var(--ink-e2e8f0)',
              fontSize: 12,
              boxSizing: 'border-box',
            }}
          >
            <option value="OPERATIONS">{t('📊 运营 (OPERATIONS)')}</option>
            <option value="PROPOSAL">{t('🏛️ 提案 (PROPOSAL)')}</option>
            <option value="CODE_CHANGE">{t('💻 代码 (CODE_CHANGE)')}</option>
            <option value="ANNOTATION">{t('注释 (ANNOTATION)')}</option>
            <option value="REFERENCE">{t('引用 (REFERENCE)')}</option>
            <option value="REPLY">{t('回复 (REPLY)')}</option>
            <option value="AGREE">{t('赞同 (AGREE)')}</option>
            <option value="DISAGREE">{t('反对 (DISAGREE)')}</option>
            <option value="CORRECT">{t('更正 (CORRECT)')}</option>
            <option value="CLASSIFY">{t('分类 (CLASSIFY)')}</option>
            <option value="MERGE">{t('归并 (MERGE)')}</option>
            <option value="SUMMARY">{t('总结 (SUMMARY)')}</option>
            <option value="ARCHIVE">{t('冷藏 (ARCHIVE)')}</option>
            <option value="RECOMMEND">{t('推荐 (RECOMMEND)')}</option>
            <option value="TAG">{t('标注 (TAG)')}</option>
            <option value="ARRANGE">{t('排列 (ARRANGE)')}</option>
          </select>
          <EditorButtons onConfirm={onConfirm} onCancel={onCancel} />
        </div>
      );

    default:
      return null;
  }
}

function EditorButtons({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const t = useTranslation();
  return (
    <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
      <button
        className="clean-filter-confirm"
        onClick={onConfirm}
        style={{
          padding: '2px 12px',
          borderRadius: 4,
          border: 'none',
          background: 'var(--surface-2563eb)',
          color: 'var(--ink-fff)',
          cursor: 'pointer',
          fontSize: 11,
        }}
      >{t('确认')}</button>
      <button
        onClick={onCancel}
        style={{
          padding: '2px 12px',
          borderRadius: 4,
          border: '1px solid var(--line-475569)',
          background: 'transparent',
          color: 'var(--ink-94a3b8)',
          cursor: 'pointer',
          fontSize: 11,
        }}
      >{t('取消')}</button>
    </div>
  );
}
