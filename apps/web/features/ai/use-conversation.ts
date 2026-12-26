'use client';

import { useQuery } from '@tanstack/react-query';
import { getConversation } from './chat-api';

export const conversationQueryKey = (id: string) => ['chat', 'conversation', id] as const;

/** Histórico da conversa (estado de servidor). Desabilitado até existir um id. */
export function useConversation(id: string | null) {
  return useQuery({
    queryKey: conversationQueryKey(id ?? 'none'),
    queryFn: () => getConversation(id as string),
    enabled: Boolean(id),
  });
}
