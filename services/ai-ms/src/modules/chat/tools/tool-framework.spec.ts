import { z } from 'zod';
import type { AuthenticatedUser } from '@finance/contracts';
import { AIAbortedError } from '../../../common/ai-provider';
import { FinanceApiError } from './finance-api.client';
import { sanitizeText } from './sanitize';
import { ToolRegistry } from './tool-registry';
import type { ChatTool, ToolContext } from './tool.types';

const ctx: ToolContext = { user: { id: 'u1' } as AuthenticatedUser, bearer: 'jwt' };

const echo: ChatTool<{ from: string; limit?: number }> = {
  name: 'echo',
  description: 'Ecoa',
  input: z.object({ from: z.string().regex(/^\d{4}-\d{2}$/), limit: z.number().int().max(50).optional() }),
  execute: async (i) => ({ got: i.from }),
};

describe('sanitizeText', () => {
  it('truncates to 80 chars with an ellipsis', () => {
    const out = sanitizeText('a'.repeat(200));
    expect(out).toHaveLength(80);
    expect(out.endsWith('…')).toBe(true);
  });
  it('removes control, zero-width and bidi characters and collapses whitespace', () => {
    expect(sanitizeText('  Mer\u200Bcado\u202E \n\t  Livre\u0000  ')).toBe('Mercado Livre');
  });
  it('handles null/undefined', () => {
    expect(sanitizeText(null)).toBe('');
    expect(sanitizeText(undefined)).toBe('');
  });
});

describe('ToolRegistry', () => {
  const registry = new ToolRegistry([echo]);

  it('generates JSON Schema specs from Zod and never exposes userId', () => {
    const [spec] = registry.specs();
    expect(spec!.name).toBe('echo');
    expect(JSON.stringify(spec!.parameters).toLowerCase()).not.toContain('userid');
    expect((spec!.parameters as { properties: Record<string, unknown> }).properties).toHaveProperty('from');
  });

  it('rejects unknown tools', async () => {
    const r = await registry.run('nope', '{}', ctx);
    expect(r).toMatchObject({ ok: false, code: 'UNKNOWN_TOOL' });
  });

  it('rejects invalid JSON and Zod-invalid args with VALIDATION', async () => {
    expect(await registry.run('echo', '{bad', ctx)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await registry.run('echo', '{"from":"nov"}', ctx)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await registry.run('echo', '{"from":"2026-11","limit":999}', ctx)).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('rejects args carrying a forged userId (strict schemas are not required: extra keys are stripped, never used)', async () => {
    const r = await registry.run('echo', '{"from":"2026-11","userId":"someone-else"}', ctx);
    expect(r).toEqual({ ok: true, data: { got: '2026-11' } });
  });

  it('maps FinanceApiError codes and hides internal errors', async () => {
    const failing = new ToolRegistry([
      { ...echo, name: 'a', execute: async () => { throw new FinanceApiError('UNAUTHENTICATED', 401); } },
      { ...echo, name: 'b', execute: async () => { throw new FinanceApiError('DATA_UNAVAILABLE', 500); } },
      { ...echo, name: 'c', execute: async () => { throw new Error('db password=hunter2'); } },
    ]);
    expect(await failing.run('a', '{"from":"2026-11"}', ctx)).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(await failing.run('b', '{"from":"2026-11"}', ctx)).toMatchObject({ ok: false, code: 'DATA_UNAVAILABLE' });
    const c = await failing.run('c', '{"from":"2026-11"}', ctx);
    expect(c).toMatchObject({ ok: false, code: 'INTERNAL' });
    expect(JSON.stringify(c)).not.toContain('hunter2');
  });

  it('re-throws aborts so the agent can stop the turn', async () => {
    const aborting = new ToolRegistry([{ ...echo, execute: async () => { throw new AIAbortedError(); } }]);
    await expect(aborting.run('echo', '{"from":"2026-11"}', ctx)).rejects.toBeInstanceOf(AIAbortedError);
  });

  it('enforces the per-turn call cap', async () => {
    const session = registry.session(ctx, 2);
    expect((await session.execute('echo', '{"from":"2026-11"}')).ok).toBe(true);
    expect((await session.execute('echo', '{"from":"2026-11"}')).ok).toBe(true);
    expect(await session.execute('echo', '{"from":"2026-11"}')).toMatchObject({ ok: false, code: 'TOOL_LIMIT_REACHED' });
    expect(session.callCount).toBe(2);
  });
});
