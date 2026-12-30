'use client';

import { useMemo, useState } from 'react';
import { Button, Modal, Skeleton } from '@finance/ui';
import { ApiError } from '../../services/api-client';
import { usePluggyRunItemPayload } from './use-pluggy-sync';

/** The browser renders this much of the JSON; the download always has all of it. */
const PREVIEW_MAX_CHARS = 200_000;

export interface RawPayloadButtonProps {
  runId: string;
  runItemId: string;
  label: string;
}

/** "Ver JSON recebido": what the Pluggy API returned for this item in this run, as received. */
export function RawPayloadButton({ runId, runItemId, label }: RawPayloadButtonProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { data, isLoading, error } = usePluggyRunItemPayload(runId, runItemId, open);

  const json = useMemo(() => (data ? JSON.stringify(data, null, 2) : ''), [data]);
  const transactionCount = data?.accounts.reduce((n, a) => n + a.transactions.length, 0) ?? 0;

  async function copy() {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `pluggy-${runItemId}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const unavailable = error instanceof ApiError && error.status === 404;

  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Ver JSON recebido
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`JSON recebido do Pluggy — ${label}`}
        description="Resposta da API do Pluggy exatamente como chegou nesta execução (guardada por 14 dias)."
        className="max-w-4xl"
      >
        <div className="flex flex-col gap-3">
          {isLoading ? <Skeleton className="h-40 w-full" /> : null}
          {unavailable ? (
            <p role="alert" className="text-text-muted text-sm">
              O JSON desta execução não está mais disponível (é guardado por 14 dias).
            </p>
          ) : error ? (
            <p role="alert" className="text-danger text-sm">
              Não foi possível carregar o JSON.
            </p>
          ) : null}
          {data ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-text-muted text-sm">
                  {data.accounts.length} conta(s) · {transactionCount} transação(ões) ·{' '}
                  {(json.length / 1024).toFixed(0)} KB
                </p>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={copy}>
                    {copied ? 'Copiado!' : 'Copiar'}
                  </Button>
                  <Button variant="secondary" onClick={download}>
                    Baixar JSON
                  </Button>
                </div>
              </div>
              {json.length > PREVIEW_MAX_CHARS ? (
                <p className="text-text-muted text-xs">
                  Pré-visualização dos primeiros {PREVIEW_MAX_CHARS / 1000} mil caracteres; use
                  “Baixar JSON” para o conteúdo completo.
                </p>
              ) : null}
              <pre
                aria-label="JSON recebido do Pluggy"
                className="bg-surface-muted border-border max-h-[60vh] overflow-auto rounded-card border p-3 font-mono text-xs"
              >
                {json.length > PREVIEW_MAX_CHARS ? json.slice(0, PREVIEW_MAX_CHARS) : json}
              </pre>
            </>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
