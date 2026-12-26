import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatApiError, streamMessage } from './chat-api';

const CONV = '11111111-1111-4111-8111-111111111111';
const INPUT = { content: 'oi', clientMessageId: '22222222-2222-4222-8222-222222222222' };

function sseResponse(chunks: string[], init: ResponseInit = { status: 200 }) {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(body, init);
}

async function collect(iter: AsyncIterable<unknown>) {
  const out: unknown[] = [];
  for await (const e of iter) out.push(e);
  return out;
}

afterEach(() => vi.unstubAllGlobals());

describe('streamMessage', () => {
  it('parses SSE blocks split across chunks, ignoring heartbeats and invalid events', async () => {
    const start = {
      type: 'message_start',
      conversationId: CONV,
      userMessageId: CONV,
      assistantMessageId: CONV,
      duplicate: false,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        sseResponse([
          `event: message_start\ndata: ${JSON.stringify(start).slice(0, 20)}`,
          `${JSON.stringify(start).slice(20)}\n\n: ping\n\n`,
          'event: text_delta\r\ndata: {"type":"text_delta","delta":"Olá"}\r\n\r\n',
          'data: {"type":"nope"}\n\n',
          'data: {"type":"message_end","status":"complete","titleUpdate":null}\n\n',
        ]),
      ),
    );
    const events = await collect(streamMessage(CONV, INPUT));
    expect(events).toEqual([
      start,
      { type: 'text_delta', delta: 'Olá' },
      { type: 'message_end', status: 'complete', titleUpdate: null },
    ]);
    const [, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
  });

  it('turns pre-stream errors into typed errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ code: 'RATE_LIMITED', message: 'x' }), {
          status: 429,
          headers: { 'Retry-After': '42' },
        }),
      ),
    );
    await expect(collect(streamMessage(CONV, INPUT))).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
      retryAfterSeconds: 42,
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })));
    await expect(collect(streamMessage(CONV, INPUT))).rejects.toBeInstanceOf(ChatApiError);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 409 })));
    await expect(collect(streamMessage(CONV, INPUT))).rejects.toMatchObject({
      code: 'TURN_IN_PROGRESS',
    });
  });
});
