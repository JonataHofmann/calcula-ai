import { Injectable, Logger } from '@nestjs/common';
import {
  AIAbortedError,
  AIProviderError,
  type AIChatEvent,
  type AIChatInput,
  type AIChatMessage,
  type AIChatProvider,
  type AIGenerateInput,
  type AIGenerateOutput,
  type AIProvider,
  type AIStreamChunk,
  type AIToolCall,
} from '../common/ai-provider';

import type { AIUsageMetrics } from '@finance/observability';

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * AIProvider backed by the 9Router / AI Gateway (OpenAI-compatible chat
 * completions). Reads AI_ROUTER_URL + AI_ROUTER_API_KEY from the environment.
 * Never logs message content, only model/usage metadata.
 */
const PROVIDER = '9router';

@Injectable()
export class RouterAiProvider implements AIProvider, AIChatProvider {
  private readonly logger = new Logger(RouterAiProvider.name);
  private readonly base = process.env.AI_ROUTER_URL ?? '';
  private readonly apiKey = process.env.AI_ROUTER_API_KEY ?? '';
  // Sem timeout, um gateway travado (ou que devolve SSE aberto ignorando stream:false)
  // deixa a requisição pendurada pra sempre — a UI fica presa em "Analisando com a IA".
  private readonly timeoutMs = Number(process.env.AI_ROUTER_TIMEOUT_MS ?? 180000);

  async generate(input: AIGenerateInput): Promise<AIGenerateOutput> {
    if (!this.base || !this.apiKey) {
      throw new Error('AI_ROUTER_URL / AI_ROUTER_API_KEY not configured');
    }

    const started = Date.now();
    const controller = new AbortController();
    // O timer cobre fetch + leitura do corpo: se o gateway devolver um SSE aberto
    // (ignorando stream:false), res.json() esperaria o corpo fechar pra sempre.
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: input.model,
          messages: input.messages,
          max_tokens: input.maxTokens,
          temperature: input.temperature,
          // The gateway streams (SSE) by default; force a single JSON body so
          // res.json() below can parse it.
          stream: false,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        this.logger.error(`AI router error ${res.status}: ${body.slice(0, 200)}`);
        throw new Error(`AI router request failed with status ${res.status}`);
      }

      const data = (await res.json()) as ChatCompletionResponse;
      const content = data.choices?.[0]?.message?.content ?? '';
      const model = data.model ?? input.model;
      const promptTokens = data.usage?.prompt_tokens ?? 0;
      const completionTokens = data.usage?.completion_tokens ?? 0;

      // Structured AI usage metrics (model/tokens/latency) — never the message content.
      const metrics: AIUsageMetrics = {
        provider: PROVIDER,
        model,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        latencyMs: Date.now() - started,
      };
      this.logger.log(`AI usage ${JSON.stringify(metrics)}`);

