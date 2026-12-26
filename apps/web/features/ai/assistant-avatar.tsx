'use client';

import {
  Bot,
  Brain,
  Heart,
  Leaf,
  Lightbulb,
  PiggyBank,
  Sparkles,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@finance/ui';
import { useAppSelector } from '../../hooks/use-store';
import {
  AVATAR_COLORS,
  selectAvatar,
  type AssistantAvatarState,
  type AvatarIcon,
} from '../../store/assistant-avatar-slice';

export const AVATAR_ICON_COMPONENTS: Record<AvatarIcon, LucideIcon> = {
  sparkles: Sparkles,
  bot: Bot,
  brain: Brain,
  'piggy-bank': PiggyBank,
  wallet: Wallet,
  lightbulb: Lightbulb,
  heart: Heart,
  leaf: Leaf,
};

export const AVATAR_ICON_LABELS: Record<AvatarIcon, string> = {
  sparkles: 'Brilho',
  bot: 'Robô',
  brain: 'Cérebro',
  'piggy-bank': 'Cofrinho',
  wallet: 'Carteira',
  lightbulb: 'Ideia',
  heart: 'Coração',
  leaf: 'Folha',
};

export interface AvatarViewProps {
  avatar: AssistantAvatarState;
  className?: string;
}

/** Visual puro (preview nas configurações). */
export function AvatarView({ avatar, className }: AvatarViewProps) {
  if (avatar.image) {
    return (
      <img
        src={avatar.image}
        alt=""
        aria-hidden="true"
        className={cn('h-8 w-8 shrink-0 rounded-full object-cover', className)}
      />
    );
  }
  const Icon = AVATAR_ICON_COMPONENTS[avatar.icon];
  const hex = AVATAR_COLORS[avatar.color];
  return (
    <span
      aria-hidden="true"
      style={hex ? { backgroundColor: `${hex}26`, color: hex } : undefined}
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
        hex ? '' : 'bg-primary/10 text-primary',
        className,
      )}
    >
      <Icon className="h-[50%] w-[50%]" />
    </span>
  );
}

/** Avatar do assistente conforme a preferência salva em Configurações. */
export function AssistantAvatar({ className }: { className?: string }) {
  const avatar = useAppSelector(selectAvatar);
  return <AvatarView avatar={avatar} className={className} />;
}
