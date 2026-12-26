import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuthenticatedUser } from '@finance/contracts';
import type { AssistantActionEntity } from '../../../database/entities/assistant-action.entity';
import type { AssistantSettingsService } from '../settings/assistant-settings.service';
import { FinanceApiError, type FinanceApiClient } from '../tools/finance-api.client';
import type { PreparedAction } from '../tools/tool.types';
import { ACTION_TTL_MS, actionNote, ChatActionsService } from './chat-actions.service';

class FakeActionsRepo {
  rows: AssistantActionEntity[] = [];
  create(p: Partial<AssistantActionEntity>) {
    return { createdAt: new Date(), ...p } as AssistantActionEntity;
  }
  async save(e: AssistantActionEntity) {
    this.rows.push(e);
    return e;
  }
  async findOne({ where }: { where: Partial<AssistantActionEntity> }) {
    return this.rows.find((r) => Object.entries(where).every(([k, v]) => (r as never)[k] === v)) ?? null;
  }
  async find({ where }: { where: Partial<AssistantActionEntity> }) {
    return this.rows.filter((r) => Object.entries(where).every(([k, v]) => (r as never)[k] === v));
  }
  async update(where: Partial<AssistantActionEntity>, patch: Partial<AssistantActionEntity>) {
    const hit = this.rows.filter((r) => Object.entries(where).every(([k, v]) => (r as never)[k] === v));
    hit.forEach((r) => Object.assign(r, patch));
    return { affected: hit.length };
  }
}

const u1 = { id: 'u1' } as AuthenticatedUser;
const u2 = { id: 'u2' } as AuthenticatedUser;
const conv = '00000000-0000-4000-8000-0000000000c1';
const msg = '00000000-0000-4000-8000-0000000000a1';
const prepared: PreparedAction = {
  title: 'Criar despesa',
  fields: [{ label: 'Valor', value: 'R$ 10,00' }],
  request: { method: 'POST', path: '/transactions', body: { amount: '10.00' }, successMessage: 'Despesa "Café" criada.' },
};

function setup(opts: { actionsEnabled?: boolean } = {}) {
  const repo = new FakeActionsRepo();
  const post = jest.fn().mockResolvedValue({});
  const api = { post } as unknown as FinanceApiClient;
  const settings = { actionsForTurn: jest.fn().mockResolvedValue({ enabled: opts.actionsEnabled ?? true, confirmBefore: true }) } as unknown as AssistantSettingsService;
  const service = new ChatActionsService(repo as unknown as Repository<AssistantActionEntity>, api, settings);
  const ctx = { user: u1, bearer: 'jwt-u1' };
  return { repo, post, service, ctx };
}

