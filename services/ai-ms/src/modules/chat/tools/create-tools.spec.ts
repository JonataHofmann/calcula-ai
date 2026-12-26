import type { AuthenticatedUser } from '@finance/contracts';
import { normalizeMoney, formatBrl } from './action-format';
import { buildChatTools } from './index';
import type { FinanceApiClient } from './finance-api.client';
import { ToolRegistry } from './tool-registry';
import type { ToolContext } from './tool.types';

const ctx: ToolContext = { user: { id: 'u1' } as AuthenticatedUser, bearer: 'jwt' };
const CAT_EXP = '11111111-1111-4111-8111-111111111111';
const CAT_SUB = '22222222-2222-4222-8222-222222222222';
const CAT_INC = '33333333-3333-4333-8333-333333333333';
const ACC = '44444444-4444-4444-8444-444444444444';
const CARD = '55555555-5555-4555-8555-555555555555';

function setup() {
  const get = jest.fn(async (path: string) => {
    if (path === '/categories') {
      return {
        expense: [{ id: CAT_EXP, name: 'Mercado', type: 'expense', children: [{ id: CAT_SUB, name: 'Feira', type: 'expense', children: [] }] }],
        income: [{ id: CAT_INC, name: 'Salário', type: 'income', children: [] }],
      };
    }
    if (path === '/accounts') return [{ id: ACC, name: 'Nubank', bankId: 'nubank' }];
    if (path === '/cards') return [{ id: CARD, name: 'Visa Gold', lastDigits: '1234' }];
    throw new Error(`unexpected ${path}`);
  });
  const registry = new ToolRegistry(buildChatTools({ get } as unknown as FinanceApiClient));
  return { get, registry };
}
const prep = (r: ToolRegistry, name: string, args: unknown) => r.prepare(name, JSON.stringify(args), ctx);

describe('money helpers', () => {
  it('normalizes numbers and pt-BR strings via cents (no float)', () => {
    expect(normalizeMoney(12.5)).toBe('12.50');
    expect(normalizeMoney('1.500,00')).toBe('1500.00');
    expect(normalizeMoney('R$ 49,9')).toBe('49.90');
    expect(normalizeMoney('0.1')).toBe('0.10');
    expect(normalizeMoney('abc')).toBeNull();
    expect(normalizeMoney('1.234')).toBeNull();
    expect(formatBrl('1234567.80')).toBe('R$ 1.234.567,80');
  });
});

describe('write tools exposure', () => {
  it('are hidden from the model unless includeWrite, and never mention identity fields', () => {
    const { registry } = setup();
    const hidden = registry.specs().map((s) => s.name);
    expect(hidden.some((n) => n.startsWith('create_'))).toBe(false);
    const all = registry.specs({ includeWrite: true });
    expect(all.map((s) => s.name)).toEqual(expect.arrayContaining(['create_transaction', 'create_category', 'create_account', 'create_credit_card']));
    for (const s of all) {
      const json = JSON.stringify(s.parameters).toLowerCase();
      for (const forbidden of ['userid', 'user_id', 'email', 'token', 'bearer', 'authorization']) expect(json).not.toContain(forbidden);
    }
  });
  it('cannot be executed through run() (read path)', async () => {
    const { registry } = setup();
    expect(await registry.run('create_transaction', '{}', ctx)).toMatchObject({ ok: false, code: 'UNKNOWN_TOOL' });
  });
});

