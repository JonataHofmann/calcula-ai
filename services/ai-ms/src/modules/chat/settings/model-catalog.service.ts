import { Injectable, Logger } from '@nestjs/common';
import { chatModelOptions } from '../prompts/finance-agent.prompt';

const TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

/**
 * Modelos disponíveis para o chat: o padrão + `AI_CHAT_MODELS` + o que o 9Router lista em
 * `GET {AI_ROUTER_URL}/models` (formato OpenAI: `{ data: [{ id }] }`). Cache curto; se o router
 * estiver fora, usa só a lista local. É a allowlist usada para validar a escolha do usuário.
 */
@Injectable()
export class ModelCatalogService {
  private readonly logger = new Logger(ModelCatalogService.name);
  private cache: { at: number; ids: string[] } | null = null;

  async available(): Promise<string[]> {
    const local = chatModelOptions();
    const remote = await this.remoteModels();
    return [...new Set([...local, ...remote])];
  }

  private async remoteModels(): Promise<string[]> {
    if (this.cache && Date.now() - this.cache.at < TTL_MS) return this.cache.ids;
    const base = process.env.AI_ROUTER_URL;
    const key = process.env.AI_ROUTER_API_KEY;
    if (!base || !key) return [];
    try {
      const res = await fetch(`${base.replace(/\/$/, '')}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
      const ids = (body.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 100)
        .sort();
      this.cache = { at: Date.now(), ids };
      return ids;
    } catch (error) {
      this.logger.warn(`falha ao listar modelos do router cause=${error instanceof Error ? error.name : 'unknown'}`);
      // Cache negativo curto para não martelar um router fora do ar.
      this.cache = { at: Date.now() - TTL_MS + 30_000, ids: [] };
      return [];
    }
  }
}
