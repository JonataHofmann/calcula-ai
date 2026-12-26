'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AssistantAction } from '@finance/contracts';
import { newIdempotencyKey } from '../../services/api-client';
import {
  ChatApiError,
  streamMessage,
  toChatApiError,
  type ChatApiErrorCode,
} from './chat-api';
import { conversationsQueryKey } from './use-conversations';
import { conversationQueryKey } from './use-conversation';

export type ChatStreamStatus = 'idle' | 'streaming' | 'error';

export interface ChatStreamError {
  code: ChatApiErrorCode;
  message: string;
  retryAfterSeconds?: number;
}

const TOOL_LABELS: Record<string, string> = {
  list_transactions: 'consultando suas transações…',
  get_spending_summary: 'analisando seus gastos…',
  get_forecast: 'consultando compromissos futuros…',
  compare_periods: 'comparando períodos…',
  simulate_plan: 'montando seu plano…',
  list_categories: 'consultando suas categorias…',
  get_card_overview: 'consultando seus cartões…',
  get_account_overview: 'consultando suas contas…',
  create_transaction: 'preparando o lançamento…',
  create_category: 'preparando a categoria…',
  create_account: 'preparando a conta…',
  create_credit_card: 'preparando o cartão…',
};

export function toolLabel(tool: string): string {
  return TOOL_LABELS[tool] ?? 'consultando seus dados…';
}

function formatWait(seconds: number): string {
  if (seconds < 60) return `${seconds} segundo${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minuto${minutes === 1 ? '' : 's'}`;
}

/** Mensagem em pt-BR para cada código estável do contrato (a UI não exibe texto do servidor). */
export function chatErrorMessage(code: ChatApiErrorCode, retryAfterSeconds?: number): string {
  switch (code) {
    case 'RATE_LIMITED':
      return retryAfterSeconds
        ? `Você enviou mensagens demais. Tente novamente em ${formatWait(retryAfterSeconds)}.`
        : 'Você enviou mensagens demais. Aguarde um instante e tente novamente.';
    case 'TURN_IN_PROGRESS':
      return 'Já existe uma resposta em andamento. Aguarde ela terminar e tente novamente.';
    case 'MODEL_UNAVAILABLE':
      return 'O assistente está indisponível no momento. Tente novamente em instantes.';
    case 'DATA_UNAVAILABLE':
      return 'Não consegui acessar seus dados agora. Tente novamente em instantes.';
    case 'UNAUTHENTICATED':
      return 'Sua sessão expirou. Redirecionando para o login…';
    case 'TOOL_LIMIT_REACHED':
      return 'A pergunta exigiu consultas demais. Tente uma pergunta mais específica.';
    case 'VALIDATION':
      return 'Mensagem inválida. Revise o texto (até 4000 caracteres) e tente novamente.';
    case 'NOT_FOUND':
      return 'Conversa não encontrada.';
    case 'CONNECTION_LOST':
      return 'A conexão foi interrompida antes do fim da resposta. Tente novamente.';
    default:
      return 'Algo deu errado ao responder. Tente novamente.';
  }
}

function toStreamError(error: ChatApiError): ChatStreamError {
  return {
    code: error.code,
    message: chatErrorMessage(error.code, error.retryAfterSeconds),
    retryAfterSeconds: error.retryAfterSeconds,
  };
}

interface PendingRequest {
  content: string;
  /** Fixo por tentativa lógica: o retry reenvia o MESMO id (dedup no servidor, FR-022). */
  clientMessageId: string;
  conversationId?: string;
  userMessageId?: string;
}

export interface UseChatStreamOptions {
  /** Garante a conversa (cria no 1º envio) e devolve seu id. */
  resolveConversationId: () => Promise<string>;
}

export function useChatStream({ resolveConversationId }: UseChatStreamOptions) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<ChatStreamStatus>('idle');
  const [text, setText] = useState('');
  const [activeTool, setActiveTool] = useState<string | null>(null);
  /** Ações propostas neste turno (cards) — antes de a mensagem do assistente ser gravada/recarregada. */
  const [actions, setActions] = useState<AssistantAction[]>([]);
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [error, setError] = useState<ChatStreamError | null>(null);

  const requestRef = useRef<PendingRequest | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resolveRef = useRef(resolveConversationId);
  resolveRef.current = resolveConversationId;

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback(async (): Promise<boolean> => {
    const request = requestRef.current;
    if (!request) return false;
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('streaming');
    setError(null);
    setText('');
    setActiveTool(null);
    setActions([]);

    let ended = false;
    let conversationId = request.conversationId;
    const finish = async () => {
      if (conversationId) {
        await queryClient.invalidateQueries({ queryKey: conversationQueryKey(conversationId) });
      }
      // Conversa nova, título gerado (titleUpdate) e updatedAt mudam a lista.
      await queryClient.invalidateQueries({ queryKey: conversationsQueryKey });
      requestRef.current = null;
      setPending(null);
      setText('');
      setActions([]);
      setActiveTool(null);
      setStatus('idle');
    };

    try {
      if (!conversationId) {
        try {
          conversationId = await resolveRef.current();
        } catch (err) {
          throw toChatApiError(err);
        }
        request.conversationId = conversationId;
      }
      const events = streamMessage(
        conversationId,
        { content: request.content, clientMessageId: request.clientMessageId },
        { signal: controller.signal },
      );
      for await (const event of events) {
        switch (event.type) {
          case 'message_start':
            request.userMessageId = event.userMessageId;
            setPending({ ...request });
            break;
          case 'text_delta':
            setActiveTool(null);
            setText((prev) => prev + event.delta);
            break;
          case 'tool_status':
            setActiveTool(event.status === 'start' ? event.tool : null);
            break;
          case 'action_proposal':
            setActions((prev) => [...prev.filter((a) => a.id !== event.action.id), event.action]);
            break;
          case 'message_end':
            ended = true;
            break;
          case 'error':
            throw new ChatApiError(event.code, event.message, undefined, event.retryAfterSeconds);
        }
      }
      if (!ended) throw new ChatApiError('CONNECTION_LOST', 'Stream encerrado sem message_end');
      await finish();
      return true;
    } catch (err) {
      if (controller.signal.aborted) {
        // "Parar": o servidor grava a resposta parcial como interrompida.
        await finish();
        return false;
      }
      setError(toStreamError(toChatApiError(err)));
      setActiveTool(null);
      setStatus('error');
      return false;
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [queryClient]);

  /** Resolve `true` quando o turno terminou (o chamador pode limpar o rascunho). */
  const send = useCallback(
    (content: string): Promise<boolean> => {
      const request: PendingRequest = { content, clientMessageId: newIdempotencyKey() };
      requestRef.current = request;
      setPending(request);
      return run();
    },
    [run],
  );

  /** Reenvia a última mensagem com o MESMO clientMessageId. */
  const retry = useCallback((): Promise<boolean> => run(), [run]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return {
    status,
    isStreaming: status === 'streaming',
    text,
    actions,
    toolLabel: activeTool ? toolLabel(activeTool) : null,
    pending,
    error,
    send,
    retry,
    stop,
  };
}
