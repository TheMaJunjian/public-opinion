import type { DiscussionParent } from '@gonglun/core';
import { Link } from 'react-router-dom';
import { invitationPath } from '../../utils/discussionRoutes';

export default function InvitationReply({ invitation }: { invitation: NonNullable<DiscussionParent['invitation']> }) {
  return <Link className="reader-invited-answer" to={invitationPath(invitation.id)} title="查看邀答约定和履约记录">
    {invitation.action === 'supplement' ? '受邀补答' : '受邀回应'}
  </Link>;
}
