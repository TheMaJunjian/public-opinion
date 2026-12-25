import { useTranslation } from '../i18n/useTranslation';
import { useContext, type SyntheticEvent } from 'react';
import { LocalDocumentHostContext } from '../context/LocalDocumentHost';
import { publicPostSource, sourceMessageLabel } from '../utils/publicPostSource';
import { gitCommentOrigin } from '../utils/meetingNotice';
import type { DemoMessage } from '../utils/modelBridge';

const stopCardGesture = (event: SyntheticEvent) => event.stopPropagation();

export default function GitCommentHistory({ message }: { message?: Pick<DemoMessage, 'parts' | 'restricted'> & { id?: string } }) {
  const t = useTranslation();
  const host = useContext(LocalDocumentHostContext);
  const source = publicPostSource(message);
  if (source) {
    const { anchor, author, position } = source;
    const name = String(position).padStart(2, '0') + ' ' + (author ? '@' + author : t('原帖'));
    const tag = source.mediaOnly ? t('媒体原帖') : source.viaList ? t('公开列表补读') : source.contextOnly ? t('首帖上下文')
      : source.outsideParent ? t('回复串在本段外') : t('原帖');
    const excerpt = host?.excerpt?.(anchor);
    const title = name + ' · ' + tag + (excerpt ? ' · ' + t('回到原站核对这句') + '\n' + excerpt : ' · ' + t('回到原站'));
    return <span data-gesture-disabled="true" onPointerDown={stopCardGesture} onMouseDown={stopCardGesture}
      onMouseUp={stopCardGesture} onDoubleClick={stopCardGesture} onClick={stopCardGesture} onKeyDown={stopCardGesture}>
      <button type="button" className="workbench-jump-button" data-github-source={anchor} aria-label={t('原帖 {0}', name)}
        style={{ display:'inline-flex', gap:3, alignItems:'center', maxWidth:170, verticalAlign:'middle', font:'500 12px/1.35 system-ui,sans-serif' }}
        title={title} onClick={() => {
          if (host?.locatePost) host.locatePost(anchor);
          else window.open(source.url, '_blank', 'noopener,noreferrer');
        }}><bdi style={{ whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', unicodeBidi:'isolate' }}>{name}</bdi> ↗</button>
    </span>;
  }
  const label = sourceMessageLabel(message);
  if (label) return <bdi title={label.source + ' · ' + label.anchor}
    style={{ display:'inline-block', maxWidth:170, verticalAlign:'middle', fontSize:12, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>
    {label.author ? '@' + label.author : label.source}
  </bdi>;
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
