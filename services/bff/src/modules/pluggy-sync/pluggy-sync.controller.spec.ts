import type { PluggyItemCreateInput, PluggySyncConfigInput } from '@finance/contracts';
import { PluggySyncController } from './pluggy-sync.controller';
import { PluggySyncService } from './pluggy-sync.service';
import type { BankingApiClient } from '../../common/banking-api-client';
import type { Session } from '../auth/session/session.store';

const TOKEN = 'header.payload.sig';
const req = { session: { tokens: { accessToken: TOKEN } } as Session } as never;

function setup() {
  const api = {
    get: jest.fn(async () => ({})),
    post: jest.fn(async () => ({})),
    put: jest.fn(async () => ({})),
    delete: jest.fn(async () => undefined),
  } as unknown as jest.Mocked<BankingApiClient>;
  return { api, controller: new PluggySyncController(new PluggySyncService(api)) };
}

describe('BFF PluggySyncController (proxy)', () => {
  it('forwards config read/write with the session token', async () => {
    const { api, controller } = setup();
    const body: PluggySyncConfigInput = {
      clientId: 'abc',
      intervalHours: 6,
      refreshOnSchedule: false,
      enabled: true,
    };
    await controller.getConfig(req);
    await controller.saveConfig(req, body);
    expect(api.get).toHaveBeenCalledWith('/pluggy-sync/config', { token: TOKEN });
    expect(api.put).toHaveBeenCalledWith('/pluggy-sync/config', { token: TOKEN, body });
  });

  it('forwards status, preview and item listing', async () => {
    const { api, controller } = setup();
    await controller.getStatus(req);
    await controller.previewItem(req, { pluggyItemId: 'i1' });
    await controller.listItems(req);
    expect(api.get).toHaveBeenCalledWith('/pluggy-sync/status', { token: TOKEN });
    expect(api.post).toHaveBeenCalledWith('/pluggy-sync/items/preview', {
      token: TOKEN,
      body: { pluggyItemId: 'i1' },
    });
    expect(api.get).toHaveBeenCalledWith('/pluggy-sync/items', { token: TOKEN });
  });

  it('forwards item creation, link update and removal with Idempotency-Key', async () => {
    const { api, controller } = setup();
    const body = { pluggyItemId: 'i1', links: [] } as unknown as PluggyItemCreateInput;
    await controller.createItem(req, body, 'k1');
    await controller.updateLinks(req, 'it1', { links: [] } as never, 'k2');
    await controller.removeItem(req, 'it1', 'k3');
    expect(api.post).toHaveBeenCalledWith('/pluggy-sync/items', {
      token: TOKEN,
      body,
      idempotencyKey: 'k1',
    });
    expect(api.put).toHaveBeenCalledWith('/pluggy-sync/items/it1/links', {
      token: TOKEN,
      body: { links: [] },
      idempotencyKey: 'k2',
    });
    expect(api.delete).toHaveBeenCalledWith('/pluggy-sync/items/it1', {
      token: TOKEN,
      idempotencyKey: 'k3',
    });
  });

  it('forwards the "limpar dados do Pluggy" cleanup with the session token and Idempotency-Key', async () => {
    const { api, controller } = setup();
    await controller.clearImportedData(req, 'k9');
    expect(api.delete).toHaveBeenCalledWith('/pluggy-sync/imported-data', {
      token: TOKEN,
      idempotencyKey: 'k9',
    });
  });

  it('forwards the item rename with the session token', async () => {
    const { api, controller } = setup();
    await controller.renameItem(req, 'it1', { name: 'Nubank pessoal' }, 'k8');
    expect(api.put).toHaveBeenCalledWith('/pluggy-sync/items/it1/name', {
      token: TOKEN,
      body: { name: 'Nubank pessoal' },
      idempotencyKey: 'k8',
    });
  });

  it('forwards the raw Pluggy JSON of a run item with the session token', async () => {
    const { api, controller } = setup();
    await controller.getRunItemPayload(req, 'r1', 'ri1');
    expect(api.get).toHaveBeenCalledWith('/pluggy-sync/runs/r1/items/ri1/payload', { token: TOKEN });
  });

  it('forwards runs with query strings', async () => {
    const { api, controller } = setup();
    await controller.startRun(req, 'k4');
    await controller.listRuns(req, '2', '20');
    await controller.getRun(req, 'r1');
    await controller.listRunEntries(req, 'r1', 'created', '1', '50');
    await controller.listRunEntries(req, 'r1');
    expect(api.post).toHaveBeenCalledWith('/pluggy-sync/runs', {
      token: TOKEN,
      idempotencyKey: 'k4',
    });
    expect(api.get).toHaveBeenCalledWith('/pluggy-sync/runs?page=2&pageSize=20', { token: TOKEN });
    expect(api.get).toHaveBeenCalledWith('/pluggy-sync/runs/r1', { token: TOKEN });
    expect(api.get).toHaveBeenCalledWith(
      '/pluggy-sync/runs/r1/entries?action=created&page=1&pageSize=50',
      { token: TOKEN },
    );
    expect(api.get).toHaveBeenCalledWith('/pluggy-sync/runs/r1/entries', { token: TOKEN });
  });
});
