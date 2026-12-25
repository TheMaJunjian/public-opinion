import { useErrorNotice } from '../../i18n/useTranslation';
import { LocalDocumentHostContext } from '../../context/LocalDocumentHost';
import { useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { ExportData } from '../../api/client';
import { copyDiscussionView, type DiscussionView } from '../../utils/discussionView';
import { loadExportDiscussionView, saveExportDiscussionView } from '../../utils/exportViewerCache';

export function useDiscussionView(data: ExportData | null | undefined, documentKey: ExportData | string | null | undefined = data) {
  const hostedId = useContext(LocalDocumentHostContext)?.discussionLayoutId;
  const [value, setValue] = useState<DiscussionView>({ mode: 'discussion', collapsed: [] });
  const [error, setError] = useErrorNotice();
  const generation = useRef(0);
  const latest = useRef(value);
  latest.current = value;
  const source = useRef(data);
  source.current = data;

  useLayoutEffect(() => {
    const request = ++generation.current;
    const opened = source.current;
    const initial = opened?.view?.discussion ?? { mode: 'discussion', collapsed: [] };
    setValue(copyDiscussionView(initial));
    setError('');
    if (opened) void (hostedId ? loadExportDiscussionView(opened, hostedId) : loadExportDiscussionView(opened)).then(saved => {
      if (request === generation.current && saved) setValue(saved);
    }).catch(cause => {
      if (request === generation.current) setError(cause instanceof Error ? cause : '讨论布局恢复失败，已使用文件中的设置。');
    });
    return () => { generation.current += 1; };
  }, [documentKey, hostedId]);

  const onChange = useCallback((next: DiscussionView) => {
    const saved = copyDiscussionView(next);
    const request = ++generation.current;
    latest.current = saved;
    setValue(saved);
    setError('');
    if (data) void (hostedId ? saveExportDiscussionView(data, saved, hostedId) : saveExportDiscussionView(data, saved)).catch(cause => {
      if (request === generation.current) setError(cause instanceof Error ? cause : '讨论布局未保存，请重试。');
    });
  }, [data, hostedId]);
  const retry = useCallback(() => onChange(latest.current), [onChange]);
  return { value, onChange, error: error || null, retry };
}
