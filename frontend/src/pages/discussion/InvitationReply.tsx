import { useTranslation } from '../../i18n/useTranslation';
import type { DiscussionParent } from '@gonglun/core';
import { Link } from 'react-router-dom';
import { invitationPath } from '../../utils/discussionRoutes';

export default function InvitationReply({ invitation }: { invitation: NonNullable<DiscussionParent['invitation']> }) {
  const t = useTranslation();
  return <Link className="reader-invited-answer" to={invitationPath(invitation.id)} title={t('查看邀答约定和履约记录')}>
    {invitation.action === 'supplement' ? t('受邀补答') : t('受邀回应')}
  </Link>;
}
