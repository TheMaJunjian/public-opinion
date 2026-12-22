import { useTranslation } from '../../i18n/useTranslation';
import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { waitText } from './participation';

const firstRound = { waitSeconds: 1, remainingMs: 1000, refreshInMs: 86400000 };

export default function GuestEntry({ total, initialGrant, preview, returnTo, remember }: {
  total: number; initialGrant?: number; preview: boolean; returnTo: string; remember: () => boolean;
}) {
  const t = useTranslation();
  const eta = initialGrant == null ? '' : waitText(total - initialGrant, firstRound);
  function save(event: MouseEvent<HTMLAnchorElement>) {
    if (!remember()) event.preventDefault();
  }
  return <div className="reader-guest-entry reader-note">
    {eta && <p>{t('从当天首轮起算，新账号攒到 {0} 点{1}。', total, eta)}</p>}
    <div>
      <span>{preview ? t('注册后可回来核对草稿。') : t('登录后可边写边积点。')}</span>
      {!preview && <Link to="/login" state={{ returnTo }} onClick={save}>{t('先登录')}</Link>}
      <Link to="/register" state={{ returnTo }} onClick={save}>{t('直接注册')}</Link>
    </div>
  </div>;
}
