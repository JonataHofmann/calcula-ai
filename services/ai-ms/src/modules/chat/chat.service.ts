import { HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { AssistantSettings, AuthenticatedUser, ChatErrorCode, ChatStreamEvent, ConversationDetail, ConversationSummary, MessageStatus, SendMessageInput } from '@finance/contracts';
import { AIAbortedError, AIProviderError } from '../../common/ai-provider';
import { AgentState, ChatTurnError, FinanceAgent } from './agent/finance-agent';
import { ConversationsService, type TurnStart } from './conversations/conversations.service';
import { CHAT_MODEL } from './prompts/finance-agent.prompt';
import { AssistantSettingsService } from './settings/assistant-settings.service';
import { RateLimitService } from './rate-limit/rate-limit.service';

/** Mensagens exibidas ao usuário por código de erro (pt-BR). */
const ERROR_MESSAGES: Record<ChatErrorCode, string> = {
  VALIDATION: 'Mensagem inválida.',
  RATE_LIMITED: 'Você enviou muitas mensagens em pouco tempo. Aguarde um instante e tente novamente.',
  TURN_IN_PROGRESS: 'Já existe uma resposta em andamento. Aguarde ela terminar.',
  MODEL_UNAVAILABLE: 'O assistente está indisponível no momento. Tente novamente em instantes.',
  DATA_UNAVAILABLE: 'Não consegui acessar seus dados agora. Tente novamente em instantes.',
  UNAUTHENTICATED: 'Sua sessão expirou. Entre novamente para continuar.',
  TOOL_LIMIT_REACHED: 'A consulta ficou complexa demais. Tente reformular a pergunta de forma mais específica.',
  INTERNAL: 'Algo deu errado ao responder. Tente novamente.',
};

/** Turno validado e com a trava de concorrência adquirida; `execute` SEMPRE a libera. */
export interface PreparedTurn {
  userId: string;
  conversationId: string;
  content: string;
  start: TurnStart;
}


@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly conversations: ConversationsService,
    private readonly rateLimit: RateLimitService,
    @Inject(FinanceAgent) private readonly agent: FinanceAgent,
    @Optional() private readonly settings?: AssistantSettingsService,
  ) {}

  getSettings(user: AuthenticatedUser): Promise<AssistantSettings> {
    return (this.settings as AssistantSettingsService).get(user.id);
  }

  async saveSettings(user: AuthenticatedUser, persona?: string, model?: string): Promise<AssistantSettings> {
    const settings = this.settings as AssistantSettingsService;
    // Modelo primeiro: se estiver fora da allowlist (400), nada é gravado.
    if (model !== undefined) await settings.setModel(user.id, model);
    if (persona !== undefined) return settings.set(user.id, persona);
    return settings.get(user.id);
  }

  resetSettings(user: AuthenticatedUser): Promise<AssistantSettings> {
    return (this.settings as AssistantSettingsService).reset(user.id);
  }

  createConversation(user: AuthenticatedUser): Promise<ConversationSummary> {
    return this.conversations.create(user.id);
  }

  listConversations(user: AuthenticatedUser): Promise<ConversationSummary[]> {
    return this.conversations.list(user.id);
  }

  async deleteConversation(user: AuthenticatedUser, id: string): Promise<void> {
    const deleted = await this.conversations.deleteForUser(user.id, id);
    if (!deleted) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversa não encontrada' });
  }

  async getConversation(user: AuthenticatedUser, id: string): Promise<ConversationDetail> {
    const detail = await this.conversations.getDetail(user.id, id);
    if (!detail) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversa não encontrada' });
    return detail;
  }

  /**
   * Pré-stream: confere dono da conversa (404), limites (429) e turno concorrente (409) e grava
   * a mensagem do usuário. Erros aqui viram HTTP normal; depois do head 200 só eventos SSE.
   */
  async prepareTurn(user: AuthenticatedUser, conversationId: string, input: SendMessageInput): Promise<PreparedTurn> {
    const conv = await this.conversations.findForUser(user.id, conversationId);
    if (!conv) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Conversa não encontrada' });

    const acquired = this.rateLimit.acquireTurn(user.id);
    if (!acquired.ok) {
      if (acquired.reason === 'TURN_IN_PROGRESS') {
        throw new HttpException({ code: 'TURN_IN_PROGRESS', message: ERROR_MESSAGES.TURN_IN_PROGRESS }, HttpStatus.CONFLICT);
      }
      throw new HttpException(
        { code: 'RATE_LIMITED', message: ERROR_MESSAGES.RATE_LIMITED, retryAfterSeconds: acquired.retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    try {
      const start = await this.conversations.beginTurn(conv, input.clientMessageId, input.content);
      return { userId: user.id, conversationId, content: input.content, start };
    } catch (error) {
      this.rateLimit.releaseTurn(user.id);
      throw error;
    }
  }

  /**
   * Executa o turno emitindo eventos SSE. Sempre persiste a resposta do assistente (mesmo se o
   * cliente desconectar: `interrupted`) e libera a trava. Nunca loga conteúdo.
   */
  async executeTurn(
    prepared: PreparedTurn,
    user: AuthenticatedUser,
    bearer: string,
    signal: AbortSignal,
    emit: (event: ChatStreamEvent) => void,
  ): Promise<void> {
    const { start, conversationId } = prepared;
    const started = Date.now();
    const state = new AgentState();
    let status: MessageStatus = 'complete';
    let errorCode: ChatErrorCode | null = null;
    let model = CHAT_MODEL;

    try {
      emit({
        type: 'message_start',
        conversationId,
        userMessageId: start.userMessage.id,
        assistantMessageId: start.kind === 'replay' ? start.assistantMessage.id : start.assistantMessageId,
        duplicate: start.kind !== 'new',
      });

      if (start.kind === 'replay') {
        emit({ type: 'text_delta', delta: start.assistantMessage.content });
        emit({ type: 'message_end', status: 'complete', titleUpdate: null });
        return;
      }

      try {
        const history = await this.conversations.historyForModel(conversationId);
        // Persona do usuário a cada turno; falha de leitura nunca derruba o turno (cai no padrão).
        const persona = (await this.settings?.personaForPrompt(user.id)) ?? null;
        model = (await this.settings?.modelForPrompt(user.id)) ?? CHAT_MODEL;
        await this.agent.run(
          { history: history as never, ctx: { user, bearer, signal }, model, persona },
          state,
          (e) => emit(e),
        );
      } catch (error) {
        if (error instanceof AIAbortedError || signal.aborted) {
          status = 'interrupted';
        } else {
          status = 'failed';
          errorCode = mapError(error);
          // Só a classe do erro — nunca mensagem/conteúdo (podem conter dados do usuário).
          this.logger.warn(`chat turn failed code=${errorCode} cause=${error instanceof Error ? error.name : 'unknown'}`);
        }
      }

      await this.conversations.saveAssistantMessage({
        id: start.assistantMessageId,
        conversationId,
        content: state.text,
        status,
        toolsUsed: state.toolsUsed,
        model,
        promptTokens: state.promptTokens || null,
        completionTokens: state.completionTokens || null,
        errorCode,
      });

      if (status === 'failed' && errorCode) {
        emit({ type: 'error', code: errorCode, message: ERROR_MESSAGES[errorCode] });
      } else {
        emit({ type: 'message_end', status, titleUpdate: start.kind === 'new' ? start.titleUpdate : null });
      }
    } finally {
      this.rateLimit.releaseTurn(prepared.userId);
      // Métricas de uso — sem payloads (FR-021).
      this.logger.log(
        `AI chat turn ${JSON.stringify({
          conversationId,
          model,
          status,
          promptTokens: state.promptTokens,
          completionTokens: state.completionTokens,
          toolCalls: state.toolCalls,
          iterations: state.iterations,
          latencyMs: Date.now() - started,
        })}`,
      );
    }
  }
}

function mapError(error: unknown): ChatErrorCode {
  if (error instanceof ChatTurnError) return error.code;
  if (error instanceof AIProviderError) return error.code;
  return 'INTERNAL';
}
