import { discussionParts } from '@gonglun/core';
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';

export function discussionText(raw: string, author: string, kind: string) {
  const { title, body } = discussionParts(raw, kind);
  return { title: title ?? `${author} 的${kind}`, body, hasTitle: title !== undefined };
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

export default function DiscussionText({ title, body, paragraph, children }: ReturnType<typeof discussionText> & {
  paragraph: Ref<HTMLParagraphElement>; children?: ReactNode;
}) {
  return <>
    <h1>{title}</h1>
    {children}
    {body && <p className="discussion-body" ref={paragraph}>{body}</p>}
  </>;
}