describe('create_transaction', () => {
  const base = { type: 'expense', description: 'Feira de sábado', amount: 49.9, categoryId: CAT_SUB, accountId: ACC, date: '2026-12-20' };

  it('prepares a single account expense with names resolved and the exact API body', async () => {
    const { registry } = setup();
    const r = await prep(registry, 'create_transaction', base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.prepared.title).toBe('Criar despesa');
    expect(r.prepared.request).toMatchObject({
      method: 'POST',
      path: '/transactions',
      body: { type: 'expense', recurrence: 'single', amount: '49.90', dueDate: '2026-12-20T00:00:00.000Z', categoryId: CAT_SUB, accountId: ACC },
    });
    const byLabel = Object.fromEntries(r.prepared.fields.map((f) => [f.label, f.value]));
    expect(byLabel).toMatchObject({ Valor: 'R$ 49,90', Categoria: 'Mercado > Feira', Conta: 'Nubank', Vencimento: '20/12/2026' });
    expect(JSON.stringify(r.prepared.request.body)).not.toContain('creditCardId":"');
  });

  it('card purchases carry purchaseDate and reject paid', async () => {
    const { registry } = setup();
    const r = await prep(registry, 'create_transaction', { ...base, accountId: undefined, creditCardId: CARD });
    expect(r.ok && r.prepared.request.body).toMatchObject({ creditCardId: CARD, purchaseDate: '2026-12-20T00:00:00.000Z' });
    const bad = await prep(registry, 'create_transaction', { ...base, accountId: undefined, creditCardId: CARD, paid: true });
    expect(bad).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('installments: per-parcel XOR total, with the split previewed', async () => {
    const { registry } = setup();
    const total = await prep(registry, 'create_transaction', { ...base, recurrence: 'installment', installmentCount: 3, amount: undefined, totalAmount: '100.00' });
    expect(total.ok && total.prepared.fields.find((f) => f.label === 'Parcelas')?.value).toBe('3x de ~R$ 33,34');
    expect(total.ok && total.prepared.request.body).toMatchObject({ recurrence: 'installment', installmentCount: 3, totalAmount: '100.00' });
    const both = await prep(registry, 'create_transaction', { ...base, recurrence: 'installment', installmentCount: 3, totalAmount: '100.00' });
    expect(both).toMatchObject({ ok: false, code: 'VALIDATION' });
    const none = await prep(registry, 'create_transaction', { ...base, recurrence: 'installment', amount: undefined });
    expect(none).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('missing required data yields a validation error that tells the model to ask the user', async () => {
    const { registry } = setup();
    const noOrigin = await prep(registry, 'create_transaction', { ...base, accountId: undefined });
    expect(noOrigin).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(!noOrigin.ok && noOrigin.message).toContain('pergunte ao usuário');
    const noAmount = await prep(registry, 'create_transaction', { ...base, amount: undefined });
    expect(!noAmount.ok && noAmount.message).toContain('valor obrigatório');
    const noCategory = await prep(registry, 'create_transaction', { ...base, categoryId: undefined });
    expect(!noCategory.ok && noCategory.message).toContain('categoryId');
  });

  it('rejects zero/invalid amounts, impossible dates and foreign ids', async () => {
    const { registry } = setup();
    expect(await prep(registry, 'create_transaction', { ...base, amount: 0 })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await prep(registry, 'create_transaction', { ...base, amount: 'muito' })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await prep(registry, 'create_transaction', { ...base, date: '2026-02-31' })).toMatchObject({ ok: false, code: 'VALIDATION' });
    const strangerCat = await prep(registry, 'create_transaction', { ...base, categoryId: '99999999-9999-4999-8999-999999999999' });
    expect(strangerCat).toMatchObject({ ok: false, code: 'VALIDATION' });
    const strangerAcc = await prep(registry, 'create_transaction', { ...base, accountId: '99999999-9999-4999-8999-999999999999' });
    expect(strangerAcc).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('category type must match the transaction type', async () => {
    const { registry } = setup();
    const r = await prep(registry, 'create_transaction', { ...base, categoryId: CAT_INC });
    expect(r).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(!r.ok && r.message).toContain('mesmo tipo');
    const income = await prep(registry, 'create_transaction', { ...base, type: 'income', categoryId: CAT_INC, description: 'Salário' });
    expect(income.ok && income.prepared.title).toBe('Criar receita');
  });

  it('forged identity args are dropped by validation', async () => {
    const { registry } = setup();
    const r = await prep(registry, 'create_transaction', { ...base, userId: 'other', bearer: 'x' });
    expect(r.ok && JSON.stringify(r.prepared.request.body)).not.toMatch(/other|"bearer"|userId/);
  });
});

describe('create_category / create_account / create_credit_card', () => {
  it('category: root and subcategory, defaults for icon/color, no duplicates', async () => {
    const { registry } = setup();
    const root = await prep(registry, 'create_category', { name: 'Pets', type: 'expense', icon: 'not-an-icon' });
    expect(root.ok && root.prepared.request).toMatchObject({ path: '/categories', body: { name: 'Pets', type: 'expense', icon: 'tag', color: 'primary' } });
    const sub = await prep(registry, 'create_category', { name: 'Ração', type: 'expense', parentCategoryId: CAT_EXP });
    expect(sub.ok && sub.prepared.request.path).toBe(`/categories/${CAT_EXP}/subcategories`);
    expect(sub.ok && sub.prepared.fields).toContainEqual({ label: 'Subcategoria de', value: 'Mercado' });
    expect(await prep(registry, 'create_category', { name: 'mercado', type: 'expense' })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await prep(registry, 'create_category', { name: 'X', type: 'income', parentCategoryId: CAT_EXP })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await prep(registry, 'create_category', { name: 'X' })).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('account: needs a valid bank', async () => {
    const { registry } = setup();
    const ok = await prep(registry, 'create_account', { name: 'Reserva', bankId: 'inter' });
    expect(ok.ok && ok.prepared.request).toMatchObject({ path: '/accounts', body: { name: 'Reserva', bankId: 'inter' } });
    expect(ok.ok && ok.prepared.fields).toContainEqual({ label: 'Banco', value: 'Inter' });
    expect(await prep(registry, 'create_account', { name: 'Reserva' })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await prep(registry, 'create_account', { name: 'Reserva', bankId: 'banco-inexistente' })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await prep(registry, 'create_account', { name: 'nubank', bankId: 'nubank' })).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('credit card: every field is required; limit as decimal string', async () => {
    const { registry } = setup();
    const card = { name: 'Black', lastDigits: '9876', closingDay: 25, dueDay: 5, limit: '5.000,00', brandId: 'mastercard' };
    const ok = await prep(registry, 'create_credit_card', card);
    expect(ok.ok && ok.prepared.request).toMatchObject({ path: '/cards', body: { ...card, limit: '5000.00' } });
    expect(ok.ok && ok.prepared.fields).toContainEqual({ label: 'Limite', value: 'R$ 5.000,00' });
    for (const missing of ['name', 'lastDigits', 'closingDay', 'dueDay', 'limit', 'brandId']) {
      expect(await prep(registry, 'create_credit_card', { ...card, [missing]: undefined })).toMatchObject({ ok: false, code: 'VALIDATION' });
    }
    expect(await prep(registry, 'create_credit_card', { ...card, lastDigits: '12' })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await prep(registry, 'create_credit_card', { ...card, dueDay: 32 })).toMatchObject({ ok: false, code: 'VALIDATION' });
  });
});

describe('ToolSession write limits', () => {
  it('rejects the same action twice in a turn and caps actions per turn', async () => {
    const { registry } = setup();
    const session = registry.session(ctx, 20);
    const args = JSON.stringify({ name: 'Pets', type: 'expense' });
    expect((await session.prepare('create_category', args)).ok).toBe(true);
    expect(await session.prepare('create_category', args)).toMatchObject({ ok: false, code: 'DUPLICATE_ACTION' });
    for (let i = 0; i < 4; i++) expect((await session.prepare('create_category', JSON.stringify({ name: `C${i}`, type: 'expense' }))).ok).toBe(true);
    expect(await session.prepare('create_category', JSON.stringify({ name: 'C9', type: 'expense' }))).toMatchObject({ ok: false, code: 'TOOL_LIMIT_REACHED' });
  });
});
