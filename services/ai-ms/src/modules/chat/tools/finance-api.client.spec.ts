import { Logger } from '@nestjs/common';
import { AIAbortedError } from '../../../common/ai-provider';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';

describe('FinanceApiClient', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

  it('forwards the user bearer, serializes the query (skipping undefined) and parses JSON', async () => {
    const fetchMock = jest.fn().mockResolvedValue(json({ ok: 1 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const data = await new FinanceApiClient().get<{ ok: number }>('/transactions/summary', {
      bearer: 'user-jwt',
      query: { from: '2026-11', to: '2026-11', type: undefined, limit: 5 },
    });
    expect(data).toEqual({ ok: 1 });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/transactions/summary?');
    expect(url).toContain('from=2026-11');
    expect(url).toContain('limit=5');
    expect(url).not.toContain('type=');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer user-jwt');
    expect(init.method).toBe('GET');
  });

  it.each([
    [401, 'UNAUTHENTICATED'],
    [403, 'UNAUTHENTICATED'],
    [404, 'NOT_FOUND'],
    [400, 'VALIDATION'],
    [500, 'DATA_UNAVAILABLE'],
    [503, 'DATA_UNAVAILABLE'],
  ])('maps HTTP %i to %s', async (status, code) => {
    global.fetch = jest.fn().mockResolvedValue(json({ message: 'SENSITIVE' }, status)) as unknown as typeof fetch;
    const err = await new FinanceApiClient().get('/x', { bearer: 't' }).catch((e) => e);
    expect(err).toBeInstanceOf(FinanceApiError);
    expect(err.code).toBe(code);
    expect(err.message).not.toContain('SENSITIVE');
  });

  it('maps network failure to DATA_UNAVAILABLE', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;
    const err = await new FinanceApiClient().get('/x', { bearer: 't' }).catch((e) => e);
    expect(err.code).toBe('DATA_UNAVAILABLE');
  });

  it('propagates the AbortSignal and surfaces AIAbortedError', async () => {
    const controller = new AbortController();
    global.fetch = jest.fn().mockImplementation((_u: string, init: RequestInit) =>
      new Promise((_res, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('a', 'AbortError')))),
    ) as unknown as typeof fetch;
    const pending = new FinanceApiClient().get('/x', { bearer: 't', signal: controller.signal }).catch((e) => e);
    controller.abort();
    expect(await pending).toBeInstanceOf(AIAbortedError);
  });

  it('never logs the query string or the bearer', async () => {
    const logger = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    global.fetch = jest.fn().mockRejectedValue(new Error('down')) as unknown as typeof fetch;
    await new FinanceApiClient().get('/transactions', { bearer: 'SECRET-JWT', query: { search: 'MARCADOR' } }).catch(() => undefined);
    const logged = JSON.stringify(logger.mock.calls);
    expect(logged).not.toContain('SECRET-JWT');
    expect(logged).not.toContain('MARCADOR');
  });
});
