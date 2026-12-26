import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { AiApiClient } from '../../common/ai-api-client';
import { UpstreamError } from '../../common/upstream-error';
import { ChatService, type SseResponse } from './chat.service';

const TOKEN = 'user-jwt';
const CONV = '3f1c1f0e-8a3b-4c64-9d0a-0d9e2b1f7a11';
const INPUT = {
  content: 'SEGREDO-NAO-LOGAR quanto gastei?',
  clientMessageId: '9b2f4c1e-1111-4222-8333-444455556666',
};

class FakeRes extends EventEmitter implements SseResponse {
  head?: { status: number; headers: Record<string, string> };
  chunks: Buffer[] = [];
  ended = false;
  writableFinished = false;
  writeHead(status: number, headers: Record<string, string>) {
    this.head = { status, headers };
    return this;
  }
  flushHeaders() {}
  write(chunk: Uint8Array) {
    this.chunks.push(Buffer.from(chunk));
    return true;
  }
  end() {
    this.ended = true;
    this.writableFinished = true;
    this.emit('close');
  }
  get body() {
    return Buffer.concat(this.chunks);
  }
}

function sseBody(parts: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      parts.forEach((p) => c.enqueue(p));
      c.close();
    },
  });
}

describe('ChatService', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;
  let service: ChatService;
  let logSpy: jest.SpyInstance[];

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    service = new ChatService(new AiApiClient());
    logSpy = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
  });
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('repassa o Bearer da sessão ao criar/ler conversa', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: CONV }), { status: 201 }),
    );
    await service.createConversation(TOKEN);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/chat\/conversations$/);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);

    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    await service.getConversation(TOKEN, CONV);
    expect(String(fetchMock.mock.calls[1][0])).toMatch(
      new RegExp(`/chat/conversations/${CONV}$`),
    );
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('lista conversas repassando o Bearer da sessão', async () => {
    const list = [{ id: CONV, title: 'Nova conversa' }];
    fetchMock.mockResolvedValue(new Response(JSON.stringify(list), { status: 200 }));
    expect(await service.listConversations(TOKEN)).toEqual(list);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/chat\/conversations$/);
    expect(init.method).toBe('GET');
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('exclui conversa (DELETE, 204) e repassa 404 do ai-ms', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(service.deleteConversation(TOKEN, CONV)).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(new RegExp(`/chat/conversations/${CONV}$`));
    expect(init.method).toBe('DELETE');
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);

    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'x' }), { status: 404 }),
    );
    const err = await service.deleteConversation(TOKEN, CONV).then(() => undefined, (e: unknown) => e);
    expect((err as UpstreamError).getStatus()).toBe(404);
  });

  it('faz pass-through do SSE sem alterar bytes e com cabeçalhos corretos', async () => {
    // Bytes com UTF-8 multibyte partido entre chunks: não pode ser decodificado/recodificado.
    const full = Buffer.from(
      'event: text_delta\ndata: {"delta":"olá ✓"}\n\n: ping\n\n',
      'utf8',
    );
    const parts = [full.subarray(0, 30), full.subarray(30, 33), full.subarray(33)];
    fetchMock.mockResolvedValue(
      new Response(sseBody(parts), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    const res = new FakeRes();
    await service.streamMessage(TOKEN, CONV, INPUT, res);

    expect(res.body.equals(full)).toBe(true);
    expect(res.head?.status).toBe(200);
    expect(res.head?.headers).toMatchObject({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    expect(res.ended).toBe(true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(new RegExp(`/chat/conversations/${CONV}/messages$`));
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(init.body)).toEqual(INPUT);
  });

  it('aborta o fetch ao ai-ms quando o cliente desconecta', async () => {
    let upstreamSignal: AbortSignal | undefined;
    fetchMock.mockImplementation((_u: string, init: RequestInit) => {
      upstreamSignal = init.signal as AbortSignal;
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(Buffer.from('event: message_start\n\n'));
          init.signal?.addEventListener('abort', () =>
            c.error(new DOMException('aborted', 'AbortError')),
          );
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    });
    const res = new FakeRes();
    const done = service.streamMessage(TOKEN, CONV, INPUT, res);
    await new Promise((r) => setTimeout(r, 10));
    expect(upstreamSignal?.aborted).toBe(false);

    res.emit('close'); // cliente caiu antes de terminar
    await done;
    expect(upstreamSignal?.aborted).toBe(true);
    expect(res.ended).toBe(true);
  });

  it.each([
    [400, { code: 'VALIDATION', message: 'inválida' }, undefined],
    [404, { code: 'NOT_FOUND', message: 'não encontrada' }, undefined],
    [409, { code: 'TURN_IN_PROGRESS', message: 'em andamento' }, undefined],
    [429, { code: 'RATE_LIMITED', message: 'muitas' }, '30'],
  ])('repassa erro pré-stream %i com status/corpo e sem enviar head 200', async (status, body, retry) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: retry ? { 'Retry-After': retry } : {},
      }),
    );
    const res = new FakeRes();
    const err = await service
      .streamMessage(TOKEN, CONV, INPUT, res)
      .then(() => undefined, (e: unknown) => e);

    expect(err).toBeInstanceOf(UpstreamError);
    const up = err as UpstreamError;
    expect(up.getStatus()).toBe(status);
    expect(up.upstreamBody).toEqual(body);
    expect(up.retryAfter).toBe(retry);
    expect(res.head).toBeUndefined();
  });

  it('erro de rede vira 502', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    const err = await service
      .streamMessage(TOKEN, CONV, INPUT, new FakeRes())
      .then(() => undefined, (e: unknown) => e);
    expect((err as UpstreamError).getStatus()).toBe(502);
  });

  it('nunca loga o conteúdo da mensagem', async () => {
    fetchMock.mockResolvedValue(new Response(sseBody([Buffer.from('x')]), { status: 200 }));
    await service.streamMessage(TOKEN, CONV, INPUT, new FakeRes());
    fetchMock.mockResolvedValue(new Response('{"code":"X","message":"m"}', { status: 400 }));
    await service.streamMessage(TOKEN, CONV, INPUT, new FakeRes()).catch(() => undefined);
    const logged = JSON.stringify(logSpy.flatMap((s) => s.mock.calls));
    expect(logged).not.toContain('SEGREDO-NAO-LOGAR');
    expect(logged).not.toContain(TOKEN);
  });
});

