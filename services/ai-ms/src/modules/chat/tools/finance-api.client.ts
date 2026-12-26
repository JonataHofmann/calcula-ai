import { Injectable, Logger } from '@nestjs/common';
import { outgoingTraceHeaders } from '@finance/observability';
import { AIAbortedError } from '../../../common/ai-provider';

export type FinanceApiErrorCode = 'UNAUTHENTICATED' | 'VALIDATION' | 'NOT_FOUND' | 'DATA_UNAVAILABLE';

/** Falha ao consultar o api. A mensagem nunca carrega URL com query nem corpo de resposta. */
export class FinanceApiError extends Error {
  constructor(
    readonly code: FinanceApiErrorCode,
    readonly status?: number,
  ) {
    super(`api ${code}${status ? ` (${status})` : ''}`);
    this.name = 'FinanceApiError';
  }
}

export interface FinanceApiRequest {
  /** JWT do PRÓPRIO usuário (o mesmo que o BFF repassou ao ai-ms). */
  bearer: string;
  signal?: AbortSignal;
  query?: Record<string, string | number | boolean | undefined>;
}

/**
 * Cliente somente-leitura ai-ms → api. Repassa o Bearer do usuário: o `api` continua sendo a
 * única fronteira que aplica o escopo por usuário (defesa em profundidade).
 */
@Injectable()
export class FinanceApiClient {
  private readonly logger = new Logger(FinanceApiClient.name);
  private readonly base = process.env.API_URL ?? 'http://localhost:3031';

  async get<T>(path: string, { bearer, signal, query }: FinanceApiRequest): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) qs.set(k, String(v));
    const url = `${this.base}${path}${qs.size ? `?${qs.toString()}` : ''}`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${bearer}`, ...outgoingTraceHeaders() },
        signal,
      });
    } catch {
      if (signal?.aborted) throw new AIAbortedError();
      // Só o path (sem query) é logado: a query pode conter filtros do usuário.
      this.logger.warn(`api unreachable GET ${path}`);
      throw new FinanceApiError('DATA_UNAVAILABLE');
    }

    if (res.status === 401 || res.status === 403) throw new FinanceApiError('UNAUTHENTICATED', res.status);
    if (res.status === 404) throw new FinanceApiError('NOT_FOUND', res.status);
    if (res.status === 400 || res.status === 422) throw new FinanceApiError('VALIDATION', res.status);
    if (!res.ok) {
      this.logger.warn(`api error GET ${path} status=${res.status}`);
      throw new FinanceApiError('DATA_UNAVAILABLE', res.status);
    }
    try {
      return (await res.json()) as T;
    } catch {
      throw new FinanceApiError('DATA_UNAVAILABLE', res.status);
    }
  }
}
