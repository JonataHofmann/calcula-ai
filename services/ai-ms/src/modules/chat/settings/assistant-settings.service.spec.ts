import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { PERSONA_MAX_CHARS } from '@finance/contracts';
import type { AssistantSettingsEntity } from '../../../database/entities/assistant-settings.entity';
import { CHAT_MODEL, DEFAULT_PERSONA } from '../prompts/finance-agent.prompt';
import { AssistantSettingsService } from './assistant-settings.service';

/** Repo em memória chaveado por userId (o InMemoryRepo genérico casa por `id`). */
class FakeSettingsRepo {
  rows = new Map<string, AssistantSettingsEntity>();
  failReads = false;
  create(p: Partial<AssistantSettingsEntity>) {
    return { ...p } as AssistantSettingsEntity;
  }
  async findOne({ where }: { where: { userId: string } }) {
    if (this.failReads) throw Object.assign(new Error('boom SEGREDO-PERSONA'), { name: 'QueryFailedError' });
    return this.rows.get(where.userId) ?? null;
  }
  async save(e: AssistantSettingsEntity) {
    this.rows.set(e.userId, e);
    return e;
  }
  async delete({ userId }: { userId: string }) {
    this.rows.delete(userId);
    return { affected: 1 };
  }
}

function setup() {
  const repo = new FakeSettingsRepo();
  const service = new AssistantSettingsService(repo as unknown as Repository<AssistantSettingsEntity>);
  return { repo, service };
}