describe('ChatService settings', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('proxies GET/PUT/DELETE /chat/settings with the session Bearer', async () => {
    const fetchMock = jest.fn().mockImplementation(async () => new Response('{}', { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const service = new ChatService(new AiApiClient());

    await service.getSettings(TOKEN);
    await service.saveSettings(TOKEN, { persona: 'SEGREDO-NAO-LOGAR' });
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
    await service.resetSettings(TOKEN);

    const calls = fetchMock.mock.calls;
    expect(calls.map((c) => c[1].method)).toEqual(['GET', 'PUT', 'DELETE']);
    calls.forEach((c) => {
      expect(String(c[0])).toMatch(/\/chat\/settings$/);
      expect(c[1].headers.Authorization).toBe(`Bearer ${TOKEN}`);
    });
    expect(JSON.parse(calls[1][1].body)).toEqual({ persona: 'SEGREDO-NAO-LOGAR' });
  });
});

describe('ChatService actions proxy', () => {
  it('confirm/cancel forward only the action id and the session token', async () => {
    const chatJson = jest.fn().mockResolvedValue({ id: 'a', status: 'confirmed' });
    const service = new ChatService({ chatJson } as unknown as AiApiClient);
    const id = '9b2f4c1e-1111-4222-8333-444455556666';
    await service.confirmAction(TOKEN, id);
    await service.cancelAction(TOKEN, id);
    expect(chatJson).toHaveBeenNthCalledWith(1, 'POST', `/chat/actions/${id}/confirm`, TOKEN);
    expect(chatJson).toHaveBeenNthCalledWith(2, 'POST', `/chat/actions/${id}/cancel`, TOKEN);
  });
});
