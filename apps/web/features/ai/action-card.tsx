'use client';

import type { AssistantAction, AssistantActionStatus } from '@finance/contracts';
import { Button } from '@finance/ui';
import { Check, CircleAlert, Clock, X } from 'lucide-react';
import { actionErrorMessage, useActionDecision } from './use-action-decision';

const STATUS_LABEL: Record<AssistantActionStatus, string> = {
  pending: 'Aguardando sua confirmação',
  confirmed: 'Concluída',
  cancelled: 'Cancelada',
  failed: 'Não concluída',
  expired: 'Expirada',
};

function StatusIcon({ status }: { status: AssistantActionStatus }) {
  const cls = 'h-4 w-4 shrink-0';
  if (status === 'confirmed') return <Check className={`${cls} text-success`} aria-hidden="true" />;
  if (status === 'failed') return <CircleAlert className={`${cls} text-danger`} aria-hidden="true" />;
  if (status === 'pending') return <Clock className={`${cls} text-info`} aria-hidden="true" />;
  return <X className={`${cls} text-text-subtle`} aria-hidden="true" />;
}

export interface ActionCardProps {
  action: AssistantAction;
}

/**
 * Cartão de uma ação proposta pelo assistente: mostra exatamente o que será criado e, se ainda
 * pendente, os botões Confirmar/Cancelar. Só o id viaja ao confirmar; o conteúdo vem do servidor.
 */
export function ActionCard({ action }: ActionCardProps) {
  const decision = useActionDecision();
  // O resultado da última decisão vale mesmo antes de a conversa ser recarregada.
  const view = decision.data ?? action;
  const pending = view.status === 'pending';

  return (
    <section
      aria-label={view.title}
      data-status={view.status}
      className="border-border bg-surface-2/60 mt-2 rounded-xl border p-3 text-sm"
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-text font-semibold">{view.title}</h4>
        <span className="text-text-muted flex items-center gap-1 text-xs">
          <StatusIcon status={view.status} />
          {STATUS_LABEL[view.status]}
        </span>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {view.fields.map((field) => (
          <div key={field.label} className="contents">
            <dt className="text-text-muted">{field.label}</dt>
            <dd className="text-text break-words tabular-nums">{field.value}</dd>
          </div>
        ))}
      </dl>
      {view.resultMessage && !pending ? (
        <p className={`mt-2 text-xs ${view.status === 'failed' ? 'text-danger' : 'text-text-muted'}`}>
          {view.resultMessage}
        </p>
      ) : null}
      {pending ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            loading={decision.isPending && decision.variables?.decision === 'confirm'}
            disabled={decision.isPending}
            onClick={() => decision.mutate({ id: view.id, decision: 'confirm' })}
          >
            Confirmar
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={decision.isPending}
            onClick={() => decision.mutate({ id: view.id, decision: 'cancel' })}
          >
            Cancelar
          </Button>
        </div>
      ) : null}
      {decision.isError ? (
        <p role="alert" className="text-danger mt-2 text-xs">
          {actionErrorMessage(decision.error)}
        </p>
      ) : null}
    </section>
  );
}
