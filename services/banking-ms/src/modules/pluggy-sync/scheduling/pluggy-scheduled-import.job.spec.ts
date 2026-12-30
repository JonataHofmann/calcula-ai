import { randomBytes } from 'node:crypto';
import { CredentialsCipher } from '../credentials-cipher';
import { PluggyImportRunEntryEntity } from '../entities/pluggy-import-run-entry.entity';
import { PluggyImportRunItemEntity } from '../entities/pluggy-import-run-item.entity';
import { PluggyImportRunEntity } from '../entities/pluggy-import-run.entity';
import { PluggySyncAccountLinkEntity } from '../entities/pluggy-sync-account-link.entity';
import { PluggySyncConfigEntity } from '../entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from '../entities/pluggy-sync-item.entity';
import { PluggySyncService } from '../pluggy-sync.service';
import { FakeDataSource, FakePluggyClientFactory, FakeTransactionsImporter, asRepo, makeRepo } from '../__testing__/fakes';
import { PluggyScheduledImportJob } from './pluggy-scheduled-import.job';

const HOUR = 60 * 60 * 1000;

function setup() {
  const configs = makeRepo<PluggySyncConfigEntity & Record<string, unknown>>();
  const runs = makeRepo<PluggyImportRunEntity & Record<string, unknown>>();
  const items = makeRepo<PluggySyncItemEntity & Record<string, unknown>>();
  const empty = () => asRepo(makeRepo<{ id: string } & Record<string, unknown>>()) as never;
  const runner = { run: jest.fn(async (): Promise<void> => undefined) };
  const service = new PluggySyncService(
    asRepo(configs), asRepo(items), asRepo(runs),
    new CredentialsCipher(randomBytes(32).toString('base64')), new FakePluggyClientFactory(),
    asRepo(makeRepo<PluggySyncAccountLinkEntity & Record<string, unknown>>()),
    asRepo(makeRepo<PluggyImportRunItemEntity & Record<string, unknown>>()),
    asRepo(makeRepo<PluggyImportRunEntryEntity & Record<string, unknown>>()),
    empty(), empty(), empty(), new FakeTransactionsImporter(), new FakeDataSource([]) as never, runner as never,
  );
  const job = new PluggyScheduledImportJob(service);

  async function config(userId: string, o: Record<string, unknown> = {}) {
    await configs.save({
      id: `cfg-${userId}`, userId, enabled: true, intervalHours: 6, status: 'active', statusReason: null,
      nextRunAt: new Date(Date.now() - 1000), runningRunId: null, runningSince: null, lastRunAt: null, ...o,
    } as never);
  }
  return { job, service, runner, configs, runs, config };
}

const flush = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r));
};

describe('PluggyScheduledImportJob', () => {
  it('runs only enabled, due, unclaimed configs — including those with refused credentials', async () => {
    const { job, runner, config, runs } = setup();
    await config('due');
    await config('bad-creds', { status: 'needs_attention', statusReason: 'invalid_credentials' });
    await config('disabled', { enabled: false });
    await config('future', { nextRunAt: new Date(Date.now() + HOUR) });
    await config('busy', { runningRunId: 'live', runningSince: new Date(Date.now() - 60_000) });

    await job.run();
    await flush();

    expect(runner.run.mock.calls.map((c) => (c as unknown[])[1]).sort()).toEqual(['cfg-bad-creds', 'cfg-due']);
    expect(runner.run.mock.calls.every((c) => (c as unknown[])[2] === 'scheduled')).toBe(true);
    expect([...runs.store.values()].every((r) => r.trigger === 'scheduled')).toBe(true);
  });

  it('dispatches users in parallel without awaiting: a slow user A does not delay user B', async () => {
    const { job, runner, config } = setup();
    await config('a');
    await config('b');
    const resolvers = new Map<string, () => void>();
    runner.run.mockImplementation((...args: unknown[]) => new Promise<void>((resolve) => resolvers.set(args[1] as string, resolve)));

    await job.run(); // must resolve although no execution finished
    await flush();

    expect([...resolvers.keys()].sort()).toEqual(['cfg-a', 'cfg-b']);
    resolvers.get('cfg-b')!();
    await flush();
    resolvers.get('cfg-a')!();
    await flush();
  });

  it('an exception for one user does not affect the others and is recorded in that run log', async () => {
    const { job, runner, config, runs, configs } = setup();
    await config('a');
    await config('b');
    runner.run.mockImplementation(async (...args: unknown[]) => {
      if (args[1] === 'cfg-a') throw new Error('boom');
    });

    await job.run();
    await flush();

    const byUser = (u: string) => [...runs.store.values()].find((r) => r.userId === u)!;
    expect(byUser('a')).toMatchObject({ status: 'failed', errorCode: 'internal_error' });
    expect(byUser('b').status).toBe('running'); // runner stub does not close it
    expect(configs.store.get('cfg-a')!.runningRunId).toBeNull();
    expect(configs.store.get('cfg-b')!.runningRunId).toBeNull();
  });

  it('a failure while claiming one config does not stop the others', async () => {
    const { job, runner, config, configs } = setup();
    await config('a');
    await config('b');
    const original = configs.update.bind(configs);
    jest.spyOn(configs, 'update').mockImplementation(async (where: Record<string, unknown>, partial: Record<string, unknown>) => {
      if (where.id === 'cfg-a' && partial.runningRunId) throw new Error('db down');
      return original(where, partial as never);
    });

    await job.run();
    await flush();

    expect(runner.run.mock.calls.map((c) => (c as unknown[])[1])).toEqual(['cfg-b']);
  });

  it('sets next_run_at = started_at + interval_hours when the execution ends', async () => {
    const { job, config, configs } = setup();
    await config('a', { intervalHours: 12 });

    await job.run();
    await flush();

    const after = configs.store.get('cfg-a')!;
    expect(after.runningRunId).toBeNull();
    expect(after.nextRunAt.getTime()).toBe(after.lastRunAt!.getTime() + 12 * HOUR);
  });

  it('does not run a config twice while its claim is live', async () => {
    const { job, runner, config } = setup();
    await config('a');
    runner.run.mockImplementation(() => new Promise<void>(() => undefined));

    await job.run();
    await job.run();
    await flush();

    expect(runner.run).toHaveBeenCalledTimes(1);
  });
});
