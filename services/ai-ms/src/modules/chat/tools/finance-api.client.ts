import { Injectable, Logger } from '@nestjs/common';
import { outgoingTraceHeaders } from '@finance/observability';
import { AIAbortedError } from '../../../common/ai-provider';

export type FinanceApiErrorCode = 'UNAUTHENTICATED' | 'VALIDATION' | 'NOT_FOUND' | 'DATA_UNAVAILABLE';

/** Mensagem de validação do api (o mesmo texto que o formulário da UI mostraria). */
function validationMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const message = (body as { message?: unknown }).message;
  if (typeof message === 'string') return message;
  if (Array.isArray(message)) return message.filter((m) => typeof m === 'string').join('; ') || undefined;
  return undefined;
}

/** Falha ao consultar o api. A mensagem nunca carrega URL com query nem corpo de resposta. */
export class FinanceApiError extends Error {
  constructor(
    readonly code: FinanceApiErrorCode,
    readonly status?: number,
    /** Só em VALIDATION: motivo devolvido pelo api (para o assistente/usuário corrigirem). */
    readonly detail?: string,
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
 * Cliente ai-ms → api (leituras livres; escritas só via ações confirmadas — ver ChatActionsService). Repassa o Bearer do usuário: o `api` continua sendo a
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

  /** Escrita (criar). Usada SOMENTE pelo fluxo de ações; o corpo nunca é logado. */
  async post<T>(path: string, body: unknown, { bearer, signal }: FinanceApiRequest): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
          ...outgoingTraceHeaders(),
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      if (signal?.aborted) throw new AIAbortedError();
      this.logger.warn(`api unreachable POST ${path}`);
      throw new FinanceApiError('DATA_UNAVAILABLE');
    }

    if (res.status === 401 || res.status === 403) throw new FinanceApiError('UNAUTHENTICATED', res.status);
    if (res.status === 404) throw new FinanceApiError('NOT_FOUND', res.status);
    if (res.status === 400 || res.status === 422) {
      const detail = validationMessage(await res.json().catch(() => undefined));
      throw new FinanceApiError('VALIDATION', res.status, detail);
    }
    if (!res.ok) {
      this.logger.warn(`api error POST ${path} status=${res.status}`);
      throw new FinanceApiError('DATA_UNAVAILABLE', res.status);
    }
    try {
      return (await res.json()) as T;
    } catch {
      return undefined as T; // 201/204 sem corpo
    }
  }
}
