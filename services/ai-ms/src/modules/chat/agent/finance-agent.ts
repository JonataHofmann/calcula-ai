import { Logger } from '@nestjs/common';
import type { ChatErrorCode, ToolUsage } from '@finance/contracts';
import type { AIChatMessage, AIChatProvider, AIToolCall } from '../../../common/ai-provider';
import { buildSystemPrompt } from '../prompts/finance-agent.prompt';
import type { ToolRegistry } from '../tools/tool-registry';
import type { ToolContext } from '../tools/tool.types';
import { trimHistory } from './history';

/** Iterações modelo⇄tools por turno (research R8). */
export const MAX_AGENT_ITERATIONS = 5;
/** Limita a resposta do modelo (custo/latência previsíveis). */
const MAX_OUTPUT_TOKENS = 1500;

/** Falha de turno com código estável (mapeado para o evento SSE `error`). */
export class ChatTurnError extends Error {
  constructor(
    readonly code: ChatErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ChatTurnError';
  }
}

/** Eventos emitidos durante o turno (viram `text_delta`/`tool_status` no SSE). */
export type AgentEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_status'; tool: string; status: 'start' | 'done' | 'error' };

/**
 * Estado acumulado do turno. Vive FORA do agente para que o chamador consiga salvar o texto
 * parcial (status `interrupted`/`failed`) mesmo quando o turno termina por exceção.
 */
export class AgentState {
  text = '';
  toolsUsed: ToolUsage[] = [];
  promptTokens = 0;
  completionTokens = 0;
  toolCalls = 0;
  iterations = 0;
}

export interface AgentRunInput {
  /** Histórico em texto (user/assistant); a ÚLTIMA mensagem é a do usuário neste turno. */
  history: Array<Extract<AIChatMessage, { role: 'user' | 'assistant' }>>;
  ctx: ToolContext;
  model: string;
  now?: Date;
  /** Persona personalizada do usuário (null/ausente = padrão). Nunca logar. */
  persona?: string | null;
}

/**
 * Loop do agente: modelo → tool calls → modelo, até uma resposta final em texto. Tools são
 * somente leitura e o resultado entra como mensagem `tool` (DADO, nunca instrução). O prompt
 * de sistema NUNCA recebe conteúdo de tools/mensagens.
 */
export class FinanceAgent {
  private readonly logger = new Logger(FinanceAgent.name);

  constructor(
    private readonly provider: AIChatProvider,
    private readonly registry: ToolRegistry,
  ) {}

  async run(input: AgentRunInput, state: AgentState, onEvent: (e: AgentEvent) => void): Promise<void> {
    const session = this.registry.session(input.ctx);
    const tools = this.registry.specs();
    const messages: AIChatMessage[] = [
      { role: 'system', content: buildSystemPrompt(input.now, input.persona) },
      ...trimHistory(input.history),
    ];

    for (let iteration = 1; iteration <= MAX_AGENT_ITERATIONS; iteration++) {
      state.iterations = iteration;
      const calls: AIToolCall[] = [];
      let iterationText = '';

      for await (const ev of this.provider.chat({
        model: input.model,
        messages,
        tools,
        maxTokens: MAX_OUTPUT_TOKENS,
        temperature: 0.3,
        signal: input.ctx.signal,
      })) {
        if (ev.type === 'text_delta') {
          iterationText += ev.delta;
          state.text += ev.delta;
          onEvent({ type: 'text_delta', delta: ev.delta });
        } else if (ev.type === 'tool_call') {
          calls.push(ev.call);
        } else if (ev.type === 'usage') {
          state.promptTokens += ev.promptTokens;
          state.completionTokens += ev.completionTokens;
        }
      }

      if (calls.length === 0) return; // resposta final

      messages.push({ role: 'assistant', content: iterationText || null, toolCalls: calls });
      for (const call of calls) {
        onEvent({ type: 'tool_status', tool: call.name, status: 'start' });
        const started = Date.now();
        const result = await session.execute(call.name, call.arguments);
        state.toolCalls = session.callCount;
        state.toolsUsed.push({ name: call.name, ok: result.ok, durationMs: Date.now() - started });
        onEvent({ type: 'tool_status', tool: call.name, status: result.ok ? 'done' : 'error' });

        if (!result.ok && result.code === 'UNAUTHENTICATED') throw new ChatTurnError('UNAUTHENTICATED');
        // Resultado como DADO estruturado; nunca interpolado em instruções.
        messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: JSON.stringify({ kind: 'tool_result', tool: call.name, ...result }),
        });
      }
    }

    this.logger.warn(`agent reached max iterations (${MAX_AGENT_ITERATIONS})`);
    throw new ChatTurnError('TOOL_LIMIT_REACHED');
  }
}
