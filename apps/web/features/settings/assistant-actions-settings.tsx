'use client';

import { Card, Skeleton, Switch } from '@finance/ui';
import { WandSparkles } from 'lucide-react';
import { useAssistantSettings, useSaveAssistantActions } from '../ai/use-assistant-settings';

/**
 * Permite (ou não) que o assistente CRIE dados (despesa, receita, categoria, conta, cartão) e
 * define se ele precisa da confirmação do usuário antes. Padrão: desligado, com confirmação.
 */
export function AssistantActionsSettings() {
  const settings = useAssistantSettings();
  const save = useSaveAssistantActions();
  const data = settings.data;

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-start gap-3">
        <span className="bg-info-soft text-info flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
          <WandSparkles className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-text text-sm font-semibold">Ações do assistente</p>
          <p className="text-text-muted text-sm">
            Deixe o assistente criar despesas, receitas, categorias, contas e cartões de crédito a
            partir da conversa. Se faltar alguma informação, ele pergunta antes de criar. Ele nunca
            edita, apaga nem paga nada.
          </p>
        </div>
      </div>

      {settings.isPending ? (
        <Skeleton className="h-20 w-full" aria-label="Carregando ações do assistente" />
      ) : settings.isError || !data ? (
        <p role="alert" className="text-danger text-sm">
          Não foi possível carregar as configurações de ações.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <label htmlFor="assistant-actions-enabled" className="text-text text-sm font-medium">
                Permitir assistente realizar ações
              </label>
              <p className="text-text-muted text-xs">Desligado: o assistente só consulta seus dados.</p>
            </div>
            <Switch
              id="assistant-actions-enabled"
              checked={data.actionsEnabled}
              disabled={save.isPending}
              onChange={(event) => save.mutate({ actionsEnabled: event.target.checked })}
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <label htmlFor="assistant-confirm-before" className="text-text text-sm font-medium">
                Confirmar antes de realizar a ação
              </label>
              <p className="text-text-muted text-xs">
                {data.confirmBeforeAction
                  ? 'O assistente mostra o que vai criar e só cria depois do seu OK.'
                  : 'Atenção: o assistente cria na hora, sem pedir confirmação.'}
              </p>
            </div>
            <Switch
              id="assistant-confirm-before"
              checked={data.confirmBeforeAction}
              disabled={save.isPending || !data.actionsEnabled}
              onChange={(event) => save.mutate({ confirmBeforeAction: event.target.checked })}
            />
          </div>

          {save.isError ? (
            <p role="alert" className="text-danger text-sm">
              Não foi possível salvar. Tente novamente.
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
}
