'use client';

import { useEffect, useState } from 'react';
import { PERSONA_MAX_CHARS } from '@finance/contracts';
import { Button, Card, Skeleton } from '@finance/ui';
import { MessageSquareText, RotateCcw } from 'lucide-react';
import {
  useAssistantSettings,
  useResetAssistantSettings,
  useSaveAssistantSettings,
} from '../ai/use-assistant-settings';

/** Edita a persona (tom/comportamento) do assistente. O núcleo de segurança é fixo no servidor. */
export function AssistantPersonaSettings() {
  const settings = useAssistantSettings();
  const save = useSaveAssistantSettings();
  const reset = useResetAssistantSettings();
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const data = settings.data;
  // Sincroniza o rascunho com o dado do servidor ao carregar/salvar/restaurar.
  useEffect(() => {
    if (data) setDraft(data.persona);
  }, [data]);

  const tooLong = draft.length > PERSONA_MAX_CHARS;
  const changed = data ? draft.trim() !== data.persona.trim() : false;
  const canRestore = data ? !data.isDefault || draft.trim() !== data.defaultPersona.trim() : false;
  const failed = save.isError || reset.isError;

  async function handleSave() {
    setNotice(null);
    reset.reset();
    try {
      await save.mutateAsync(draft);
      setNotice('Instruções salvas.');
    } catch {
      // erro exibido via save.isError
    }
  }

  async function handleRestore() {
    setNotice(null);
    save.reset();
    try {
      await reset.mutateAsync();
      setNotice('Instruções restauradas para o padrão.');
    } catch {
      // erro exibido via reset.isError
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-start gap-3">
        <span className="bg-info-soft text-info flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
          <MessageSquareText className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-text text-sm font-semibold">Instruções do assistente</p>
          <p className="text-text-muted text-sm">
            Defina como o assistente pensa, age e responde: tom, nível de detalhe, estilo. As regras
            de segurança e escopo (somente dados do sistema, somente leitura) são fixas e não podem
            ser alteradas por essas instruções.
          </p>
        </div>
      </div>

      {settings.isPending ? (
        <Skeleton className="h-48 w-full" aria-label="Carregando instruções" />
      ) : settings.isError || !data ? (
        <p role="alert" className="text-danger text-sm">
          Não foi possível carregar as instruções do assistente.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="assistant-persona" className="text-text text-sm font-medium">
              Instruções do assistente
            </label>
            <textarea
              id="assistant-persona"
              rows={10}
              value={draft}
              maxLength={PERSONA_MAX_CHARS}
              onChange={(event) => {
                setDraft(event.target.value);
                setNotice(null);
              }}
              className="bg-surface border-border text-text focus-visible:ring-focus-ring w-full resize-y rounded-lg border p-3 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none"
            />
            <p
              className={`text-xs ${tooLong ? 'text-danger' : 'text-text-muted'} self-end`}
              aria-live="polite"
            >
              {draft.length}/{PERSONA_MAX_CHARS}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0" role="status">
              {notice ? <p className="text-text-muted text-sm">{notice}</p> : null}
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                onClick={() => void handleRestore()}
                disabled={!canRestore}
                loading={reset.isPending}
              >
                <RotateCcw aria-hidden="true" />
                Restaurar padrão
              </Button>
              <Button
                onClick={() => void handleSave()}
                disabled={!changed || tooLong}
                loading={save.isPending}
              >
                Salvar
              </Button>
            </div>
          </div>
          {failed ? (
            <p role="alert" className="text-danger text-sm">
              Não foi possível salvar as instruções. Tente novamente.
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}