describe('AssistantSettingsService', () => {
  it('returns the default when nothing is saved', async () => {
    const { service } = setup();
    expect(await service.get('u1')).toMatchObject({ persona: DEFAULT_PERSONA, isDefault: true, defaultPersona: DEFAULT_PERSONA, model: CHAT_MODEL });
  });

  it('saves a trimmed persona and reads it back', async () => {
    const { service } = setup();
    const saved = await service.set('u1', '  Seja direto.  ');
    expect(saved).toMatchObject({ persona: 'Seja direto.', isDefault: false });
    expect((await service.get('u1')).persona).toBe('Seja direto.');
  });

  it('empty or default text restores the default', async () => {
    const { service, repo } = setup();
    await service.set('u1', 'x');
    expect((await service.set('u1', '   ')).isDefault).toBe(true);
    expect(repo.rows.size).toBe(0);
    await service.set('u1', 'y');
    expect((await service.set('u1', DEFAULT_PERSONA)).isDefault).toBe(true);
    await service.set('u1', 'z');
    expect((await service.reset('u1')).isDefault).toBe(true);
  });

  it('caps the persona at the contract limit', async () => {
    const { service } = setup();
    const saved = await service.set('u1', 'a'.repeat(PERSONA_MAX_CHARS + 50));
    expect(saved.persona).toHaveLength(PERSONA_MAX_CHARS);
  });

  it('is scoped per user (A never reads or writes B)', async () => {
    const { service } = setup();
    await service.set('A', 'persona de A');
    await service.set('B', 'persona de B');
    expect((await service.get('A')).persona).toBe('persona de A');
    expect(await service.personaForPrompt('B')).toBe('persona de B');
    await service.reset('A');
    expect((await service.get('A')).isDefault).toBe(true);
    expect((await service.get('B')).persona).toBe('persona de B');
    expect(await service.personaForPrompt('C')).toBeNull();
  });

  it('read failure falls back to default and never logs persona/error content', async () => {
    const { service, repo } = setup();
    await service.set('u1', 'SEGREDO-PERSONA');
    repo.failReads = true;
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
    expect(await service.personaForPrompt('u1')).toBeNull();
    const logged = spies.flatMap((s) => s.mock.calls).map((c) => String(c[0])).join('\n');
    expect(logged).toContain('QueryFailedError');
    expect(logged).not.toContain('SEGREDO-PERSONA');
    spies.forEach((s) => s.mockRestore());
  });

  it('saving never logs the persona', async () => {
    const { service } = setup();
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
    await service.set('u1', 'SEGREDO-PERSONA');
    const logged = spies.flatMap((s) => s.mock.calls).map((c) => String(c[0])).join('\n');
    expect(logged).not.toContain('SEGREDO-PERSONA');
    spies.forEach((s) => s.mockRestore());
  });

  describe('model', () => {
    const OLD = process.env.AI_CHAT_MODELS;
    beforeEach(() => {
      process.env.AI_CHAT_MODELS = 'openai/gpt-x, anthropic/claude-y';
    });
    afterEach(() => {
      if (OLD === undefined) delete process.env.AI_CHAT_MODELS;
      else process.env.AI_CHAT_MODELS = OLD;
    });

    it('lists the allowlist and defaults to CHAT_MODEL', async () => {
      const { service } = setup();
      const s = await service.get('u1');
      expect(s.availableModels).toEqual([CHAT_MODEL, 'openai/gpt-x', 'anthropic/claude-y']);
      expect(s.model).toBe(CHAT_MODEL);
    });

    it('saves an allowed model, keeps the persona, and rejects others', async () => {
      const { service } = setup();
      await service.set('u1', 'Seja direto.');
      const saved = await service.setModel('u1', 'openai/gpt-x');
      expect(saved).toMatchObject({ model: 'openai/gpt-x', persona: 'Seja direto.' });
      expect(await service.modelForPrompt('u1')).toBe('openai/gpt-x');
      await expect(service.setModel('u1', 'evil/model')).rejects.toThrow('Modelo não disponível');
      expect(await service.modelForPrompt('u1')).toBe('openai/gpt-x');
    });

    it('restoring the persona keeps the model, and the default model clears the row', async () => {
      const { service, repo } = setup();
      await service.set('u1', 'x');
      await service.setModel('u1', 'openai/gpt-x');
      expect((await service.reset('u1')).model).toBe('openai/gpt-x');
      await service.setModel('u1', CHAT_MODEL);
      expect(repo.rows.size).toBe(0);
    });

    it('falls back to the default when the saved model left the allowlist', async () => {
      const { service } = setup();
      await service.setModel('u1', 'openai/gpt-x');
      process.env.AI_CHAT_MODELS = '';
      expect(await service.modelForPrompt('u1')).toBe(CHAT_MODEL);
    });
  });

  describe('action flags', () => {
    it('default: actions off, confirmation on', async () => {
      const { service } = setup();
      expect(await service.get('u1')).toMatchObject({ actionsEnabled: false, confirmBeforeAction: true });
      expect(await service.actionsForTurn('u1')).toEqual({ enabled: false, confirmBefore: true });
    });

    it('turns actions on/off and the confirmation independently, keeping persona/model', async () => {
      const { service, repo } = setup();
      await service.set('u1', 'Seja direto.');
      expect(await service.setActions('u1', { actionsEnabled: true })).toMatchObject({ actionsEnabled: true, confirmBeforeAction: true, persona: 'Seja direto.' });
      expect(await service.setActions('u1', { confirmBeforeAction: false })).toMatchObject({ actionsEnabled: true, confirmBeforeAction: false });
      expect(await service.actionsForTurn('u1')).toEqual({ enabled: true, confirmBefore: false });
      // Restaurar a persona não mexe nas ações.
      expect(await service.reset('u1')).toMatchObject({ isDefault: true, actionsEnabled: true, confirmBeforeAction: false });
      expect(repo.rows.has('u1')).toBe(true);
    });

    it('everything back to default removes the row', async () => {
      const { service, repo } = setup();
      await service.setActions('u1', { actionsEnabled: true });
      await service.setActions('u1', { actionsEnabled: false });
      expect(repo.rows.has('u1')).toBe(false);
    });

    it('is fail-safe: if the read fails, actions are OFF', async () => {
      const { service, repo } = setup();
      await service.setActions('u1', { actionsEnabled: true });
      repo.failReads = true;
      expect(await service.actionsForTurn('u1')).toEqual({ enabled: false, confirmBefore: true });
    });

    it('isolates users', async () => {
      const { service } = setup();
      await service.setActions('u1', { actionsEnabled: true, confirmBeforeAction: false });
      expect(await service.actionsForTurn('u2')).toEqual({ enabled: false, confirmBefore: true });
    });
  });
});
