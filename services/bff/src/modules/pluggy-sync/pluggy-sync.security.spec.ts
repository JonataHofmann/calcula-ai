import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { PluggySyncController } from './pluggy-sync.controller';
import { PluggySyncService } from './pluggy-sync.service';
import { BankingApiClient } from '../../common/banking-api-client';

const TOKEN = 'header.payload.sig';
const UUID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';

describe('PluggySync :id hardening', () => {
  describe('service encodes path segments', () => {
    function svc() {
      const api = {
        get: jest.fn(async () => ({})),
        put: jest.fn(async () => ({})),
        delete: jest.fn(async () => undefined),
      } as unknown as jest.Mocked<BankingApiClient>;
      return { api, service: new PluggySyncService(api) };
    }

    it('encodeURIComponent on every interpolated id', async () => {
      const { api, service } = svc();
      const evil = '../../bank-connections';
      await service.getRun(TOKEN, evil);
      await service.listRunEntries(TOKEN, evil, {});
      await service.updateLinks(TOKEN, evil, { links: [] } as never);
      await service.removeItem(TOKEN, evil);
      const enc = encodeURIComponent(evil);
      expect(api.get).toHaveBeenCalledWith(`/pluggy-sync/runs/${enc}`, { token: TOKEN });
      expect(api.get).toHaveBeenCalledWith(`/pluggy-sync/runs/${enc}/entries`, { token: TOKEN });
      expect(api.put.mock.calls[0]![0]).toBe(`/pluggy-sync/items/${enc}/links`);
      expect(api.delete.mock.calls[0]![0]).toBe(`/pluggy-sync/items/${enc}`);
    });
  });

  describe('controller rejects non-UUID ids with 404', () => {
    let app: INestApplication;
    let base: string;
    const service = { getRun: jest.fn(async () => ({ ok: true })) };

    beforeAll(async () => {
      const mod = await Test.createTestingModule({
        controllers: [PluggySyncController],
        providers: [{ provide: PluggySyncService, useValue: service }],
      }).compile();
      app = mod.createNestApplication();
      app.use((req: { session?: unknown }, _res: unknown, next: () => void) => {
        req.session = { tokens: { accessToken: TOKEN } };
        next();
      });
      await app.listen(0);
      base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    });
    afterAll(async () => {
      await app.close();
    });

    it('404 for traversal attempt, service not called', async () => {
      const res = await fetch(`${base}/pluggy-sync/runs/..%2F..%2Fbank-connections`);
      expect(res.status).toBe(404);
      expect(service.getRun).not.toHaveBeenCalled();
    });

    it('passes a valid UUID through', async () => {
      const res = await fetch(`${base}/pluggy-sync/runs/${UUID}`);
      expect(res.status).toBe(200);
      expect(service.getRun).toHaveBeenCalledWith(TOKEN, UUID);
    });
  });
});
