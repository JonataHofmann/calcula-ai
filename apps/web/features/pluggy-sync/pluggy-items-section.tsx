'use client';

import { useState } from 'react';
import type { PluggyItemDto } from '@finance/contracts';
import { Badge, Button, Card, Modal, Skeleton } from '@finance/ui';
import { Landmark } from 'lucide-react';
import { PluggyItemLinkDialog } from './pluggy-item-link-dialog';
import { pluggyErrorMessage } from './pluggy-errors';
import { usePluggyConfig, usePluggyItems, useRemovePluggyItem } from './use-pluggy-sync';

const TARGET_LABEL: Record<PluggyItemDto['links'][number]['targetKind'], string> = {
  account: 'Conta',
  credit_card: 'Cartão',
  ignored: 'Ignorada',
};

export function PluggyItemsSection() {
  const { data: config } = usePluggyConfig();
  const { data: items, isLoading } = usePluggyItems();
  const remove = useRemovePluggyItem();

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PluggyItemDto | null>(null);
  const [removing, setRemoving] = useState<PluggyItemDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function confirmRemove() {
    if (!removing) return;
    setError(null);
    try {
      await remove.mutateAsync(removing.id);
      setRemoving(null);
    } catch (e) {
      setError(pluggyErrorMessage(e, 'Não foi possível remover o item.'));
    }
  }

  return (
    <Card id="pluggy-items" className="flex flex-col gap-4 p-6">
      <div className="flex items-start gap-3">
        <span className="bg-info-soft text-info flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
          <Landmark className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="flex-1">
          <p className="text-text text-sm font-semibold">Items Pluggy</p>
          <p className="text-text-muted text-sm">
            Conexões bancárias importadas e a qual conta ou cartão cada uma está vinculada.
          </p>
        </div>
        <Button onClick={() => setAdding(true)} disabled={!config}>
          Adicionar item
        </Button>
      </div>

      {!config ? (
        <p className="text-text-muted text-sm">
          Salve suas credenciais do Pluggy acima para cadastrar items.
        </p>
      ) : isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : !items || items.length === 0 ? (
        <p className="text-text-muted text-sm">Nenhum item cadastrado.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li
              key={item.id}
              className="border-border flex flex-col gap-3 rounded-card border p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-text text-sm font-semibold">{item.name ?? item.institutionName}</span>
                  {item.name ? (
                    <span className="text-text-muted text-xs">{item.institutionName}</span>
                  ) : null}
                  <Badge variant={item.status === 'active' ? 'success' : 'warning'}>
                    {item.status === 'active' ? 'Ativo' : 'Atenção'}
                  </Badge>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setEditing(item)}>
                    Editar
                  </Button>
                  <Button variant="ghost" onClick={() => setRemoving(item)}>
                    Remover
                  </Button>
                </div>
              </div>
              {item.statusReason ? (
                <p className="text-warning text-sm">{item.statusReason}</p>
              ) : null}
              <p className="text-text-muted text-xs">
                Última importação com sucesso:{' '}
                {item.lastSuccessAt ? new Date(item.lastSuccessAt).toLocaleString('pt-BR') : '—'}
              </p>
              <ul className="flex flex-col gap-1">
                {item.links.map((link) => (
                  <li key={link.id} className="text-text-muted text-sm">
                    {link.name}
                    {link.maskedNumber ? ` (${link.maskedNumber})` : ''} →{' '}
                    <span className="text-text">{TARGET_LABEL[link.targetKind]}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {adding ? <PluggyItemLinkDialog open onClose={() => setAdding(false)} /> : null}
      {editing ? (
        <PluggyItemLinkDialog open item={editing} onClose={() => setEditing(null)} />
      ) : null}

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remover item"
        description="As transações já importadas e o histórico de execuções são mantidos. O item deixa de ser importado."
      >
        <div className="flex flex-col gap-4">
          <p className="text-text text-sm">
            Remover <strong>{removing?.name ?? removing?.institutionName}</strong>?
          </p>
          {error ? (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={confirmRemove} loading={remove.isPending}>
              Remover
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
