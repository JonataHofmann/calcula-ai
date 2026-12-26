import type { ZodType, ZodTypeDef } from 'zod';
import type { AuthenticatedUser } from '@finance/contracts';

/** Contexto de execução: identidade vem SEMPRE do JWT; nenhuma tool recebe userId do modelo. */
export interface ToolContext {
  user: AuthenticatedUser;
  /** JWT do usuário, repassado ao api. Nunca vai ao modelo nem aos logs. */
  bearer: string;
  signal?: AbortSignal;
}

export type ToolErrorCode =
  | 'VALIDATION'
  | 'UNKNOWN_TOOL'
  | 'UNAUTHENTICATED'
  | 'DATA_UNAVAILABLE'
  | 'NOT_FOUND'
  | 'TOOL_LIMIT_REACHED'
  | 'INTERNAL';

export type ToolResult =
  | { ok: true; data: unknown }
  | { ok: false; code: ToolErrorCode; message: string };

/** Tool somente-leitura exposta ao agente. `input` é o schema Zod (fonte do JSON Schema). */
export interface ChatTool<I = unknown> {
  name: string;
  /** Linguagem natural: o modelo escolhe a tool por esta descrição. */
  description: string;
  /** Entrada pode ter defaults (tipo de entrada ≠ de saída), por isso o 3º parâmetro `unknown`. */
  input: ZodType<I, ZodTypeDef, unknown>;
  execute(input: I, ctx: ToolContext): Promise<unknown>;
}
