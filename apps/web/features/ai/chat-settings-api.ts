import {
  assistantSettingsSchema,
  type AssistantSettings,
  type UpdateAssistantSettingsInput,
} from '@finance/contracts';
import { apiFetch } from '../../services/api-client';

/** Persona (instruções) do assistente do usuário autenticado. */
export async function getAssistantSettings(): Promise<AssistantSettings> {
  const data = await apiFetch<unknown>('/chat/settings');
  return assistantSettingsSchema.parse(data);
}

export async function saveAssistantSettings(
  input: UpdateAssistantSettingsInput,
): Promise<AssistantSettings> {
  const data = await apiFetch<unknown>('/chat/settings', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return assistantSettingsSchema.parse(data);
}

/** Volta ao padrão (204). */
export async function resetAssistantSettings(): Promise<void> {
  await apiFetch<void>('/chat/settings', { method: 'DELETE' });
}