      return { content, model, promptTokens, completionTokens };
    } catch (cause) {
      if (controller.signal.aborted) {
        throw new Error(
          `AI router (${this.base}) não respondeu em ${this.timeoutMs}ms (model=${input.model})`,
        );
      }
      if (cause instanceof Error && cause.message.startsWith('AI router request failed')) {
        throw cause;
      }
      throw new Error(
        `Falha de rede ao contatar o AI router (${this.base}): ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
    } finally {
      clearTimeout(timer);
    }
  }


  /**
   * Chat com streaming (SSE) e tool calling via 9Router (OpenAI-compatible). Emite
   * `text_delta` à medida que chega; `tool_call`s só quando completos (argumentos
   * fragmentados são acumulados por índice); `usage` e `done` ao fim. Cancelável por
   * `input.signal`; falha por inatividade (`AI_ROUTER_IDLE_TIMEOUT_MS`, padrão 60 s).
   * Nunca loga conteúdo — só `AIUsageMetrics`.
   */
  async *chat(input: AIChatInput): AsyncIterable<AIChatEvent> {
    const base = process.env.AI_ROUTER_URL ?? this.base;
    const apiKey = process.env.AI_ROUTER_API_KEY ?? this.apiKey;
    if (!base || !apiKey) {
      throw new AIProviderError('MODEL_UNAVAILABLE', 'AI_ROUTER_URL / AI_ROUTER_API_KEY not configured');
    }
    const idleMs = Number(process.env.AI_ROUTER_IDLE_TIMEOUT_MS ?? 60000);
    const started = Date.now();

    const controller = new AbortController();
    let idleTimedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const armIdle = (): void => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        idleTimedOut = true;
        controller.abort();
      }, idleMs);
    };
    const onCallerAbort = (): void => controller.abort();
    if (input.signal) {
      if (input.signal.aborted) throw new AIAbortedError();
      input.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
    const toError = (cause: unknown): Error => {
      if (input.signal?.aborted) return new AIAbortedError();
      if (idleTimedOut) {
        return new AIProviderError(
          'MODEL_UNAVAILABLE',
          `AI router não respondeu em ${idleMs}ms de inatividade (model=${input.model})`,
        );
      }
      if (cause instanceof AIProviderError) return cause;
      return new AIProviderError(
        'MODEL_UNAVAILABLE',
        `Falha de rede ao contatar o AI router: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    };

    armIdle();
    try {
      let res: Response;
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: input.model,
            messages: input.messages.map(toWireMessage),
            ...(input.tools?.length
              ? {
                  tools: input.tools.map((t) => ({
                    type: 'function',
                    function: { name: t.name, description: t.description, parameters: t.parameters },
                  })),
                  tool_choice: 'auto',
                }
              : {}),
            max_tokens: input.maxTokens,
            temperature: input.temperature,
            stream: true,
            stream_options: { include_usage: true },
          }),
          signal: controller.signal,
        });
      } catch (cause) {
        throw toError(cause);
      }

      if (!res.ok || !res.body) {
        // Nunca incluir o corpo da resposta (pode ecoar o prompt / dados do usuário).
        this.logger.error(`AI router chat error status=${res.status}`);
        throw new AIProviderError('MODEL_UNAVAILABLE', `AI router request failed with status ${res.status}`);
      }

      const decoder = new TextDecoder();
      const pendingCalls = new Map<number, { id: string; name: string; arguments: string }>();
      let buffer = '';
      let finishReason: string | null = null;
      let usage: { promptTokens: number; completionTokens: number } | null = null;

      const handleData = (raw: string): AIChatEvent[] => {
        if (raw === '[DONE]') {
          return [];
        }
        let chunk: ChatStreamChunk;
        try {
          chunk = JSON.parse(raw) as ChatStreamChunk;
        } catch {
          return []; // linha malformada: ignora, não derruba o turno
        }
        const out: AIChatEvent[] = [];
        if (chunk.usage) {
          usage = {
            promptTokens: chunk.usage.prompt_tokens ?? 0,
            completionTokens: chunk.usage.completion_tokens ?? 0,
          };
        }
        const choice = chunk.choices?.[0];
        if (choice?.delta?.content) out.push({ type: 'text_delta', delta: choice.delta.content });
        for (const tc of choice?.delta?.tool_calls ?? []) {
          const cur = pendingCalls.get(tc.index) ?? { id: '', name: '', arguments: '' };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name = tc.function.name;
          if (tc.function?.arguments) cur.arguments += tc.function.arguments;
          pendingCalls.set(tc.index, cur);
        }
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        return out;
      };

      try {
        for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
          armIdle();
          buffer += decoder.decode(part, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).replace(/\r$/, '');
            buffer = buffer.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            for (const ev of handleData(line.slice(5).trim())) yield ev;
          }
        }
        const tail = buffer.trim();
        if (tail.startsWith('data:')) for (const ev of handleData(tail.slice(5).trim())) yield ev;
      } catch (cause) {
        throw toError(cause);
      }

      const calls: AIToolCall[] = [...pendingCalls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, c]) => ({ id: c.id, name: c.name, arguments: c.arguments || '{}' }));
      for (const call of calls) yield { type: 'tool_call', call };
      const u = usage as { promptTokens: number; completionTokens: number } | null;
      if (u) yield { type: 'usage', ...u };

      const metrics: AIUsageMetrics = {
        provider: PROVIDER,
        model: input.model,
        promptTokens: u?.promptTokens ?? 0,
        completionTokens: u?.completionTokens ?? 0,
        totalTokens: (u?.promptTokens ?? 0) + (u?.completionTokens ?? 0),
        latencyMs: Date.now() - started,
      };
      this.logger.log(`AI chat usage ${JSON.stringify({ ...metrics, toolCalls: calls.length })}`);
      yield { type: 'done', finishReason };
    } finally {
      if (idleTimer) clearTimeout(idleTimer);
      input.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  // eslint-disable-next-line require-yield
  async *stream(_input: AIGenerateInput): AsyncIterable<AIStreamChunk> {
    throw new Error('RouterAiProvider.stream not implemented');
  }
}

interface ChatStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Converte a mensagem interna para o formato OpenAI-compatible. */
function toWireMessage(m: AIChatMessage): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant') {
    return {
      role: 'assistant',
      content: m.content,
      ...(m.toolCalls?.length
        ? {
            tool_calls: m.toolCalls.map((c) => ({
              id: c.id,
              type: 'function',
              function: { name: c.name, arguments: c.arguments },
            })),
          }
        : {}),
    };
  }
  return { role: m.role, content: m.content };
}
