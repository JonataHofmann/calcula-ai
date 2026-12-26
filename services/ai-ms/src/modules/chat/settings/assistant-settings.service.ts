import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PERSONA_MAX_CHARS, type AssistantSettings } from '@finance/contracts';
import { AssistantSettingsEntity } from '../../../database/entities/assistant-settings.entity';
import { DEFAULT_PERSONA } from '../prompts/finance-agent.prompt';

/**
 * Persona do assistente por usuário. Sempre escopado por `userId` (JWT). O conteúdo da persona
 * NUNCA é logado — nem em falhas (só a classe do erro).
 */
@Injectable()
export class AssistantSettingsService {
  private readonly logger = new Logger(AssistantSettingsService.name);

  constructor(
    @InjectRepository(AssistantSettingsEntity)
    private readonly repo: Repository<AssistantSettingsEntity>,
  ) {}

  private view(persona: string | null): AssistantSettings {
    return persona === null
      ? { persona: DEFAULT_PERSONA, isDefault: true, defaultPersona: DEFAULT_PERSONA }
      : { persona, isDefault: false, defaultPersona: DEFAULT_PERSONA };
  }

  async get(userId: string): Promise<AssistantSettings> {
    const row = await this.repo.findOne({ where: { userId } });
    return this.view(row?.persona ?? null);
  }

  /** Persona personalizada para o prompt, ou null (padrão). Nunca lança: falha cai no padrão. */
  async personaForPrompt(userId: string): Promise<string | null> {
    try {
      const row = await this.repo.findOne({ where: { userId } });
      return row?.persona ?? null;
    } catch (error) {
      this.logger.warn(`falha ao ler persona; usando padrão cause=${error instanceof Error ? error.name : 'unknown'}`);
      return null;
    }
  }

  /** Texto vazio (após trim) ou igual ao padrão = restaurar o padrão. */
  async set(userId: string, persona: string): Promise<AssistantSettings> {
    const clean = persona.trim().slice(0, PERSONA_MAX_CHARS);
    if (clean === '' || clean === DEFAULT_PERSONA.trim()) return this.reset(userId);
    const entity = this.repo.create({ userId, persona: clean, updatedAt: new Date() });
    await this.repo.save(entity);
    return this.view(clean);
  }

  async reset(userId: string): Promise<AssistantSettings> {
    await this.repo.delete({ userId });
    return this.view(null);
  }
}
