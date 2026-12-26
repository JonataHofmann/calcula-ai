import { z } from 'zod';
import {
  assistantActionSchema,
  chatErrorCodeSchema,
  chatStreamEventSchema,
  conversationDetailSchema,
  conversationSummarySchema,
  type AssistantAction,
  type ChatErrorCode,
  type ChatStreamEvent,
  type ConversationDetail,
  type ConversationSummary,
  type SendMessageInput,
} from '@finance/contracts';
import { ApiError, apiFetch } from '../../services/api-client';

const BFF_URL = process.env.NEXT_PUBLIC_BFF_URL ?? '/bff';

export type ChatApiErrorCode = ChatErrorCode | 'NOT_FOUND' | 'CONNECTION_LOST';

/** Erro tipado de antes/durante o stream; a UI mapeia `code` para texto em pt-BR. */
export class ChatApiError extends Error {
  constructor(
    public readonly code: ChatApiErrorCode,
    message: string,
    public readonly status?: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ChatApiError';
  }
}

export async function createConversation(): Promise<ConversationSummary> {
  const data = await apiFetch<unknown>('/chat/conversations', { method: 'POST' });
  return conversationSummarySchema.parse(data);
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const data = await apiFetch<unknown>('/chat/conversations');
  return z.array(conversationSummarySchema).parse(data);
}

export async function deleteConversation(id: string): Promise<void> {
  await apiFetch<void>(`/chat/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function getConversation(id: string): Promise<ConversationDetail> {
  const data = await apiFetch<unknown>(`/chat/conversations/${encodeURIComponent(id)}`);
  return conversationDetailSchema.parse(data);
}

/** Usuário confirmou a ação proposta pelo assistente (o servidor executa com o token dele). */
export async function confirmAssistantAction(id: string): Promise<AssistantAction> {
  const data = await apiFetch<unknown>(`/chat/actions/${encodeURIComponent(id)}/confirm`, { method: 'POST' });
  return assistantActionSchema.parse(data);
}

export async function cancelAssistantAction(id: string): Promise<AssistantAction> {
  const data = await apiFetch<unknown>(`/chat/actions/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  return assistantActionSchema.parse(data);
}

/** Converte falhas JSON de createConversation/getConversation em ChatApiError (401/404 etc.). */
export function toChatApiError(error: unknown): ChatApiError {
  if (error instanceof ChatApiError) return error;
  if (error instanceof ApiError) {
    return new ChatApiError(codeFromStatus(error.status), error.message, error.status);
  }
  return new ChatApiError('INTERNAL', error instanceof Error ? error.message : 'Erro inesperado');
}

function codeFromStatus(status: number): ChatApiErrorCode {
  if (status === 400) return 'VALIDATION';
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'TURN_IN_PROGRESS';
  if (status === 429) return 'RATE_LIMITED';
  return 'INTERNAL';
}

async function preStreamError(response: Response): Promise<ChatApiError> {
  let code = codeFromStatus(response.status);
  let message = `Request failed: ${response.status}`;
  const text = await response.text().catch(() => '');
  if (text) {
    try {
      const body = JSON.parse(text) as { code?: unknown; message?: unknown };
      if (typeof body.message === 'string') message = body.message;
      if (typeof body.code === 'string' && body.code !== 'NOT_FOUND') {
        const known = chatErrorCodeSchema.safeParse(body.code);
        if (known.success) code = known.data;
      }
    } catch {
      /* corpo não-JSON: mantém o código derivado do status */
    }
  }
  const retryAfter = Number(response.headers.get('Retry-After'));
  return new ChatApiError(
    code,
    message,
    response.status,
    Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : undefined,
  );
}

/** Interpreta um bloco SSE (linhas até a linha em branco). Retorna null para heartbeat/inválido. */
function parseSseBlock(block: string): ChatStreamEvent | null {
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue; // comentário/heartbeat
    if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
  }
  if (dataLines.length === 0) return null;
  try {
    const parsed = chatStreamEventSchema.safeParse(JSON.parse(dataLines.join('\n')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Envia a mensagem e entrega os eventos SSE do turno. Streaming via fetch+ReadableStream é a
 * exceção documentada à regra de `apiFetch` (POST não funciona com EventSource). Erros pré-stream
 * (400/401/404/409/429) viram ChatApiError; abortar via `signal` encerra o iterável com AbortError.
 */
export async function* streamMessage(
  conversationId: string,
  input: SendMessageInput,
  options: { signal?: AbortSignal } = {},
): AsyncGenerator<ChatStreamEvent, void, undefined> {
  const response = await fetch(
    `${BFF_URL}/chat/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(input),
      credentials: 'include',
      signal: options.signal,
    },
  );

  if (!response.ok) throw await preStreamError(response);
  if (!response.body) throw new ChatApiError('CONNECTION_LOST', 'Resposta sem corpo');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const event = parseSseBlock(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
        if (event) yield event;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const event = parseSseBlock(buffer);
      if (event) yield event;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}
