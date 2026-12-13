import { useEffect, useRef, useState } from 'react';

/** The authentication route gets a fresh document position. Bring the initial
 * pending action back into view once, without focusing the mobile keyboard.
 * Later price refreshes and browser Back keep the reader's own scroll. */
export function useResumePanel(resume: boolean) {
  const [onEntry] = useState(resume);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!onEntry) return;
    const frame = requestAnimationFrame(() => {
      const element = panel.current;
      if (!element?.isConnected) return;
      const { top } = element.getBoundingClientRect();
      if (top > window.innerHeight / 3) element.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [onEntry]);
  return panel;
}
