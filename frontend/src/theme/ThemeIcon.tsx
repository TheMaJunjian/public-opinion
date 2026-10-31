import type { ReactNode } from 'react';

const shapes = {
  text: <><path d="M5 3h10l4 4v14H5V3Zm10 0v5h4M8 12h8m-8 4h6" /></>,
  classify: <><path d="M3 7V4h6l3 3h9v14H3V7Z" /><path d="M7 11h3v3H7zm7 0h3m-3 3h3M7 17h10" /></>,
  summary: <><path d="M5 3h14v18H5V3ZM8 7h8m-8 4h8m-8 4h5M2 7v14" /></>,
  merge: <><path d="m3 4 6 6m12-6-6 6M9 7v3H6m9-3v3h3M12 10v7m-4-4 4 4 4-4M4 21h16" /></>,
  arrange: <><path d="M8 5h13M8 12h13M8 19h13M3 3v4m-1 0h2M2 10h2l-2 4h2M2 17h2v4H2m0-2h2" /></>,
  join: <><path d="M14 3h7v18h-7M3 12h13m-5-5 5 5-5 5" /></>,
  relation: <><path d="m10 14 4-4m-6 6-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 8a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2" transform="translate(2 -2) scale(.9)" /></>,
  correct: <><path d="m14 4 6 6M3 21l5-1L21 7l-6-6L2 14l1 7ZM3 21l5-1-6-6M12 21h9" /></>,
  annotation: <><path d="M4 3h16v15H9l-5 4V3Zm4 5h8m-8 4h5" /></>,
  reply: <path d="m9 4-7 7 7 7v-5h5c4 0 6 2 8 6-1-8-4-10-8-10H9V4Z" />,
  notify: <><path d="m3 10 18-7v18L3 14v-4Zm5 6 2 5H6l-2-6M17 5v14" /></>,
  tag: <><path d="M3 3h9l9 9-9 9-9-9V3Z" /><circle cx="8" cy="8" r="1.5" /></>,
  agree: <path d="m4 12 5 5L21 5" />,
  disagree: <path d="m5 5 14 14M5 19 19 5" />,
  truth: <><path d="M12 3v17M6 21h12M4 7h16M6 7l-3 7h6L6 7Zm12 0-3 7h6l-3-7Z" /><path d="M3 14c0 3 6 3 6 0m6 0c0 3 6 3 6 0" /></>,
  value: <><path d="m7 4-5 7 10 11 10-11-5-7H7Zm-5 7h20M7 4l5 18 5-18" /></>,
  proposal: <><path d="m3 8 9-5 9 5H3Zm2 3v7m5-7v7m4-7v7m5-7v7M3 21h18" /></>,
  delegation: <><path d="m2 8 4-3 5 2 3-2 8 5-4 9-4 2-7-5-5-8Z" /><path d="m11 7-3 5 2 2 4-4 5 4m-5 3 3 2" /></>,
  code: <path d="m7 6-5 6 5 6m10-12 5 6-5 6M14 3l-4 18" />,
  operations: <path d="M3 3v18h18M7 16v-5m5 5V6m5 10V9" />,
  message: <path d="M21 4H3v13h5v4l5-4h8V4Z" />,
  points: <><circle cx="12" cy="12" r="9" /><path d="m12 7 5 5-5 5-5-5 5-5Z" /></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" /></>,
  loss: <path d="m3 5 6 6 4-4 8 11m-6 0h6v-6" />,
  gain: <path d="m3 19 6-6 4 4 8-11m-6 0h6v6" />,
  clean: <><path d="m14 3 7 7M16 5l-5 5m-5 0 8 8-5 3-6-6 3-5Zm0 0 4-1 5 5-1 4M6 16l4-4" /></>,
  pin: <path d="m9 3 12 12-3 1-4-2-5 5-4-4 5-5-2-4 1-3ZM5 19l-3 3" />,
} satisfies Record<string, ReactNode>;

