import type { CSSProperties } from 'react';
import type { Reference } from '@gonglun/core';
import { CardTypeInscription, ThemeLabel } from '../theme/ThemeIcon';
import { useThemeSettings } from '../theme/theme';
import MessageElement from './MessageElement';

/** Arena types are printed on the carrier. Events bubble to its existing selection/navigation. */
export default function MessageTypeLabel({ label, messageType, reference, selected, style }: {
  label: string;
  messageType: string;
  reference?: Reference;
  selected?: boolean;
  style?: CSSProperties;
}) {
  const settings = useThemeSettings();
  if (settings.messageTypeLabel === 'static') return <CardTypeInscription text={label} messageType={messageType} />;
  return <MessageElement className="message-type-badge" reference={reference} selected={selected} label={label} style={style}>
    <ThemeLabel text={label} messageType={messageType} />
  </MessageElement>;
}
