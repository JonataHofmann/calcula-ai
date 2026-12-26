export interface AIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface AIGenerateInput {
  messages: AIMessage[];
  model: string;
  maxTokens?: number;
  temperature?: number;
}

export interface AIGenerateOutput {
  content: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
}

export interface AIStreamChunk {
  delta: string;
  done: boolean;
}

export interface AIProvider {
  generate(input: AIGenerateInput): Promise<AIGenerateOutput>;
  stream(input: AIGenerateInput): AsyncIterable<AIStreamChunk>;
}

// ── Chat com streaming e tool calling (feature 010) ──────────────────────────────

/** Descrição de uma tool para o modelo (`parameters` = JSON Schema). */
export interface AIToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** Chamada de tool pedida pelo modelo (`arguments` = string JSON, validada pelo chamador). */
export interface AIToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type AIChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: AIToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface AIChatInput {
  model: string;
  messages: AIChatMessage[];
  tools?: AIToolSpec[];
  maxTokens?: number;
  temperature?: number;
  /** Cancela a chamada ao gateway (cliente desconectou / usuário parou). */
  signal?: AbortSignal;
}

export type AIChatEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_call'; call: AIToolCall }
  | { type: 'usage'; promptTokens: number; completionTokens: number }
  | { type: 'done'; finishReason: string | null };

/** Falha do provider de chat (gateway fora, HTTP != 2xx, sem resposta no prazo). */
export class AIProviderError extends Error {
  constructor(
    readonly code: 'MODEL_UNAVAILABLE',
    message: string,
  ) {
    super(message);
    this.name = 'AIProviderError';
  }
}

/** A chamada foi cancelada pelo chamador via `AbortSignal`. */
export class AIAbortedError extends Error {
  constructor() {
    super('AI chat call aborted');
    this.name = 'AIAbortedError';
  }
}

/**
 * Provider de chat com streaming (SSE) e tool calling. Interface separada de
 * `AIProvider` para não afetar a extração de fatura (`generate`).
 */
export interface AIChatProvider {
  chat(input: AIChatInput): AsyncIterable<AIChatEvent>;
}
