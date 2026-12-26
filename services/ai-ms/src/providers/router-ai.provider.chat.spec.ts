import { AIAbortedError, AIProviderError, type AIChatEvent } from '../common/ai-provider';
import { RouterAiProvider } from './router-ai.provider';

const enc = new TextEncoder();

/** Builds a fetch Response whose body streams the given raw SSE chunks. */
function sseResponse(chunks: string[], status = 200): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(status === 200 ? stream : null, { status });
}

function data(obj: unknown): string {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

async function collect(it: AsyncIterable<AIChatEvent>): Promise<AIChatEvent[]> {
  const out: AIChatEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('RouterAiProvider.chat', () => {
  const realFetch = global.fetch;
  const env = { ...process.env };

  beforeEach(() => {
    process.env.AI_ROUTER_URL = 'http://router.test/v1';
    process.env.AI_ROUTER_API_KEY = 'secret-key';
  });
  afterEach(() => {
    global.fetch = realFetch;
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  function provider(): RouterAiProvider {
    return new RouterAiProvider();
  }

  it('parses text deltas, usage and [DONE]; sends stream/tools/auth and maps messages', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      sseResponse([
        data({ choices: [{ delta: { content: 'Olá' } }] }),
        // a data line split across two network chunks
        'data: {"choices":[{"delta":{"content":", mun',
        'do"},"finish_reason":"stop"}]}\n\n',
        data({ usage: { prompt_tokens: 12, completion_tokens: 5 }, choices: [] }),
        'data: [DONE]\n\n',
      ]),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const events = await collect(
      provider().chat({
        model: 'm',
        maxTokens: 100,
        tools: [{ name: 't', description: 'd', parameters: { type: 'object' } }],
        messages: [
          { role: 'system', content: 's' },
          { role: 'user', content: 'u' },
          { role: 'assistant', content: null, toolCalls: [{ id: 'c1', name: 't', arguments: '{}' }] },
          { role: 'tool', toolCallId: 'c1', content: '{"ok":true}' },
        ],
      }),
    );

    expect(events).toEqual([
      { type: 'text_delta', delta: 'Olá' },
      { type: 'text_delta', delta: ', mundo' },
      { type: 'usage', promptTokens: 12, completionTokens: 5 },
      { type: 'done', finishReason: 'stop' },
    ]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://router.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-key');
    const body = JSON.parse(init.body as string);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.tool_choice).toBe('auto');
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: { name: 't', description: 'd', parameters: { type: 'object' } },
    });
    expect(body.messages[2]).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 't', arguments: '{}' } }],
    });
    expect(body.messages[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"ok":true}' });
  });

  it('accumulates fragmented tool_calls by index and emits them once complete', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse([
        data({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'get_x', arguments: '{"fr' } }] } }] }),
        data({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'om":"2026-11"}' } }] } }] }),
        data({ choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_b', function: { name: 'get_y', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] }),
        'data: [DONE]\n\n',
      ]),
    ) as unknown as typeof fetch;

    const events = await collect(provider().chat({ model: 'm', messages: [{ role: 'user', content: 'u' }] }));
    expect(events).toEqual([
      { type: 'tool_call', call: { id: 'call_a', name: 'get_x', arguments: '{"from":"2026-11"}' } },
      { type: 'tool_call', call: { id: 'call_b', name: 'get_y', arguments: '{}' } },
      { type: 'done', finishReason: 'tool_calls' },
    ]);
  });

  it('skips malformed data lines instead of failing the turn', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      sseResponse(['data: {not json}\n\n', data({ choices: [{ delta: { content: 'ok' } }] }), 'data: [DONE]\n\n']),
    ) as unknown as typeof fetch;
    const events = await collect(provider().chat({ model: 'm', messages: [{ role: 'user', content: 'u' }] }));
    expect(events[0]).toEqual({ type: 'text_delta', delta: 'ok' });
  });

  it('throws AIProviderError (without the response body) on non-2xx', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('SENSITIVE-UPSTREAM-BODY', { status: 503 }),
    ) as unknown as typeof fetch;
    const err = await collect(provider().chat({ model: 'm', messages: [{ role: 'user', content: 'u' }] })).catch((e) => e);
    expect(err).toBeInstanceOf(AIProviderError);
    expect(err.message).toContain('503');
    expect(err.message).not.toContain('SENSITIVE');
  });

  it('throws AIProviderError when the gateway is unreachable', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;
    const err = await collect(provider().chat({ model: 'm', messages: [{ role: 'user', content: 'u' }] })).catch((e) => e);
    expect(err).toBeInstanceOf(AIProviderError);
  });

  it('throws AIProviderError when not configured', async () => {
    delete process.env.AI_ROUTER_URL;
    const p = new RouterAiProvider();
    const err = await collect(p.chat({ model: 'm', messages: [{ role: 'user', content: 'u' }] })).catch((e) => e);
    expect(err).toBeInstanceOf(AIProviderError);
  });

  it('aborts via AbortSignal (propagated to fetch) and throws AIAbortedError', async () => {
    const controller = new AbortController();
    global.fetch = jest.fn().mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }) as unknown as typeof fetch;
    const pending = collect(provider().chat({ model: 'm', messages: [{ role: 'user', content: 'u' }], signal: controller.signal })).catch((e) => e);
    controller.abort();
    expect(await pending).toBeInstanceOf(AIAbortedError);
  });

  it('times out on inactivity and throws AIProviderError', async () => {
    process.env.AI_ROUTER_IDLE_TIMEOUT_MS = '30';
    global.fetch = jest.fn().mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }) as unknown as typeof fetch;
    const err = await collect(new RouterAiProvider().chat({ model: 'm', messages: [{ role: 'user', content: 'u' }] })).catch((e) => e);
    expect(err).toBeInstanceOf(AIProviderError);
    expect(err.message).toMatch(/não respondeu|inatividade/i);
  });
});
