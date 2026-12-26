import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PERSONA_MAX_CHARS, type AssistantSettings } from '@finance/contracts';
import { AssistantSettingsEntity } from '../../../database/entities/assistant-settings.entity';
import { CHAT_MODEL, chatModelOptions, DEFAULT_PERSONA } from '../prompts/finance-agent.prompt';
import { ModelCatalogService } from './model-catalog.service';

/**
 * Persona e modelo do assistente por usuário. Sempre escopado por `userId` (JWT). O conteúdo da
 * persona NUNCA é logado — nem em falhas (só a classe do erro). O modelo só pode ser um item da
 * allowlist (`AI_CHAT_MODELS`), nunca um valor livre.
 */
@Injectable()
export class AssistantSettingsService {
  private readonly logger = new Logger(AssistantSettingsService.name);

  constructor(
    @InjectRepository(AssistantSettingsEntity)
    private readonly repo: Repository<AssistantSettingsEntity>,
    @Optional() private readonly catalog?: ModelCatalogService,
  ) {}

  private available(): Promise<string[]> {
    return this.catalog ? this.catalog.available() : Promise.resolve(chatModelOptions());
  }

  private effectiveModel(model: string | null | undefined, available: string[]): string {
    return model && available.includes(model) ? model : CHAT_MODEL;
  }

  private async view(persona: string | null, model: string | null): Promise<AssistantSettings> {
    const availableModels = await this.available();
    const base = { defaultModel: CHAT_MODEL, availableModels, model: this.effectiveModel(model, availableModels) };
    return persona === null
      ? { persona: DEFAULT_PERSONA, isDefault: true, defaultPersona: DEFAULT_PERSONA, ...base }
      : { persona, isDefault: false, defaultPersona: DEFAULT_PERSONA, ...base };
  }

  async get(userId: string): Promise<AssistantSettings> {
    const row = await this.repo.findOne({ where: { userId } });
    return this.view(row?.persona ?? null, row?.model ?? null);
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

  /** Modelo do chat do usuário (validado contra a allowlist). Nunca lança: falha cai no padrão. */
  async modelForPrompt(userId: string): Promise<string> {
    try {
      const row = await this.repo.findOne({ where: { userId } });
      return this.effectiveModel(row?.model, await this.available());
    } catch (error) {
      this.logger.warn(`falha ao ler modelo; usando padrão cause=${error instanceof Error ? error.name : 'unknown'}`);
      return CHAT_MODEL;
    }
  }

  /** Grava a linha (preservando o outro campo); sem nenhuma personalização, remove a linha. */
  private async persist(userId: string, persona: string | null, model: string | null): Promise<AssistantSettings> {
    if (persona === null && model === null) {
      await this.repo.delete({ userId });
    } else {
      await this.repo.save(this.repo.create({ userId, persona, model, updatedAt: new Date() }));
    }
    return this.view(persona, model);
  }

  /** Texto vazio (após trim) ou igual ao padrão = restaurar o padrão. Mantém o modelo escolhido. */
  async set(userId: string, persona: string): Promise<AssistantSettings> {
    const row = await this.repo.findOne({ where: { userId } });
    const clean = persona.trim().slice(0, PERSONA_MAX_CHARS);
    const next = clean === '' || clean === DEFAULT_PERSONA.trim() ? null : clean;
    return this.persist(userId, next, row?.model ?? null);
  }

  /** Modelo fora da allowlist → 400. Igual ao padrão = restaurar o padrão. Mantém a persona. */
  async setModel(userId: string, model: string): Promise<AssistantSettings> {
    if (!(await this.available()).includes(model)) {
      throw new BadRequestException({ code: 'VALIDATION', message: 'Modelo não disponível' });
    }
    const row = await this.repo.findOne({ where: { userId } });
    return this.persist(userId, row?.persona ?? null, model === CHAT_MODEL ? null : model);
  }

  /** Restaura a persona padrão (o modelo escolhido é mantido). */
  async reset(userId: string): Promise<AssistantSettings> {
    const row = await this.repo.findOne({ where: { userId } });
    return this.persist(userId, null, row?.model ?? null);
  }
}
