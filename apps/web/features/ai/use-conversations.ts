'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteConversation, listConversations } from './chat-api';
import { conversationQueryKey } from './use-conversation';

export const conversationsQueryKey = ['chat', 'conversations'] as const;

/** Lista de conversas do usuário (estado de servidor), mais recente primeiro (ordem do servidor). */
export function useConversations() {
  return useQuery({ queryKey: conversationsQueryKey, queryFn: listConversations });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteConversation(id),
    onSuccess: async (_data, id) => {
      queryClient.removeQueries({ queryKey: conversationQueryKey(id) });
      await queryClient.invalidateQueries({ queryKey: conversationsQueryKey });
    },
  });
}
