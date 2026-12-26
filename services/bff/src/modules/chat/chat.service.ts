import { Injectable, Logger } from '@nestjs/common';
import type {
  AssistantAction,
  AssistantSettings,
  ConversationDetail,
  ConversationSummary,
  SendMessageInput,
  UpdateAssistantSettingsInput,
} from '@finance/contracts';
import { AiApiClient } from '../../common/ai-api-client';

/** Subconjunto da resposta Express usado no pass-through SSE (facilita teste). */
export interface SseResponse {
  writeHead(status: number, headers: Record<string, string>): unknown;
  flushHeaders(): void;
  write(chunk: Uint8Array): boolean;
  end(): void;
  once(event: string, cb: () => void): unknown;
  on(event: string, cb: () => void): unknown;
  writableFinished: boolean;
  flush?: () => void;
}

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

/**
 * Proxy do chat para o ai-ms. Sem regra financeira: só repassa o token da sessão,
 * propaga o cancelamento e faz pipe dos bytes SSE sem alterá-los. Nunca loga o
 * conteúdo das mensagens.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(private readonly ai: AiApiClient) {}

  getSettings(token: string): Promise<AssistantSettings> {
    return this.ai.chatJson('GET', '/chat/settings', token);
  }

  /** Corpo (persona) repassado sem inspeção e nunca logado; validação fica no controller/ai-ms. */
  saveSettings(token: string, body: UpdateAssistantSettingsInput): Promise<AssistantSettings> {
    return this.ai.chatJson('PUT', '/chat/settings', token, body);
  }

  /** Confirmar/cancelar ação proposta pelo assistente. Só o id trafega; o ai-ms detém o conteúdo. */
  confirmAction(token: string, id: string): Promise<AssistantAction> {
    return this.ai.chatJson('POST', `/chat/actions/${id}/confirm`, token);
  }

  cancelAction(token: string, id: string): Promise<AssistantAction> {
    return this.ai.chatJson('POST', `/chat/actions/${id}/cancel`, token);
  }

  resetSettings(token: string): Promise<void> {
    return this.ai.chatJson('DELETE', '/chat/settings', token);
  }

  createConversation(token: string): Promise<ConversationSummary> {
    return this.ai.chatJson('POST', '/chat/conversations', token);
  }

  listConversations(token: string): Promise<ConversationSummary[]> {
    return this.ai.chatJson('GET', '/chat/conversations', token);
  }

  deleteConversation(token: string, id: string): Promise<void> {
    return this.ai.chatJson('DELETE', `/chat/conversations/${id}`, token);
  }

  getConversation(token: string, id: string): Promise<ConversationDetail> {
    return this.ai.chatJson('GET', `/chat/conversations/${id}`, token);
  }

  /**
   * Abre o turno no ai-ms e repassa o SSE. Erros pré-stream lançam UpstreamError ANTES
   * de qualquer head (o chamador responde JSON normal). Após o head 200, falhas apenas
   * encerram a resposta (o ai-ms já emite evento `error` quando consegue).
   */
  async streamMessage(
    token: string,
    conversationId: string,
    input: SendMessageInput,
    res: SseResponse,
  ): Promise<void> {
    const abort = new AbortController();
    // Cliente caiu antes de a resposta terminar => aborta o fetch ao ai-ms.
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });

    const upstream = await this.ai.chatStream(
      token,
      `/chat/conversations/${conversationId}/messages`,
      input,
      abort.signal,
    );

    res.writeHead(200, SSE_HEADERS);
    res.flushHeaders();

    try {
      for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
        if (!res.write(chunk)) {
          await new Promise<void>((resolve) => {
            res.once('drain', resolve);
            res.once('close', resolve);
          });
        }
        res.flush?.();
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        this.logger.warn(
          `stream do ai-ms interrompido: ${error instanceof Error ? error.name : 'erro'}`,
        );
      }
    } finally {
      abort.abort(); // libera a conexão upstream (no-op se já concluiu)
      res.end();
    }
  }
}
