'use client';

import { Card, Select, Skeleton } from '@finance/ui';
import { Cpu } from 'lucide-react';
import { useAssistantSettings, useSaveAssistantModel } from '../ai/use-assistant-settings';

/** Escolhe o modelo de IA usado pelo assistente (lista definida pelo servidor). */
export function AssistantModelSettings() {
  const settings = useAssistantSettings();
  const save = useSaveAssistantModel();
  const data = settings.data;

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-start gap-3">
        <span className="bg-info-soft text-info flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
          <Cpu className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-text text-sm font-semibold">Modelo do assistente</p>
          <p className="text-text-muted text-sm">
            Escolha qual modelo de IA responde no chat. A mudança vale a partir da próxima mensagem.
          </p>
        </div>
      </div>

      {settings.isPending ? (
        <Skeleton className="h-10 w-full" aria-label="Carregando modelo" />
      ) : settings.isError || !data ? (
        <p role="alert" className="text-danger text-sm">
          Não foi possível carregar o modelo do assistente.
        </p>
      ) : (
        <>
          <Select
            label="Modelo"
            options={data.availableModels.map((m) => ({
              value: m,
              label: m === data.defaultModel ? `${m} (padrão)` : m,
            }))}
            value={data.model}
            disabled={save.isPending}
            onChange={(event) => save.mutate(event.target.value)}
          />
          {save.isError ? (
            <p role="alert" className="text-danger text-sm">
              Não foi possível alterar o modelo. Tente novamente.
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}
