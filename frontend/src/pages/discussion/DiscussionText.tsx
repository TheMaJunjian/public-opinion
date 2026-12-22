import { systemLabel, translate } from '../../i18n/messages';
import { discussionParts, type DiscussionMatch } from '@gonglun/core';
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';

export function discussionText(raw: string, author: string, kind: string) {
  const { title, body } = discussionParts(raw, kind);
  return { title: title ?? translate('{0} 的{1}', author, systemLabel(kind)), body, hasTitle: title !== undefined };
}

/** Use actual wrapping, paragraph spacing and font size, also after rotation. */
export function useReadingLength(body?: string) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const element = paragraph.current;
    if (!element) { setLong(false); return; }
    const measure = () => setLong(element.offsetHeight > window.innerHeight * .75);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [body]);
  return { paragraph, long };
}

export function jumpTo(element: HTMLElement | null) {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: 'start' });
}

export function MatchedText({ text, match }: { text: string; match?: DiscussionMatch }) {
  if (!match || !Number.isInteger(match.start) || !Number.isInteger(match.end)
    || match.start < 0 || match.start >= match.end || match.end > text.length) return text;
  return <>{text.slice(0, match.start)}<mark className="reader-match" tabIndex={-1}>
    {text.slice(match.start, match.end)}
  </mark>{text.slice(match.end)}</>;
}

export default function DiscussionText({ title, body, paragraph, children, match }: ReturnType<typeof discussionText> & {
  paragraph: Ref<HTMLParagraphElement>; children?: ReactNode; match?: DiscussionMatch;
}) {
  return <>
    <h1><MatchedText text={title} match={match?.field === 'title' ? match : undefined} /></h1>
    {children}
    {body && <p className="discussion-body" ref={paragraph}>
      <MatchedText text={body} match={match?.field === 'body' ? match : undefined} />
    </p>}
  </>;
}