/** CSS swaps only the paint; labels, handlers and the other appearances stay intact. */
export default function ThemeIcon({ name, fallback, beforeLabel = false }: { name: keyof typeof shapes; fallback: ReactNode; beforeLabel?: boolean }) {
  return <><span className="theme-icon-legacy">{fallback}</span><svg className={`theme-icon-arena${beforeLabel ? ' theme-icon-before-label' : ''}`} aria-hidden="true" focusable="false"
    width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{shapes[name]}</svg></>;
}

const prefixes = [['🏛️', 'proposal'], ['🤝', 'delegation'], ['💻', 'code'], ['📊', 'operations'], ['⚖️', 'truth'], ['💎', 'value']] as const;
const labelIcons: Partial<Record<string, keyof typeof shapes>> = {
  '提案': 'proposal', '治理提案': 'proposal', '委托': 'delegation', '创建委托': 'delegation', '完成委托': 'delegation',
  '代码': 'code', '运营': 'operations', '真假仲裁': 'truth', '真假仲裁结算': 'truth', '价值仲裁': 'value', '价值仲裁结算': 'value',
};

// Use the message's semantic type even when its visible label is a custom operation.
const messageTypeIcons: Partial<Record<string, keyof typeof shapes>> = {
  normal: 'text', classify: 'classify', summary: 'summary', merge: 'merge', arrange: 'arrange',
  governance: 'proposal', proposal: 'proposal', delegation: 'delegation', code: 'code', code_change: 'code', operations: 'operations',
  join: 'join', relation: 'relation', reference: 'relation', annotation: 'annotation', reply: 'reply', notify: 'notify',
  correct: 'correct', tag: 'tag', recommend: 'tag', archive: 'tag', attention: 'notify', block: 'disagree',
  agree: 'agree', disagree: 'disagree',
};

/** For application-owned labels only; message content is rendered verbatim elsewhere. */
export function ThemeLabel({ text, messageType }: { text: string; messageType?: string }) {
  const prefix = prefixes.find(([symbol]) => text.startsWith(symbol));
  const icon = (messageType && messageTypeIcons[messageType]) || prefix?.[1] || labelIcons[text];
  return icon ? <><ThemeIcon name={icon} fallback={prefix?.[0] ?? null} beforeLabel={!prefix} />{prefix ? text.slice(prefix[0].length) : text}</> : <>{text}</>;
}

const councilGlyphs: Partial<Record<keyof typeof shapes, ReactNode>> = {
  text: <><path d="M8 10h8l-1 4H9l-1-4Zm4 4v5m-4 0h8M9 7h3V4h4" /><circle cx="17" cy="4" r="1" /></>,
  classify: <><path d="M9 5h6v6H9V5ZM3 10h5v6H3v-6Zm13 0h5v6h-5v-6ZM2 19h20M6 16v3m6-8v8m6-3v3" /></>,
  summary: <><path d="M4 5v4c0 3 8 3 8 7M20 5v4c0 3-8 3-8 7M12 4v12m-4-3 4 4 4-4M7 21h10" /></>,
};

/** Small, non-interactive heraldry: no separate selectable type control. */
export function CardTypeInscription({ text, messageType }: { text: string; messageType: string }) {
  const prefix = prefixes.find(([symbol]) => text.startsWith(symbol));
  const icon = messageTypeIcons[messageType] || prefix?.[1] || labelIcons[text] || 'message';
  const shield = icon === 'proposal' || icon === 'delegation';
  return <span className="arena-type-inscription" data-card-type={messageType}>
    <svg className="arena-type-crest" aria-hidden="true" focusable="false" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
      <path className="arena-crest-rim" d={shield ? 'M16 2L29 7V17Q28 25 16 30Q4 25 3 17V7Z' : icon === 'classify' ? 'M8 3H24L29 8V24L24 29H8L3 24V8Z' : 'M16 2A14 14 0 1 1 16 30A14 14 0 1 1 16 2Z'} />
      <g transform="translate(6 6) scale(.8333)">{councilGlyphs[icon] || shapes[icon]}</g>
    </svg>
    <span>{prefix ? text.slice(prefix[0].length).trim() : text}</span>
  </span>;
}
