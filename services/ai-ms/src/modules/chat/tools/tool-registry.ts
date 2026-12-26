import { zodToJsonSchema } from 'zod-to-json-schema';
import { AIAbortedError, type AIToolSpec } from '../../../common/ai-provider';
import { FinanceApiError } from './finance-api.client';
import {
  isWriteTool,
  type ChatTool,
  type ChatWriteTool,
  type PreparedAction,
  type ToolContext,
  type ToolErrorCode,
  type ToolResult,
} from './tool.types';

/** Tipagem frouxa de propósito: o tipo genérico de zodToJsonSchema estoura a instanciação (TS2589). */
const toJsonSchema = zodToJsonSchema as unknown as (
  schema: unknown,
  options: Record<string, unknown>,
) => Record<string, unknown>;

/** Teto de chamadas de tool por turno (R8). */
export const MAX_TOOL_CALLS_PER_TURN = 8;
/** Teto de AÇÕES (escrita) por turno: limita o estrago de um turno induzido por texto malicioso. */
export const MAX_WRITE_CALLS_PER_TURN = 5;

export type PrepareResult =
  | { ok: true; prepared: PreparedAction }
  | { ok: false; code: ToolErrorCode; message: string };

/** Entrada semanticamente inválida detectada ao preparar a ação (mensagem segura para o modelo). */
export class ActionInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionInputError';
  }
}

export class ToolRegistry {
  private readonly byName = new Map<string, ChatTool | ChatWriteTool>();

  constructor(tools: Array<ChatTool | ChatWriteTool>) {
    for (const t of tools) this.byName.set(t.name, t);
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  /** `true` para tools de escrita (nunca executadas por `run`, só preparadas). */
  isWrite(name: string): boolean {
    const tool = this.byName.get(name);
    return tool ? isWriteTool(tool) : false;
  }

  /**
   * Especificações enviadas ao modelo (JSON Schema derivado do Zod). Tools de escrita só são
   * oferecidas com `includeWrite` (usuário ligou "permitir ações"); sem isso o modelo nem as vê.
   */
  specs(opts: { includeWrite?: boolean } = {}): AIToolSpec[] {
    return [...this.byName.values()]
      .filter((t) => opts.includeWrite || !isWriteTool(t))
      .map((t) => {
        const schema = toJsonSchema(t.input, { target: 'openApi3', $refStrategy: 'none' });
        delete schema.$schema;
        return { name: t.name, description: t.description, parameters: schema };
      });
  }

  /** Sessão de um turno: aplica o teto de chamadas. */
  session(ctx: ToolContext, maxCalls = MAX_TOOL_CALLS_PER_TURN): ToolSession {
    return new ToolSession(this, ctx, maxCalls);
  }

  private parseArgs(
    tool: ChatTool | ChatWriteTool,
    rawArgs: string,
  ): { ok: true; args: unknown } | { ok: false; code: ToolErrorCode; message: string } {
    let parsedArgs: unknown;
    try {
      parsedArgs = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return { ok: false, code: 'VALIDATION', message: 'Argumentos não são um JSON válido' };
    }
    const parsed = tool.input.safeParse(parsedArgs);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
      return { ok: false, code: 'VALIDATION', message: issues.slice(0, 400) };
    }
    return { ok: true, args: parsed.data };
  }

  async run(name: string, rawArgs: string, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.byName.get(name);
    // Escrita nunca passa por aqui: só `prepare` + ChatActionsService.
    if (!tool || isWriteTool(tool)) {
      return { ok: false, code: 'UNKNOWN_TOOL', message: `Ferramenta desconhecida: ${name}` };
    }

    const parsed = this.parseArgs(tool, rawArgs);
    if (!parsed.ok) return parsed;

    try {
      return { ok: true, data: await tool.execute(parsed.args, ctx) };
    } catch (error) {
      if (error instanceof AIAbortedError) throw error;
      if (error instanceof FinanceApiError) {
        return { ok: false, code: error.code, message: friendly(error.code) };
      }
      // Detalhes internos nunca vão ao modelo.
      return { ok: false, code: 'INTERNAL', message: 'Falha interna ao executar a ferramenta' };
    }
  }

  /** Valida os argumentos de uma tool de escrita e monta a ação (sem executar nada). */
  async prepare(name: string, rawArgs: string, ctx: ToolContext): Promise<PrepareResult> {
    const tool = this.byName.get(name);
    if (!tool || !isWriteTool(tool)) {
      return { ok: false, code: 'UNKNOWN_TOOL', message: `Ferramenta desconhecida: ${name}` };
    }

    const parsed = this.parseArgs(tool, rawArgs);
    if (!parsed.ok) return parsed;

    try {
      return { ok: true, prepared: await tool.prepare(parsed.args, ctx) };
    } catch (error) {
      if (error instanceof AIAbortedError) throw error;
      if (error instanceof ActionInputError) return { ok: false, code: 'VALIDATION', message: error.message };
      if (error instanceof FinanceApiError) {
        return { ok: false, code: error.code, message: friendly(error.code) };
      }
      return { ok: false, code: 'INTERNAL', message: 'Falha interna ao preparar a ação' };
    }
  }
}

export class ToolSession {
  private calls = 0;
  private writeCalls = 0;
  private readonly seenWrites = new Set<string>();

  constructor(
    private readonly registry: ToolRegistry,
    private readonly ctx: ToolContext,
    private readonly maxCalls: number,
  ) {}

  get callCount(): number {
    return this.calls;
  }

  async execute(name: string, rawArgs: string): Promise<ToolResult> {
    if (this.calls >= this.maxCalls) {
      return { ok: false, code: 'TOOL_LIMIT_REACHED', message: 'Limite de consultas do turno atingido' };
    }
    this.calls += 1;
    return this.registry.run(name, rawArgs, this.ctx);
  }

  /** Prepara uma ação de escrita aplicando os tetos do turno e barrando a mesma ação repetida. */
  async prepare(name: string, rawArgs: string): Promise<PrepareResult> {
    if (this.calls >= this.maxCalls || this.writeCalls >= MAX_WRITE_CALLS_PER_TURN) {
      return { ok: false, code: 'TOOL_LIMIT_REACHED', message: 'Limite de ações do turno atingido' };
    }
    this.calls += 1;
    const key = `${name}:${rawArgs.replace(/\s+/g, '')}`;
    if (this.seenWrites.has(key)) {
      return { ok: false, code: 'DUPLICATE_ACTION', message: 'Esta mesma ação já foi proposta neste turno' };
    }
    const result = await this.registry.prepare(name, rawArgs, this.ctx);
    if (result.ok) {
      this.seenWrites.add(key);
      this.writeCalls += 1;
    }
    return result;
  }
}

function friendly(code: FinanceApiError['code']): string {
  switch (code) {
    case 'UNAUTHENTICATED':
      return 'Sessão expirada';
    case 'NOT_FOUND':
      return 'Dado não encontrado';
    case 'VALIDATION':
      return 'Parâmetros inválidos para a consulta';
    default:
      return 'Os dados financeiros estão temporariamente indisponíveis';
  }
}
