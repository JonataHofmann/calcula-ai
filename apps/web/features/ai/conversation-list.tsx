'use client';

import { useState } from 'react';
import { Button, Modal, Skeleton } from '@finance/ui';
import type { ConversationSummary } from '@finance/contracts';
import { MessageSquarePlus, Trash2 } from 'lucide-react';

export interface ConversationListProps {
  conversations: ConversationSummary[] | undefined;
  isLoading: boolean;
  isError: boolean;
  activeId: string | null;
  onNew: () => void;
  onSelect: (id: string) => void;
  /** Resolve quando a exclusão terminou (o chamador trata o caso da conversa aberta). */
  onDelete: (id: string) => Promise<void>;
}

function groupLabel(iso: string, now: Date): string {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000);
  if (days <= 0) return 'Hoje';
  if (days === 1) return 'Ontem';
  if (days <= 7) return 'Últimos 7 dias';
  return 'Anteriores';
}

/** Mantém a ordem recebida (mais recente primeiro) e agrupa por faixa de data. */
function groupConversations(items: ConversationSummary[]) {
  const now = new Date();
  const groups: { label: string; items: ConversationSummary[] }[] = [];
  for (const item of items) {
    const label = groupLabel(item.updatedAt, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

export function ConversationList({
  conversations,
  isLoading,
  isError,
  activeId,
  onNew,
  onSelect,
  onDelete,
}: ConversationListProps) {
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  function close() {
    if (pending) return;
    setDeleting(null);
    setFailed(false);
  }

  async function confirm() {
    if (!deleting) return;
    setPending(true);
    setFailed(false);
    try {
      await onDelete(deleting.id);
      setDeleting(null);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <Button variant="primary" onClick={onNew} className="w-full">
        <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
        Nova conversa
      </Button>

      <nav aria-label="Conversas" className="mt-1 -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {isLoading ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-9 w-full rounded-lg" />
            ))}
          </div>
        ) : isError ? (
          <p role="alert" className="text-text-muted px-1 text-sm">
            Não foi possível carregar suas conversas.
          </p>
        ) : conversations && conversations.length > 0 ? (
          <div className="flex flex-col gap-3">
            {groupConversations(conversations).map((group) => (
              <section key={group.label} aria-label={group.label}>
                <h2 className="text-text-subtle mb-1 px-2 text-[11px] font-medium tracking-wider uppercase">
                  {group.label}
                </h2>
                <ul className="flex flex-col gap-0.5">
            {group.items.map((conversation) => {
              const title = conversation.title || 'Nova conversa';
              const active = conversation.id === activeId;
              return (
                <li
                  key={conversation.id}
                  className={`group flex items-center gap-1 rounded-lg border-l-2 ${active ? 'border-primary bg-surface-muted' : 'hover:bg-surface-muted border-transparent'}`}
                >
                  <button
                    type="button"
                    aria-label={`Abrir conversa ${title}`}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => onSelect(conversation.id)}
                    className={`${active ? 'font-medium' : ''} text-text focus-visible:ring-focus-ring min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-left text-sm focus-visible:ring-2 focus-visible:outline-none`}
                  >
                    {title}
                  </button>
                  <button
                    type="button"
                    aria-label={`Apagar conversa ${title}`}
                    onClick={() => setDeleting(conversation)}
                    className="text-text-muted hover:text-danger focus-visible:ring-focus-ring rounded-lg p-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:ring-2 focus-visible:outline-none max-md:opacity-100"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <div className="px-1 text-sm">
            <p className="text-text font-medium">Nenhuma conversa ainda</p>
            <p className="text-text-muted">Envie uma mensagem para começar.</p>
          </div>
        )}
      </nav>

      <Modal
        open={Boolean(deleting)}
        onClose={close}
        title="Apagar conversa"
        description={
          deleting ? `Tem certeza que deseja apagar "${deleting.title || 'Nova conversa'}"?` : undefined
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={close} disabled={pending}>
              Cancelar
            </Button>
            <Button variant="destructive" loading={pending} onClick={() => void confirm()}>
              Apagar
            </Button>
          </div>
        }
      >
        <p className="text-text-muted text-sm">
          O histórico será apagado definitivamente. Esta ação não pode ser desfeita.
        </p>
        {failed ? (
          <p role="alert" className="text-danger mt-2 text-sm">
            Não foi possível apagar a conversa. Tente novamente.
          </p>
        ) : null}
      </Modal>
    </div>
  );
}
