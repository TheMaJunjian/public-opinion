import { systemLabel } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { isSpeakerTitle } from '@gonglun/core';
import { SpeakerSignatureMode } from '../hooks/useSpeakerTitle';
import { speakerSignatureOf } from '../utils/meetingNotice';
import type { DemoMessage } from '../utils/modelBridge';
import PromptModal from './PromptModal';
import './speakerTitle.css';

const honors = [
  { name: '男爵', emblem: '青竹', color: 'var(--speaker-crest-bamboo)',
    motif: <path d="M10 23 15 7M11 18l3 1m-2-6 3 1M12 17Q6 16 6 11q5 1 6 6Zm2-5q2-6 7-5-1 4-7 5Zm-1 6q4-6 9-3-3 4-9 3Z" /> },
  { name: '子爵', emblem: '流云', color: 'var(--speaker-crest-cloud)',
    motif: <path d="M5 14h10a2.5 2.5 0 1 0-2.5-2.5M8 11q0-4 5.5-4 4.5 0 5.5 4a3.1 3.1 0 1 1 .5 6H7m4 3h6" /> },
  { name: '伯爵', emblem: '金桂', color: 'var(--speaker-crest-osmanthus)',
    motif: <><path d="M14 22Q5 19 6 10m8 12q9-3 8-12M9 18l-1-5m11 5 1-5" />
      <path fill="currentColor" d="m14 6 1.3 3.1 3.4.4-2.5 2.3.6 3.3-2.8-1.7-2.8 1.7.6-3.3-2.5-2.3 3.4-.4Z" /></> },
  { name: '侯爵', emblem: '星图', color: 'var(--speaker-crest-stars)',
    motif: <><path d="m6 13 6-5 9 6-6 6-9-7m6-5 3 12M20 6v4m-2-2h4" />
      {[[6,13],[12,8],[21,14],[15,20]].map(([x,y]) => <circle key={x} cx={x} cy={y} r="1.3" fill="currentColor"/>)}</> },
  { name: '公爵', emblem: '日冕', color: 'var(--speaker-crest-corona)',
    motif: <><circle cx="14" cy="14" r="4.3" fill="currentColor" />
      <path d="M14 5v2.5m0 13V23M5 14h2.5m13 0H23M7.7 7.7l1.7 1.7m9.2 9.2 1.7 1.7M7.7 20.3l1.7-1.7m9.2-9.2 1.7-1.7" strokeWidth="1.8"/></> },
];
const custom = { emblem: '自定义', color: 'var(--speaker-crest-quill)',
  motif: <path d="m6 21 12-12M10 17q-1-9 11-11-1 12-11 11Zm4-4h4M7 22h11" /> };

function Crest({ title, size }: { title: string; size: number }) {
  const item = honors.find(h => h.name === title) ?? custom;
  return <svg aria-hidden="true" viewBox="0 0 28 30" width={size} height={size * 30 / 28}
    fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path fill={item.color} d="M14 1Q21 4 27 4v9q0 10-13 16Q1 23 1 13V4q6 0 13-3Z" />
    <path stroke="var(--speaker-crest-ink)" opacity=".6" strokeWidth=".8" d="M14 3Q20 5.5 25 5.7V13q0 9-11 14Q3 22 3 13V5.7Q8 5.5 14 3Z"/>
    <g stroke="currentColor" color="var(--speaker-crest-ink)" strokeWidth="1.4">{item.motif}</g>
  </svg>;
}

// Only the settings UI localizes preset names. A byline belongs to its published post.
function Badge({ title, localizePreset = false }: { title: string; localizePreset?: boolean }) {
  const t = useTranslation();
  const preset = honors.find(item => item.name === title);
  return <span className="speaker-title-badge" data-speaker-title={title}
    title={preset ? t('自选爵位 · ') + systemLabel(preset.emblem) : t('自定义称号')}>
    <Crest title={title} size={16} /><bdi>{localizePreset && preset ? systemLabel(preset.name) : title}</bdi>
  </span>;
}

