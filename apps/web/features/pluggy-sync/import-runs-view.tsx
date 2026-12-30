'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Card,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '@finance/ui';
import { PaginationControls } from './pagination-controls';
import { RUN_STATUS_LABEL, RUN_STATUS_VARIANT, RUN_TRIGGER_LABEL } from './run-labels';
import { usePluggyRuns } from './use-pluggy-sync';

export function ImportRunsView() {
  const router = useRouter();
  const [page, setPage] = useState(1);
  const { data, isLoading, isError } = usePluggyRuns(page);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/configuracoes"
          className="text-primary text-sm font-medium hover:underline"
        >
          ← Configurações
        </Link>
        <h1 className="text-text mt-1 text-lg font-semibold">Importações do Pluggy</h1>
        <p className="text-text-muted text-sm">
          Histórico das execuções agendadas e manuais. Clique em uma linha para ver os detalhes.
        </p>
      </div>

      <Card className="flex flex-col gap-4 p-4">
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : isError ? (
          <p role="alert" className="text-danger text-sm">
            Não foi possível carregar as execuções.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data</TableHead>
                    <TableHead>Hora</TableHead>
                    <TableHead>Origem</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Importadas</TableHead>
                    <TableHead>Atualizadas</TableHead>
                    <TableHead>Removidas</TableHead>
                    <TableHead>Duplicadas</TableHead>
                    <TableHead>Erros</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data && data.items.length > 0 ? (
                    data.items.map((run) => {
                      const started = new Date(run.startedAt);
                      return (
                        <TableRow
                          key={run.id}
                          className="cursor-pointer"
                          tabIndex={0}
                          onClick={() => router.push(`/configuracoes/importacoes-pluggy/${run.id}`)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter')
                              router.push(`/configuracoes/importacoes-pluggy/${run.id}`);
                          }}
                        >
                          <TableCell>{started.toLocaleDateString('pt-BR')}</TableCell>
                          <TableCell>
                            {started.toLocaleTimeString('pt-BR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </TableCell>
                          <TableCell>{RUN_TRIGGER_LABEL[run.trigger]}</TableCell>
                          <TableCell>
                            <Badge variant={RUN_STATUS_VARIANT[run.status]}>
                              {RUN_STATUS_LABEL[run.status]}
                            </Badge>
                          </TableCell>
                          <TableCell>{run.counts.imported}</TableCell>
                          <TableCell>{run.counts.updated}</TableCell>
                          <TableCell>{run.counts.removed}</TableCell>
                          <TableCell>{run.counts.duplicate}</TableCell>
                          <TableCell>{run.counts.error}</TableCell>
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableEmpty colSpan={9} message="Nenhuma importação executada ainda." />
                  )}
                </TableBody>
              </Table>
            </div>
            <PaginationControls
              page={page}
              totalPages={data?.totalPages ?? 1}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>
    </div>
  );
}
