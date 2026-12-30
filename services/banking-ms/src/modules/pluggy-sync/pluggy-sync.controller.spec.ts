import type { AuthenticatedUser, PluggySyncConfigDto } from '@finance/contracts';
import { pluggySyncConfigInputSchema } from '@finance/contracts';
import { PluggySyncController } from './pluggy-sync.controller';
import type { PluggySyncService } from './pluggy-sync.service';
import { PluggyRunNotFoundError, PluggySyncConfigNotFoundError } from './errors';
import { DomainExceptionFilter } from '../../common/filters/domain-exception.filter';
import { HttpException } from '@nestjs/common';

const user = { id: 'user-a' } as AuthenticatedUser;

const dto: PluggySyncConfigDto = {
  clientIdHint: '1234',
  clientSecretSet: true,
  intervalHours: 24,
  refreshOnSchedule: false,
  enabled: true,
  status: 'active',
  statusReason: null,
  nextRunAt: null,
  lastRunAt: null,
  running: false,
};

function setup() {
  const service = {
    getConfig: jest.fn(), upsertConfig: jest.fn(), getStatus: jest.fn(),
    previewItem: jest.fn(), createItem: jest.fn(), listItems: jest.fn(), replaceLinks: jest.fn(), removeItem: jest.fn(),
    startManualRun: jest.fn(), listRuns: jest.fn(), getRun: jest.fn(), listRunEntries: jest.fn(),
  };
  const controller = new PluggySyncController(service as unknown as PluggySyncService);
  return { service, controller };
}

function render(error: unknown): { status: number; body: unknown } {
  let status = 0;
  let body: unknown;
  const response = {
    status(s: number) {
      status = s;
      return this;
    },
    json(b: unknown) {
      body = b;
    },
  };
  new DomainExceptionFilter().catch(error, {
    switchToHttp: () => ({ getResponse: () => response }),
  } as never);
  return { status, body };
}

