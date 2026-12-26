'use client';

import { AssistantActionsSettings } from './assistant-actions-settings';
import { AssistantAvatarSettings } from './assistant-avatar-settings';
import { AssistantModelSettings } from './assistant-model-settings';
import { AssistantPersonaSettings } from './assistant-persona-settings';

/** Configurações globais (aparência, modelo e comportamento do assistente), separadas das configurações da conta. */
export function GlobalSettingsView() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-text text-lg font-semibold">Configurações Globais</h1>
        <p className="text-text-muted text-sm">Personalize o assistente.</p>
      </div>

      <AssistantAvatarSettings />

      <AssistantModelSettings />

      <AssistantActionsSettings />

      <AssistantPersonaSettings />
    </div>
  );
}