export function SpeakerTitle({ message, withName = false }: { message: DemoMessage; withName?: boolean }) {
  const mode = useContext(SpeakerSignatureMode);
  if (mode === 'off' || message.restricted || message.readerPreview) return null;
  const signature = speakerSignatureOf(message);
  if (!signature) return null;
  const title = mode === 'full' ? signature.title : undefined;
  if (!withName && !title) return null;
  return <span className="speaker-title-signature">
    {withName && <bdi title={message.author}>{message.author}</bdi>}
    {title && <Badge title={title} />}
  </span>;
}

interface PickerProps {
  speaker?: string;
  title: string;
  hidden: boolean;
  apply(title: string, hidden: boolean): void;
}

export function SpeakerTitlePicker(props: PickerProps) {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  return <>
    <button type="button" ref={trigger} className="speaker-title-trigger" aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}>
      <span>{t('发言爵位')}</span>
      {props.title ? <Badge title={props.title} localizePreset/> : <span>{t('不佩戴')}</span>}
      <span className="speaker-title-edit">{props.hidden ? t('已隐藏 · 设置') : t('设置')} ›</span>
    </button>
    {open && <TitleDialog {...props} close={close}/>}
  </>;
}

function TitleDialog({ speaker, title, hidden, apply, close }: PickerProps & { close(): void }) {
  const t = useTranslation();
  const customTitle = title && !honors.some(item => item.name === title) ? title : '';
  const [choice, setChoice] = useState(customTitle ? 'custom' : title);
  const [text, setText] = useState(customTitle);
  const [hide, setHide] = useState(hidden);
  const next = choice === 'custom' ? text.trim() : choice;
  const valid = !choice || isSpeakerTitle(next);
  const help = useId();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLElement>('button[aria-pressed="true"]:enabled, input:enabled')?.focus({ preventScroll: true });
  }, []);
  return <PromptModal open title={t('发言爵位')} confirmText={t('保存设置')} confirmDisabled={!valid}
    onConfirm={() => { if (valid) { apply(next, hide); close(); } }} onCancel={close} onClose={close}
    dialogProps={{ onKeyDown: event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key === 'Tab') {
        const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled');
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && event.target === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && event.target === last) { event.preventDefault(); first?.focus(); }
      }
    } }}
    message={<div className="speaker-title-picker" ref={panel}>
      {speaker ? <>
        <div className="speaker-title-preview" aria-live="polite">
          <bdi>{speaker}</bdi>{valid && next && <Badge title={next} localizePreset={choice !== 'custom'}/>}
        </div>
        <p>{t('爵位仅作装饰，随本场讨论的新发言展示。已发消息保留原署名。')}</p>
        <div role="group" aria-label={t('选择爵位')} className="speaker-title-grid">
          {honors.map(item => <button type="button" key={item.name} aria-pressed={choice === item.name}
            onClick={() => setChoice(item.name)}>
            <Crest title={item.name} size={31}/>
            <strong>{systemLabel(item.name)}</strong><small>{systemLabel(item.emblem)}</small>
          </button>)}
          <button type="button" aria-pressed={!choice} onClick={() => setChoice('')}>
            <svg aria-hidden="true" viewBox="0 0 28 30" width="31" height="33" fill="none" stroke="currentColor">
              <path d="M14 2Q21 5 26 5v8q0 10-12 15Q2 23 2 13V5q5 0 12-3Z" strokeDasharray="3 2"/><path d="M8 14h12"/>
            </svg>
            <strong>{t('不佩戴')}</strong><small>{t('仅署名')}</small>
          </button>
        </div>
        <label className="speaker-title-custom" data-active={choice === 'custom'}>{t('自定义称号')}<input value={text} placeholder={t('例如 松风居士')} aria-describedby={help}
            aria-invalid={!valid} onClick={() => setChoice('custom')}
            onChange={event => { setChoice('custom'); setText(event.target.value); }} />
        </label>
        <p id={help} className={!valid ? 'speaker-title-error' : undefined}>
          {valid ? t('可填 1 至 8 个字，支持汉字、字母、数字和间隔号。') : t('请填 1 至 8 个字，以汉字、字母或数字开头，可含「·」。')}
        </p>
      </> : <p>{t('设置发言人后即可选择爵位或自定义称号。')}</p>}
      <label className="speaker-title-hide"><input type="checkbox" checked={hide}
        onChange={event => setHide(event.target.checked)}/>{t(' 在本机隐藏所有发言爵位')}</label>
    </div>} />;
}