describe('PluggySyncController', () => {
  it('GET /pluggy-sync/config returns the DTO scoped to the authenticated user', async () => {
    const { service, controller } = setup();
    service.getConfig.mockResolvedValue(dto);

    expect(await controller.getConfig(user)).toEqual(dto);
    expect(service.getConfig).toHaveBeenCalledWith('user-a');
  });

  it('GET /pluggy-sync/config surfaces 404 when not configured', async () => {
    const { service, controller } = setup();
    service.getConfig.mockRejectedValue(new PluggySyncConfigNotFoundError());

    const error = await controller.getConfig(user).catch((e: unknown) => e);
    expect(render(error).status).toBe(404);
  });

  it('PUT /pluggy-sync/config delegates the validated input', async () => {
    const { service, controller } = setup();
    service.upsertConfig.mockResolvedValue(dto);
    const input = pluggySyncConfigInputSchema.parse({
      clientId: 'abc', clientSecret: 'xyz', intervalHours: 6, refreshOnSchedule: true, enabled: true,
    });

    expect(await controller.putConfig(user, input)).toEqual(dto);
    expect(service.upsertConfig).toHaveBeenCalledWith('user-a', input);
  });

  it('PUT surfaces 422 pluggy_invalid_credentials from the service', async () => {
    const { service, controller } = setup();
    service.upsertConfig.mockRejectedValue(
      new HttpException({ code: 'pluggy_invalid_credentials', message: 'x' }, 422),
    );

    const error = await controller
      .putConfig(user, { clientId: 'a', clientSecret: 'b', intervalHours: 24, refreshOnSchedule: false, enabled: true })
      .catch((e: unknown) => e);
    expect(render(error)).toEqual({ status: 422, body: { code: 'pluggy_invalid_credentials', message: 'x' } });
  });

  it('GET /pluggy-sync/status delegates with the authenticated user', async () => {
    const { service, controller } = setup();
    const status = { configured: false, needsAttention: false, reasons: [] };
    service.getStatus.mockResolvedValue(status);

    expect(await controller.getStatus(user)).toEqual(status);
    expect(service.getStatus).toHaveBeenCalledWith('user-a');
  });

  describe('items', () => {
    const itemId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    it('POST /items/preview delegates with the authenticated user', async () => {
      const { service, controller } = setup();
      service.previewItem.mockResolvedValue({ pluggyItemId: itemId });

      await controller.previewItem(user, { pluggyItemId: itemId });

      expect(service.previewItem).toHaveBeenCalledWith('user-a', itemId);
    });

    it('POST /items forwards the user bearer token and Idempotency-Key', async () => {
      const { service, controller } = setup();
      service.createItem.mockResolvedValue({ id: 'i1' });
      const body = { pluggyItemId: itemId, links: [{ pluggyAccountId: itemId, target: { kind: 'ignore' as const } }] };

      await controller.createItem(user, 'Bearer user-token', 'key-1', body);

      expect(service.createItem).toHaveBeenCalledWith('user-a', 'user-token', body, 'key-1');
    });

    it('POST /items without Idempotency-Key is a validation error (400)', async () => {
      const { controller } = setup();
      const body = { pluggyItemId: itemId, links: [{ pluggyAccountId: itemId, target: { kind: 'ignore' as const } }] };

      const error = await controller.createItem(user, 'Bearer t', undefined, body).catch((e: unknown) => e);

      expect(render(error).status).toBe(400);
    });

    it('GET /items, PUT /items/:id/links and DELETE /items/:id delegate scoped to the user', async () => {
      const { service, controller } = setup();
      service.listItems.mockResolvedValue([]);
      service.replaceLinks.mockResolvedValue({ id: 'i1' });
      service.removeItem.mockResolvedValue(undefined);
      const links = [{ pluggyAccountId: itemId, target: { kind: 'ignore' as const } }];

      await controller.listItems(user);
      await controller.replaceLinks(user, 'Bearer tok', 'i1', { links });
      const removed = await controller.removeItem(user, 'i1');

      expect(service.listItems).toHaveBeenCalledWith('user-a');
      expect(service.replaceLinks).toHaveBeenCalledWith('user-a', 'tok', 'i1', links);
      expect(service.removeItem).toHaveBeenCalledWith('user-a', 'i1');
      expect(removed).toBeUndefined();
    });

    it('surfaces 409 pluggy_link_conflict', async () => {
      const { service, controller } = setup();
      service.createItem.mockRejectedValue(new HttpException({ code: 'pluggy_link_conflict', message: 'x' }, 409));
      const body = { pluggyItemId: itemId, links: [{ pluggyAccountId: itemId, target: { kind: 'ignore' as const } }] };

      const error = await controller.createItem(user, 'Bearer t', 'k', body).catch((e: unknown) => e);

      expect(render(error)).toEqual({ status: 409, body: { code: 'pluggy_link_conflict', message: 'x' } });
    });
  });

  describe('runs', () => {
    it('POST /runs returns the new runId', async () => {
      const { service, controller } = setup();
      service.startManualRun.mockResolvedValue({ runId: 'r1' });

      expect(await controller.startRun(user)).toEqual({ runId: 'r1' });
      expect(service.startManualRun).toHaveBeenCalledWith('user-a');
    });

    it('POST /runs surfaces 409 pluggy_run_in_progress', async () => {
      const { service, controller } = setup();
      service.startManualRun.mockRejectedValue(new HttpException({ code: 'pluggy_run_in_progress', message: 'x' }, 409));

      const error = await controller.startRun(user).catch((e: unknown) => e);

      expect(render(error).status).toBe(409);
    });

    it('declares POST /runs as 202 and DELETE /items/:id as 204', () => {
      const status = (name: keyof PluggySyncController) =>
        Reflect.getMetadata('__httpCode__', PluggySyncController.prototype[name] as object);
      expect(status('startRun')).toBe(202);
      expect(status('removeItem')).toBe(204);
    });

    it('GET /runs, /runs/:id and /runs/:id/entries delegate scoped to the user', async () => {
      const { service, controller } = setup();
      service.listRuns.mockResolvedValue({ items: [], page: 1, pageSize: 20, totalItems: 0, totalPages: 0 });
      service.getRun.mockResolvedValue({ id: 'r1' });
      service.listRunEntries.mockResolvedValue({ items: [] });
      const runsQuery = { page: 2, pageSize: 10 };
      const entriesQuery = { page: 1, pageSize: 50, action: 'created' as const };

      await controller.listRuns(user, runsQuery);
      await controller.getRun(user, 'r1');
      await controller.listRunEntries(user, 'r1', entriesQuery);

      expect(service.listRuns).toHaveBeenCalledWith('user-a', runsQuery);
      expect(service.getRun).toHaveBeenCalledWith('user-a', 'r1');
      expect(service.listRunEntries).toHaveBeenCalledWith('user-a', 'r1', entriesQuery);
    });

    it('run not found is 404', async () => {
      const { service, controller } = setup();
      service.getRun.mockRejectedValue(new PluggyRunNotFoundError());

      const error = await controller.getRun(user, 'r1').catch((e: unknown) => e);

      expect(render(error).status).toBe(404);
    });
  });
  describe(':id route params', () => {
    const routes: Array<keyof PluggySyncController> = ['replaceLinks', 'removeItem', 'getRun', 'listRunEntries'];

    it.each(routes)('%s rejects a non-UUID id with 404 (not 500)', async (name) => {
      const args = Reflect.getMetadata('__routeArguments__', PluggySyncController, name) as Record<
        string,
        { data?: string; pipes: Array<{ transform(v: string, m: unknown): Promise<string> }> }
      >;
      const idParam = Object.values(args).find((a) => a.data === 'id')!;
      expect(idParam.pipes.length).toBeGreaterThan(0);

      const error = await idParam.pipes[0]!.transform('abc', { type: 'param' }).catch((e: unknown) => e);

      expect(render(error).status).toBe(404);
      await expect(idParam.pipes[0]!.transform('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', { type: 'param' })).resolves.toBeDefined();
    });
  });
});
