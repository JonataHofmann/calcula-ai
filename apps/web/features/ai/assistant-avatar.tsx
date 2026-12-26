'use client';

import { Avatar } from 'pinecone-avatars';
import { cn } from '@finance/ui';
import { useAppSelector } from '../../hooks/use-store';
import { selectAvatar, type AssistantAvatarState } from '../../store/assistant-avatar-slice';

export interface AvatarViewProps {
  avatar: AssistantAvatarState;
  /** Lado em px. */
  size?: number;
  className?: string;
}

/** Visual puro (usado também na prévia das configurações). */
export function AvatarView({ avatar, size = 32, className }: AvatarViewProps) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={cn('block shrink-0 overflow-hidden rounded-full [&>*]:block', className)}
    >
      {avatar.image ? (
        <img src={avatar.image} alt="" className="h-full w-full object-cover" />
      ) : (
        <Avatar size={size} {...avatar.config} />
      )}
    </span>
  );
}

/** Avatar do assistente conforme a preferência salva em Configurações. */
export function AssistantAvatar({ size = 32, className }: { size?: number; className?: string }) {
  const avatar = useAppSelector(selectAvatar);
  return <AvatarView avatar={avatar} size={size} className={className} />;
}