describe('ChatActionsService', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('with confirmation required', () => {
    it('stores a pending action, does NOT call the api and tells the model it is awaiting the user', async () => {
      const { service, post, repo, ctx } = setup();
      const out = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      expect(post).not.toHaveBeenCalled();
      expect(out.view).toMatchObject({ status: 'pending', title: 'Criar despesa', kind: 'create_transaction' });
      expect(out.result).toMatchObject({ ok: true, data: { status: 'awaiting_user_confirmation' } });
      expect(repo.rows[0]).toMatchObject({ userId: 'u1', messageId: msg, conversationId: conv });
    });

    it('the view never leaks the api payload', async () => {
      const { service, ctx } = setup();
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      expect(JSON.stringify(view)).not.toMatch(/payload|\/transactions|amount"/);
    });

    it('confirm executes the STORED request with the user bearer and marks it confirmed', async () => {
      const { service, post, ctx } = setup();
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      const done = await service.confirm(u1, view.id, 'jwt-confirm');
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith('/transactions', { amount: '10.00' }, { bearer: 'jwt-confirm', signal: undefined });
      expect(done).toMatchObject({ status: 'confirmed', resultMessage: 'Despesa "Café" criada.' });
    });

    it('a second confirm (double click / other tab) never executes twice', async () => {
      const { service, post, ctx } = setup();
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      await service.confirm(u1, view.id, 'jwt');
      await expect(service.confirm(u1, view.id, 'jwt')).rejects.toBeInstanceOf(ConflictException);
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('another user cannot confirm or cancel (404, nothing executed)', async () => {
      const { service, post, ctx } = setup();
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      await expect(service.confirm(u2, view.id, 'jwt-u2')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.cancel(u2, view.id)).rejects.toBeInstanceOf(NotFoundException);
      expect(post).not.toHaveBeenCalled();
    });

    it('cancel marks it cancelled and blocks a later confirm', async () => {
      const { service, post, ctx } = setup();
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      expect((await service.cancel(u1, view.id)).status).toBe('cancelled');
      await expect(service.confirm(u1, view.id, 'jwt')).rejects.toBeInstanceOf(ConflictException);
      expect(post).not.toHaveBeenCalled();
    });

    it('expires after the TTL', async () => {
      const { service, post, repo, ctx } = setup();
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      repo.rows[0]!.createdAt = new Date(Date.now() - ACTION_TTL_MS - 1000);
      expect(service.toView(repo.rows[0]!).status).toBe('expired');
      await expect(service.confirm(u1, view.id, 'jwt')).rejects.toMatchObject({ response: { code: 'ACTION_EXPIRED' } });
      expect(post).not.toHaveBeenCalled();
    });

    it('refuses to confirm when the user turned actions off meanwhile', async () => {
      const { service, post, repo, ctx } = setup({ actionsEnabled: false });
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      await expect(service.confirm(u1, view.id, 'jwt')).rejects.toMatchObject({ response: { code: 'ACTIONS_DISABLED' } });
      expect(post).not.toHaveBeenCalled();
      expect(repo.rows[0]!.status).toBe('pending');
    });

    it('api validation failure is recorded as failed with the reason', async () => {
      const { service, post, ctx } = setup();
      post.mockRejectedValue(new FinanceApiError('VALIDATION', 400, 'Valor inválido'));
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      const res = await service.confirm(u1, view.id, 'jwt');
      expect(res.status).toBe('failed');
      expect(res.resultMessage).toContain('Valor inválido');
    });

    it('expired session on confirm surfaces as 401', async () => {
      const { service, post, ctx } = setup();
      post.mockRejectedValue(new FinanceApiError('UNAUTHENTICATED', 401));
      const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
      await expect(service.confirm(u1, view.id, 'jwt')).rejects.toMatchObject({ status: 401 });
    });
  });

  describe('without confirmation', () => {
    it('executes immediately and returns done to the model', async () => {
      const { service, post, ctx } = setup();
      const out = await service.forTurn('u1', conv, msg, false).submit('create_transaction', prepared, ctx);
      expect(post).toHaveBeenCalledWith('/transactions', { amount: '10.00' }, { bearer: 'jwt-u1', signal: undefined });
      expect(out.view.status).toBe('confirmed');
      expect(out.result).toMatchObject({ ok: true, data: { status: 'done', message: 'Despesa "Café" criada.' } });
    });

    it('reports a failed execution as a tool error', async () => {
      const { service, post, ctx } = setup();
      post.mockRejectedValue(new FinanceApiError('DATA_UNAVAILABLE', 503));
      const out = await service.forTurn('u1', conv, msg, false).submit('create_transaction', prepared, ctx);
      expect(out.view.status).toBe('failed');
      expect(out.result).toMatchObject({ ok: false, code: 'DATA_UNAVAILABLE' });
    });
  });

  it('history note tells the model what happened', async () => {
    const { service, ctx } = setup();
    const { view } = await service.forTurn('u1', conv, msg, true).submit('create_transaction', prepared, ctx);
    expect(actionNote(view)).toBe('[Registro do sistema: ação "Criar despesa" (Valor: R$ 10,00) — aguardando confirmação do usuário]');
    expect(actionNote({ ...view, status: 'cancelled' })).toContain('cancelada pelo usuário');
  });
});
