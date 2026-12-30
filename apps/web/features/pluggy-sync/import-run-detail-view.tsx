'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { CategoryNodeDto, PluggyImportRunEntryAction } from '@finance/contracts';
import {
  Badge,
  Card,
  SegmentedControl,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
  formatBRL,
} from '@finance/ui';
import { useAccounts } from '../accounts/use-accounts';
import { useCards } from '../cards/use-cards';
import { useCategories } from '../categories/use-categories';
import { PaginationControls } from './pagination-controls';
import { RawPayloadButton } from './raw-payload-dialog';
import {
  ENTRY_REASON_LABEL,
  ENTRY_TABS,
  RUN_STATUS_LABEL,
  RUN_STATUS_VARIANT,
  RUN_TRIGGER_LABEL,
  formatDateTime,
} from './run-labels';
import { usePluggyRun, usePluggyRunEntries } from './use-pluggy-sync';

function flatten(nodes: CategoryNodeDto[], out: Map<string, string>) {
  for (const node of nodes) {
    out.set(node.id, node.name);
    flatten(node.children, out);
  }
}

export function ImportRunDetailView({ runId }: { runId: string }) {
  const [tab, setTab] = useState<PluggyImportRunEntryAction>('created');
  const [page, setPage] = useState(1);

  const { data: run, isLoading, isError } = usePluggyRun(runId);
  const { data: entries, isLoading: entriesLoading } = usePluggyRunEntries(runId, tab, page);
  const { data: accounts } = useAccounts();
  const { data: cards } = useCards();
  const { data: categories } = useCategories();

  const categoryNames = useMemo(() => {
    const map = new Map<string, string>();
    if (categories) {
      flatten(categories.expense, map);
      flatten(categories.income, map);
    }
    return map;
  }, [categories]);

  function walletName(accountId: string | null, creditCardId: string | null): string {
    if (accountId) return accounts?.find((a) => a.id === accountId)?.name ?? 'Conta';
    if (creditCardId) return cards?.find((c) => c.id === creditCardId)?.name ?? 'Cartão';
    return '—';
  }

  if (isLoading) return <Skeleton className="h-60 w-full" />;
  if (isError || !run) {
    return (
      <p role="alert" className="text-danger text-sm">
        Não foi possível carregar a execução.
      </p>
    );
  }

  const tabOptions = ENTRY_TABS.map((t) => ({
    value: t.value,
    label: t.count ? `${t.label} (${run.counts[t.count]})` : t.label,
  }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/configuracoes/importacoes-pluggy"
          className="text-primary text-sm font-medium hover:underline"
        >
          ← Execuções
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-text text-lg font-semibold">
            Importação de {formatDateTime(run.startedAt)}
          </h1>
          <Badge variant={RUN_STATUS_VARIANT[run.status]}>{RUN_STATUS_LABEL[run.status]}</Badge>
        </div>
        <p className="text-text-muted text-sm">
          Origem: {RUN_TRIGGER_LABEL[run.trigger]} · Término: {formatDateTime(run.finishedAt)}
        </p>
        {run.status === 'running' ? (
          <p role="status" className="text-info text-sm">
            Importação em andamento — atualizando automaticamente.
          </p>
        ) : null}
        {run.errorMessage ? (
          <p role="alert" className="text-danger mt-1 text-sm">
            {run.errorMessage}
          </p>
        ) : null}
        <ErrorDetail detail={run.errorDetail} />
      </div>

      <Card className="flex flex-col gap-3 p-4">
        <p className="text-text text-sm font-semibold">Resultado por item</p>
        {run.items.length === 0 ? (
          <p className="text-text-muted text-sm">Nenhum item processado.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {run.items.map((item) => (
              <li key={item.id} className="border-border rounded-card border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-text font-medium">{item.institutionName}</span>
                  <Badge
                    variant={
                      item.status === 'success'
                        ? 'success'
                        : item.status === 'failed'
                          ? 'danger'
                          : 'default'
                    }
                  >
                    {item.status === 'success'
                      ? 'Sucesso'
                      : item.status === 'failed'
                        ? 'Falhou'
                        : 'Ignorado'}
                  </Badge>
                </div>
                <p className="text-text-muted">
                  {item.counts.imported} importadas · {item.counts.updated} atualizadas ·{' '}
                  {item.counts.removed} removidas · {item.counts.duplicate} duplicadas ·{' '}
                  {item.counts.error} erros
                </p>
                {item.errorMessage ? <p className="text-danger">{item.errorMessage}</p> : null}
                <ErrorDetail detail={item.errorDetail} />
                <div className="mt-1 flex justify-end">
                  <RawPayloadButton runId={run.id} runItemId={item.id} label={item.institutionName} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-4 p-4">
        <div className="overflow-x-auto">
          <SegmentedControl
            aria-label="Ação"
            options={tabOptions}
            value={tab}
            onValueChange={(value) => {
              setTab(value);
              setPage(1);
            }}
          />
        </div>
        {entriesLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Descrição</TableHead>
                  <TableHead>Valor</TableHead>
                  <TableHead>Conta/Cartão</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead>Observação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries && entries.items.length > 0 ? (
                  entries.items.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell>
                        {new Date(`${entry.date.slice(0, 10)}T12:00:00`).toLocaleDateString(
                          'pt-BR',
                        )}
                      </TableCell>
                      <TableCell>
                        {entry.description}
                        {entry.installmentNumber && entry.installmentCount
                          ? ` (${entry.installmentNumber}/${entry.installmentCount})`
                          : ''}
                      </TableCell>
                      <TableCell>
                        {entry.type === 'expense' ? '-' : ''}
                        {formatBRL(entry.amount)}
                      </TableCell>
                      <TableCell>{walletName(entry.accountId, entry.creditCardId)}</TableCell>
                      <TableCell>
                        {entry.categoryId ? (categoryNames.get(entry.categoryId) ?? '—') : '—'}
                      </TableCell>
                      <TableCell>{entry.reason ? ENTRY_REASON_LABEL[entry.reason] : ''}</TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableEmpty colSpan={6} message="Nenhuma transação nesta aba." />
                )}
              </TableBody>
            </Table>
          </div>
        )}
        <PaginationControls
          page={page}
          totalPages={entries?.totalPages ?? 1}
          onPageChange={setPage}
        />
      </Card>
    </div>
  );
}

/** Technical cause of a failure (status HTTP, mensagem do Pluggy, falha de rede), sem segredos. */
function ErrorDetail({ detail }: { detail: string | null }) {
  if (!detail) return null;
  return (
    <details className="text-text-muted mt-1 text-xs">
      <summary className="cursor-pointer">Detalhes técnicos</summary>
      <p className="mt-1 break-words font-mono">{detail}</p>
    </details>
  );
}
