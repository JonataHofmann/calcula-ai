import { randomUUID } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { TokenVerifier } from '@finance/auth';
import { ServiceAccountGuard } from '../../common/guards/service-account.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SyncedImportConflictError } from './transactions.types';
import {
  importSyncedBatchInput,
  importSyncedTransactionInput,
} from './import-synced-transaction.schemas';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';
import {
  accountRow,
  categoryRow,
  makeFakeAccountRepo,
  makeFakeProjectionEstimateRepo,
  makeFakeCategoryRepo,
  makeFakeCreditCardRepo,
  makeFakeTransactionRepo,
  linkFakeRepos,
  USER_A,
} from './__testing__/in-memory-repositories';

/**
 * "Integration" test per repo convention (no Nest TestingModule/supertest — see
 * cross-cutting-security.spec.ts): direct instantiation of the guard, pipe, and
 * controller wired to a real {@link TransactionsService} over in-memory repository fakes.
 * Covers the synced-import HTTP concerns (guard role, body validation, idempotency-key).
 */

function makeContext(headers: Record<string, string>): ExecutionContext {
  const req = { headers };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

const ACCOUNT_ID = randomUUID();
const DEFAULT_EXPENSE_CATEGORY = randomUUID();
const BATCH_USER = randomUUID();

function makeController() {
  const txRepo = makeFakeTransactionRepo();
  const categoryRepo = makeFakeCategoryRepo([
    categoryRow({ id: DEFAULT_EXPENSE_CATEGORY, type: 'expense', name: 'Outros', isSystem: true }),
  ]);
  const accountRepo = makeFakeAccountRepo([
    accountRow(ACCOUNT_ID, USER_A),
    accountRow(ACCOUNT_ID, BATCH_USER),
  ]);
  const cardRepo = makeFakeCreditCardRepo();
  linkFakeRepos(txRepo, { category: categoryRepo, account: accountRepo, card: cardRepo });
  const service = new TransactionsService(
    txRepo,
    categoryRepo,
    accountRepo,
    cardRepo,
    makeFakeProjectionEstimateRepo(),
  );
  const controller = new TransactionsController(service);
  return { controller };
}

function validBody(over: Partial<Record<string, unknown>> = {}) {
  return {
    userId: USER_A,
    description: 'Supermercado',
    amount: '50.00',
    dueDate: new Date(Date.UTC(2026, 0, 10)).toISOString(),
    type: 'expense' as const,
    accountId: ACCOUNT_ID,
    creditCardId: null,
    source: 'synced' as const,
    externalId: randomUUID(),
    pluggyStatus: 'posted' as const,
    ...over,
  };
}

describe('POST /transactions/synced-import', () => {
  it('rejects with 401 when the caller lacks the svc-transactions-import role', () => {
    const verifier: TokenVerifier = {
      verify: async () => ({
        sub: 'svc-account',
        payload: { realm_access: { roles: ['some-other-role'] } },
      }),
    };
    const guard = new ServiceAccountGuard(verifier);
    const context = makeContext({ authorization: 'Bearer token' });
    return expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects with 400 for an invalid body', () => {
    const pipe = new ZodValidationPipe(importSyncedTransactionInput);
    expect(() => pipe.transform(validBody({ amount: 'not-a-number' }))).toThrow();
  });

  it('rejects with 400 when the Idempotency-Key header is missing', async () => {
    const { controller } = makeController();
    await expect(controller.createSyncedImport(undefined, validBody())).rejects.toMatchObject({
      response: { code: 'VALIDATION' },
    });
  });

  it('rejects with 409 when the Idempotency-Key is replayed with a different body', async () => {
    const { controller } = makeController();
    const body = validBody();
    await controller.createSyncedImport(`banking-ms:${body.externalId}`, body);

    await expect(
      controller.createSyncedImport(`banking-ms:${body.externalId}`, { ...body, amount: '999.00' }),
    ).rejects.toBeInstanceOf(SyncedImportConflictError);
  });

  it('replays the same result (200 semantics) when the same key and body are sent twice', async () => {
    const { controller } = makeController();
    const body = validBody();
    const first = await controller.createSyncedImport(`banking-ms:${body.externalId}`, body);
    const second = await controller.createSyncedImport(`banking-ms:${body.externalId}`, body);
    expect(second.id).toBe(first.id);
  });
});

describe('POST /transactions/synced-import/batch', () => {
  const batchBody = (over: Partial<Record<string, unknown>> = {}) => ({
    userId: BATCH_USER,
    creates: [
      {
        externalId: randomUUID(),
        description: 'PADARIA X',
        amount: '23.50',
        date: '2026-12-27',
        type: 'expense',
        accountId: ACCOUNT_ID,
        creditCardId: null,
      },
    ],
    updates: [],
    deletes: [],
    ...over,
  });

  it('rejects callers without the service-account role (guard)', () => {
    const verifier: TokenVerifier = {
      verify: async () => ({ sub: 'u', payload: { realm_access: { roles: ['some-other-role'] } } }),
    };
    const guard = new ServiceAccountGuard(verifier);
    return expect(
      guard.canActivate(makeContext({ authorization: 'Bearer token' })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects with 400 when the Idempotency-Key header is missing', async () => {
    const { controller } = makeController();
    const input = new ZodValidationPipe(importSyncedBatchInput).transform(batchBody());
    await expect(controller.importSyncedBatch(undefined, input)).rejects.toMatchObject({
      response: { code: 'VALIDATION' },
    });
  });

  it('validates the body: both/neither of accountId/creditCardId, bad date, zero amount, half-installment', () => {
    const pipe = new ZodValidationPipe(importSyncedBatchInput);
    const create = batchBody().creates[0] as Record<string, unknown>;
    const bad = (over: Record<string, unknown>) =>
      expect(() => pipe.transform(batchBody({ creates: [{ ...create, ...over }] }))).toThrow();
    bad({ creditCardId: randomUUID() });
    bad({ accountId: null });
    bad({ date: '2026-13-40' });
    bad({ amount: '0.00' });
    bad({ amount: '-5.00' });
    bad({ installmentNumber: 2, installmentCount: null });
    bad({ installmentNumber: 6, installmentCount: 5 });
  });

  it('accepts a valid body and processes it through the service', async () => {
    const { controller } = makeController();
    const input = new ZodValidationPipe(importSyncedBatchInput).transform(batchBody());
    const res = await controller.importSyncedBatch('pluggy-sync:run1:item1', input);
    expect(res.results[0]?.outcome).toBe('created');
  });
});
