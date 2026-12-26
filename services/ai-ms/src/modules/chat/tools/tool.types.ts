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
  | 'DUPLICATE_ACTION'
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

/** Requisição ao api montada pelo servidor para uma ação confirmada. */
export interface ActionRequest {
  method: 'POST';
  path: string;
  body: unknown;
  /** Texto exibido ao usuário quando a ação for concluída (ex.: 'Despesa "Mercado" criada.'). */
  successMessage: string;
}

export interface ActionField {
  label: string;
  value: string;
}

/** Ação validada, com nomes resolvidos para o usuário conferir, pronta para confirmar/executar. */
export interface PreparedAction {
  /** Ex.: "Criar despesa". */
  title: string;
  fields: ActionField[];
  request: ActionRequest;
}

/**
 * Tool de ESCRITA. Nunca executa sozinha: `prepare` valida, resolve nomes (categoria/conta/cartão)
 * e devolve o que SERIA feito; quem executa é o ChatActionsService (após confirmação do usuário,
 * ou direto se o usuário desligou a confirmação). Só entra no turno com "ações" ligadas.
 */
export interface ChatWriteTool<I = unknown> {
  name: string;
  description: string;
  input: ZodType<I, ZodTypeDef, unknown>;
  prepare(input: I, ctx: ToolContext): Promise<PreparedAction>;
}

export function isWriteTool(tool: ChatTool | ChatWriteTool): tool is ChatWriteTool {
  return typeof (tool as ChatWriteTool).prepare === 'function';
}
