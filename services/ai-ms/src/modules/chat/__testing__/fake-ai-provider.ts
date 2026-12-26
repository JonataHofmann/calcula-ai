import {
  AIAbortedError,
  type AIChatEvent,
  type AIChatInput,
  type AIChatProvider,
} from '../../../common/ai-provider';

/** Um passo do roteiro: eventos a emitir, uma função que os calcula, ou um erro a lançar. */
export type ScriptStep =
  | AIChatEvent[]
  | ((input: AIChatInput) => AIChatEvent[])
  | Error;

/**
 * AIChatProvider determinístico para testes: cada chamada a `chat()` consome o próximo
 * passo do roteiro. Registra as entradas em `calls` e respeita o `AbortSignal`.
 */
export class FakeAIChatProvider implements AIChatProvider {
  readonly calls: AIChatInput[] = [];
  private index = 0;

  constructor(
    private readonly script: ScriptStep[],
    private readonly opts: { eventDelayMs?: number } = {},
  ) {}

  async *chat(input: AIChatInput): AsyncIterable<AIChatEvent> {
    this.calls.push(input);
    const step = this.script[this.index++];
    if (step === undefined) throw new Error('FakeAIChatProvider: roteiro esgotado');
    if (step instanceof Error) throw step;
    const events = typeof step === 'function' ? step(input) : step;
    for (const e of events) {
      if (input.signal?.aborted) throw new AIAbortedError();
      if (this.opts.eventDelayMs) await new Promise((r) => setTimeout(r, this.opts.eventDelayMs));
      if (input.signal?.aborted) throw new AIAbortedError();
      yield e;
    }
  }
}

/** Atalhos para montar roteiros legíveis. */
export const text = (delta: string): AIChatEvent => ({ type: 'text_delta', delta });
export const toolCall = (name: string, args: unknown, id = `call_${name}`): AIChatEvent => ({
  type: 'tool_call',
  call: { id, name, arguments: JSON.stringify(args) },
});
export const usage = (promptTokens = 10, completionTokens = 5): AIChatEvent => ({
  type: 'usage',
  promptTokens,
  completionTokens,
});
export const done = (finishReason: string | null = 'stop'): AIChatEvent => ({ type: 'done', finishReason });
