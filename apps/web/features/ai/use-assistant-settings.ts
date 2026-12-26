'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getAssistantSettings,
  resetAssistantSettings,
  saveAssistantSettings,
} from './chat-settings-api';

export const assistantSettingsQueryKey = ['chat', 'settings'] as const;

/** Persona efetiva do assistente (estado de servidor). */
export function useAssistantSettings() {
  return useQuery({ queryKey: assistantSettingsQueryKey, queryFn: getAssistantSettings });
}

export function useSaveAssistantSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (persona: string) => saveAssistantSettings({ persona }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assistantSettingsQueryKey }),
  });
}

/** Escolhe o modelo do assistente (precisa estar na allowlist do servidor). */
export function useSaveAssistantModel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (model: string) => saveAssistantSettings({ model }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assistantSettingsQueryKey }),
  });
}

/** "Permitir assistente realizar ações" / "Confirmar antes de realizar a ação". */
export function useSaveAssistantActions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: { actionsEnabled?: boolean; confirmBeforeAction?: boolean }) =>
      saveAssistantSettings(patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assistantSettingsQueryKey }),
  });
}

export function useResetAssistantSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => resetAssistantSettings(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assistantSettingsQueryKey }),
  });
}
