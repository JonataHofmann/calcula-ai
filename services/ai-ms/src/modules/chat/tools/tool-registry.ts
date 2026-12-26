import { zodToJsonSchema } from 'zod-to-json-schema';
import { AIAbortedError, type AIToolSpec } from '../../../common/ai-provider';
import { FinanceApiError } from './finance-api.client';
import type { ChatTool, ToolContext, ToolResult } from './tool.types';

/** Tipagem frouxa de propósito: o tipo genérico de zodToJsonSchema estoura a instanciação (TS2589). */
const toJsonSchema = zodToJsonSchema as unknown as (
  schema: unknown,
  options: Record<string, unknown>,
) => Record<string, unknown>;

/** Teto de chamadas de tool por turno (R8). */
export const MAX_TOOL_CALLS_PER_TURN = 8;

export class ToolRegistry {
  private readonly byName = new Map<string, ChatTool>();

  constructor(tools: ChatTool[]) {
    for (const t of tools) this.byName.set(t.name, t);
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  /** Especificações enviadas ao modelo (JSON Schema derivado do Zod). */
  specs(): AIToolSpec[] {
    return [...this.byName.values()].map((t) => {
      const schema = toJsonSchema(t.input, { target: 'openApi3', $refStrategy: 'none' });
      delete schema.$schema;
      return { name: t.name, description: t.description, parameters: schema };
    });
  }

  /** Sessão de um turno: aplica o teto de chamadas. */
  session(ctx: ToolContext, maxCalls = MAX_TOOL_CALLS_PER_TURN): ToolSession {
    return new ToolSession(this, ctx, maxCalls);
  }

  async run(name: string, rawArgs: string, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.byName.get(name);
    if (!tool) return { ok: false, code: 'UNKNOWN_TOOL', message: `Ferramenta desconhecida: ${name}` };

    let parsedArgs: unknown;
    try {
      parsedArgs = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return { ok: false, code: 'VALIDATION', message: 'Argumentos não são um JSON válido' };
    }
    const parsed = tool.input.safeParse(parsedArgs);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
      return { ok: false, code: 'VALIDATION', message: issues.slice(0, 300) };
    }

    try {
      return { ok: true, data: await tool.execute(parsed.data, ctx) };
    } catch (error) {
      if (error instanceof AIAbortedError) throw error;
      if (error instanceof FinanceApiError) {
        return { ok: false, code: error.code, message: friendly(error.code) };
      }
      // Detalhes internos nunca vão ao modelo.
      return { ok: false, code: 'INTERNAL', message: 'Falha interna ao executar a ferramenta' };
    }
  }
}

export class ToolSession {
  private calls = 0;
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
