import { useTranslation } from '../i18n/useTranslation';
import type { SyntheticEvent } from 'react';
import { gitCommentOrigin } from '../utils/meetingNotice';
import type { DemoMessage } from '../utils/modelBridge';

const stopCardGesture = (event: SyntheticEvent) => event.stopPropagation();

export default function GitCommentHistory({ message }: { message?: Pick<DemoMessage, 'parts' | 'restricted'> }) {
  const t = useTranslation();
  const origin = message && !message.restricted && gitCommentOrigin(message);
  if (!origin || (!origin.edited && !origin.localProof)) return null;
  return <small data-gesture-disabled="true" style={{ whiteSpace: 'normal' }}
    onPointerDown={stopCardGesture} onMouseDown={stopCardGesture} onMouseUp={stopCardGesture}
    onDoubleClick={stopCardGesture} onClick={stopCardGesture} onKeyDown={stopCardGesture}>
    {origin.localProof && t('原发言已从本机凭据恢复')}
    {origin.edited && <>{origin.localProof && ' · '}{t('评论已修改 · ')}<a href={origin.url} target="_blank" rel="noreferrer"
      title={t('打开 GitHub 原评论，在 edited 菜单中查看修改人、时间和改动')}>{t('查看修改历史')}</a></>}
    {origin.redacted && t(' · 部分旧版不可用')}
  </small>;
}
