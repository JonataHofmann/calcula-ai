import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PERSONA_MAX_CHARS, type AssistantSettings } from '@finance/contracts';
import { AssistantSettingsEntity } from '../../../database/entities/assistant-settings.entity';
import { CHAT_MODEL, chatModelOptions, DEFAULT_PERSONA } from '../prompts/finance-agent.prompt';
import { ModelCatalogService } from './model-catalog.service';

/**
 * Persona, modelo e permissão de ações do assistente por usuário. Sempre escopado por `userId` (JWT). O conteúdo da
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

  /** Estado completo da linha (sem linha = tudo no padrão). */
  private toState(row: AssistantSettingsEntity | null): SettingsState {
    return {
      persona: row?.persona ?? null,
      model: row?.model ?? null,
      actionsEnabled: row?.actionsEnabled ?? false,
      confirmBeforeAction: row?.confirmBeforeAction ?? true,
    };
  }

  private async view(state: SettingsState): Promise<AssistantSettings> {
    const availableModels = await this.available();
    const base = {
      defaultModel: CHAT_MODEL,
      availableModels,
      model: this.effectiveModel(state.model, availableModels),
      actionsEnabled: state.actionsEnabled,
      confirmBeforeAction: state.confirmBeforeAction,
    };
    return state.persona === null
      ? { persona: DEFAULT_PERSONA, isDefault: true, defaultPersona: DEFAULT_PERSONA, ...base }
      : { persona: state.persona, isDefault: false, defaultPersona: DEFAULT_PERSONA, ...base };
  }

  private async load(userId: string): Promise<SettingsState> {
    return this.toState(await this.repo.findOne({ where: { userId } }));
  }

  async get(userId: string): Promise<AssistantSettings> {
    return this.view(await this.load(userId));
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

  /**
   * Flags das ações para um turno. Nunca lança: falha de leitura = ações DESLIGADAS (fail-safe:
   * sem confirmação não se escreve nada).
   */
  async actionsForTurn(userId: string): Promise<{ enabled: boolean; confirmBefore: boolean }> {
    try {
      const state = await this.load(userId);
      return { enabled: state.actionsEnabled, confirmBefore: state.confirmBeforeAction };
    } catch (error) {
      this.logger.warn(`falha ao ler flags de ações; desligadas cause=${error instanceof Error ? error.name : 'unknown'}`);
      return { enabled: false, confirmBefore: true };
    }
  }

  /** Grava a linha; se tudo voltou ao padrão, remove a linha. */
  private async persist(userId: string, state: SettingsState): Promise<AssistantSettings> {
    const isDefault =
      state.persona === null && state.model === null && !state.actionsEnabled && state.confirmBeforeAction;
    if (isDefault) {
      await this.repo.delete({ userId });
    } else {
      await this.repo.save(this.repo.create({ userId, ...state, updatedAt: new Date() }));
    }
    return this.view(state);
  }

  /** Texto vazio (após trim) ou igual ao padrão = restaurar o padrão. Mantém as demais opções. */
  async set(userId: string, persona: string): Promise<AssistantSettings> {
    const state = await this.load(userId);
    const clean = persona.trim().slice(0, PERSONA_MAX_CHARS);
    return this.persist(userId, { ...state, persona: clean === '' || clean === DEFAULT_PERSONA.trim() ? null : clean });
  }

  /** Modelo fora da allowlist → 400. Igual ao padrão = restaurar o padrão. Mantém as demais opções. */
  async setModel(userId: string, model: string): Promise<AssistantSettings> {
    if (!(await this.available()).includes(model)) {
      throw new BadRequestException({ code: 'VALIDATION', message: 'Modelo não disponível' });
    }
    const state = await this.load(userId);
    return this.persist(userId, { ...state, model: model === CHAT_MODEL ? null : model });
  }

  /** Liga/desliga as ações e/ou a confirmação prévia. Campos ausentes são mantidos. */
  async setActions(
    userId: string,
    patch: { actionsEnabled?: boolean; confirmBeforeAction?: boolean },
  ): Promise<AssistantSettings> {
    const state = await this.load(userId);
    return this.persist(userId, {
      ...state,
      actionsEnabled: patch.actionsEnabled ?? state.actionsEnabled,
      confirmBeforeAction: patch.confirmBeforeAction ?? state.confirmBeforeAction,
    });
  }

  /** Restaura a persona padrão (modelo e opções de ações são mantidos). */
  async reset(userId: string): Promise<AssistantSettings> {
    const state = await this.load(userId);
    return this.persist(userId, { ...state, persona: null });
  }
}

interface SettingsState {
  persona: string | null;
  model: string | null;
  actionsEnabled: boolean;
  confirmBeforeAction: boolean;
}
