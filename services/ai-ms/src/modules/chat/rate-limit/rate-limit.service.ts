import { Logger } from '@nestjs/common';

export interface RateLimitOptions {
  /** Mensagens permitidas por janela. */
  max: number;
  windowSec: number;
}

export type AcquireResult =
  | { ok: true }
  | { ok: false; reason: 'RATE_LIMITED'; retryAfterSeconds: number }
  | { ok: false; reason: 'TURN_IN_PROGRESS' };

/**
 * Limite por usuário (FR-023): janela deslizante em memória + 1 turno concorrente.
 * Instância única hoje; trocar por Redis só se o ai-ms escalar horizontalmente (research R10).
 */
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);
  private readonly hits = new Map<string, number[]>();
  private readonly active = new Set<string>();

  constructor(
    private readonly opts: RateLimitOptions,
    private readonly now: () => number = Date.now,
  ) {}

  static optionsFromEnv(env: Record<string, string | undefined> = process.env): RateLimitOptions {
    const num = (v: string | undefined, d: number): number => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
    };
    return { max: num(env.CHAT_RATE_LIMIT_MAX, 20), windowSec: num(env.CHAT_RATE_LIMIT_WINDOW_SEC, 300) };
  }

  acquireTurn(userId: string): AcquireResult {
    if (this.active.has(userId)) return { ok: false, reason: 'TURN_IN_PROGRESS' };

    const now = this.now();
    const windowMs = this.opts.windowSec * 1000;
    const recent = (this.hits.get(userId) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= this.opts.max) {
      this.logger.warn('chat rate limit hit'); // sem identificar o usuário nem conteúdo
      this.hits.set(userId, recent);
      const oldest = recent[0] as number;
      return {
        ok: false,
        reason: 'RATE_LIMITED',
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
      };
    }
    recent.push(now);
    this.hits.set(userId, recent);
    this.active.add(userId);
    return { ok: true };
  }

  releaseTurn(userId: string): void {
    this.active.delete(userId);
  }
}
