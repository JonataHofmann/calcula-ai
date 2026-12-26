'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AssistantAction } from '@finance/contracts';
import { ApiError } from '../../services/api-client';
import { cancelAssistantAction, confirmAssistantAction } from './chat-api';

export type ActionDecision = 'confirm' | 'cancel';

/** Mensagem em pt-BR para a falha de confirmar/cancelar (a UI não exibe texto do servidor). */
export function actionErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Sua sessão expirou. Entre novamente para continuar.';
    if (error.status === 404) return 'Ação não encontrada.';
    if (error.status === 409) {
      return 'Esta ação não está mais disponível: ela já foi resolvida, expirou ou as ações foram desativadas.';
    }
  }
  return 'Não foi possível concluir agora. Tente novamente.';
}

/**
 * Confirma ou cancela uma ação proposta. Ao concluir recarrega a conversa (o card passa a refletir
 * o estado salvo) e, se algo foi criado, os dados do app (lançamentos, categorias, contas, cartões…).
 */
export function useActionDecision() {
  const queryClient = useQueryClient();
  return useMutation<AssistantAction, unknown, { id: string; decision: ActionDecision }>({
    mutationFn: ({ id, decision }) =>
      decision === 'confirm' ? confirmAssistantAction(id) : cancelAssistantAction(id),
    onSettled: async (action) => {
      await queryClient.invalidateQueries({ queryKey: ['chat', 'conversation'] });
      if (action?.status === 'confirmed') {
        await queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'chat' });
      }
    },
  });
}
