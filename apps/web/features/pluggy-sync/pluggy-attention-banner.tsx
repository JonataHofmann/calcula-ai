'use client';

import Link from 'next/link';
import type { PluggySyncStatusReason } from '@finance/contracts';
import { AlertTriangle } from 'lucide-react';
import { usePluggyStatus } from './use-pluggy-sync';

function reasonLink(reason: PluggySyncStatusReason): { href: string; label: string } {
  if (reason.kind === 'last_run') {
    return { href: `/configuracoes/importacoes-pluggy/${reason.runId}`, label: 'Ver execução' };
  }
  return { href: '/configuracoes#pluggy-items', label: 'Ver item' };
}

/** Avisa quando a integração Pluggy precisa de atenção (credencial, item ou última execução). */
export function PluggyAttentionBanner() {
  const { data } = usePluggyStatus();
  if (!data?.needsAttention) return null;

  return (
    <div
      role="alert"
      className="bg-warning-soft text-warning flex items-start gap-3 rounded-card p-4"
    >
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold">A integração com o Pluggy precisa de atenção</p>
        <ul className="flex flex-col gap-1 text-sm">
          {data.reasons.map((reason, index) => {
            const link = reasonLink(reason);
            return (
              <li key={`${reason.kind}-${index}`}>
                {reason.message}{' '}
                <Link href={link.href} className="font-medium underline">
                  {link.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
