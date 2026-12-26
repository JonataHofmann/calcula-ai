import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { PERSONA_MAX_CHARS } from '@finance/contracts';
import type { AssistantSettingsEntity } from '../../../database/entities/assistant-settings.entity';
import { DEFAULT_PERSONA } from '../prompts/finance-agent.prompt';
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
    expect(await service.get('u1')).toEqual({ persona: DEFAULT_PERSONA, isDefault: true, defaultPersona: DEFAULT_PERSONA });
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
});
