import { Logger } from '@nestjs/common';
import { PluggyRunNotFoundError } from './errors';
import { PluggyRunPayloadService } from './pluggy-run-payload.service';
import { asRepo, makeRepo } from './__testing__/fakes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const RUN = '33333333-3333-4333-8333-333333333333';
const RUN_ITEM = '44444444-4444-4444-8444-444444444444';

describe('PluggyRunPayloadService', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  async function setup() {
    const repo = makeRepo<{ id: string } & Record<string, unknown>>();
    const raw = { id: 't1', amount: 10, anything: { nested: true } };
    await repo.save({
      id: RUN_ITEM, runId: RUN, userId: USER_A, createdAt: new Date('2026-12-29T03:00:00.000Z'),
      accounts: [{ pluggyAccountId: 'acc', type: 'BANK', name: 'Conta', windowFrom: '2026-09-27', windowTo: '2026-12-29', error: null, transactions: [raw] }],
    } as never);
    return { service: new PluggyRunPayloadService(asRepo(repo) as never), raw };
  }

  it('returns the stored JSON untouched', async () => {
    const { service, raw } = await setup();
    const dto = await service.get(USER_A, RUN, RUN_ITEM);
    expect(dto).toMatchObject({ runItemId: RUN_ITEM, runId: RUN, receivedAt: '2026-12-29T03:00:00.000Z' });
    expect(dto.accounts[0]!.transactions).toEqual([raw]);
  });

  it("404s for another user's payload, a different run or a missing/expired one", async () => {
    const { service } = await setup();
    await expect(service.get(USER_B, RUN, RUN_ITEM)).rejects.toBeInstanceOf(PluggyRunNotFoundError);
    await expect(service.get(USER_A, '55555555-5555-4555-8555-555555555555', RUN_ITEM)).rejects.toBeInstanceOf(PluggyRunNotFoundError);
    await expect(service.get(USER_A, RUN, '66666666-6666-4666-8666-666666666666')).rejects.toBeInstanceOf(PluggyRunNotFoundError);
  });
});
