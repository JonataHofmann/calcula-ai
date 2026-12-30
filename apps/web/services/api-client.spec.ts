import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch } from './api-client';

afterEach(() => vi.unstubAllGlobals());

function stub(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

describe('apiFetch error code', () => {
  it('reads code from the BFF-wrapped upstream body', async () => {
    stub(422, {
      statusCode: 422,
      error: 'Unprocessable Entity',
      message: 'x',
      upstream: { status: 422, body: { code: 'pluggy_invalid_credentials', message: 'x' } },
    });
    const err = (await apiFetch('/x').catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('pluggy_invalid_credentials');
  });

  it('falls back to a top-level code', async () => {
    stub(409, { code: 'pluggy_run_in_progress' });
    const err = (await apiFetch('/x').catch((e) => e)) as ApiError;
    expect(err.code).toBe('pluggy_run_in_progress');
  });
});
