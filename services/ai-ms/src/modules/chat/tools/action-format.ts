import { z } from 'zod';
import type { CategoryNodeDto, CategoryTreeDto } from '@finance/contracts';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { fromCents, toCents } from './money';
import { sanitizeText } from './sanitize';
import type { ToolContext } from './tool.types';

/**
 * Valor monetário vindo do modelo → string decimal "1500.00". Aceita número (12.5), "12.50",
 * "12,5" e "1.500,00" (pt-BR). Sempre via centavos inteiros — nunca float.
 */
export function normalizeMoney(raw: string | number): string | null {
  let text = typeof raw === 'number' ? String(raw) : raw.trim().replace(/^R\$\s*/i, '');
  if (!text) return null;
  if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  return fromCents(toCents(text));
}

/** Campo monetário do schema das tools. `allowZero` (limite de cartão) aceita 0. */
export function moneyField(allowZero = false) {
  return z.union([z.string(), z.number()]).transform((value, ctx) => {
    const normalized = normalizeMoney(value);
    if (normalized === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'valor monetário inválido (use ex.: 49.90)' });
      return z.NEVER;
    }
    if (!allowZero && toCents(normalized) <= 0n) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'o valor deve ser maior que zero' });
      return z.NEVER;
    }
    return normalized;
  });
}

/** Data `YYYY-MM-DD` real (rejeita 2026-02-31). */
export const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'use o formato YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'data inexistente');

/** Convenção do sistema: `YYYY-MM-DD` ↔ instante UTC à meia-noite. */
export function dateToIso(date: string): string {
  return `${date}T00:00:00.000Z`;
}

/** `R$ 1.500,00` a partir de "1500.00". */
export function formatBrl(amount: string): string {
  const cents = toCents(amount);
  const [int, frac] = fromCents(cents < 0n ? -cents : cents).split('.') as [string, string];
  return `${cents < 0n ? '-' : ''}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${frac}`;
}

/** `dd/mm/aaaa` a partir de `YYYY-MM-DD`. */
export function formatDate(date: string): string {
  const [y, m, d] = date.split('-') as [string, string, string];
  return `${d}/${m}/${y}`;
}

export interface NamedRef {
  id: string;
  name: string;
}
export interface CategoryRef extends NamedRef {
  type: 'expense' | 'income';
}

function flattenCategories(nodes: CategoryNodeDto[], prefix = ''): CategoryRef[] {
  return nodes.flatMap((n) => {
    const name = sanitizeText(prefix ? `${prefix} > ${n.name}` : n.name);
    return [{ id: n.id, name, type: n.type }, ...flattenCategories(n.children, n.name)];
  });
}

export async function fetchCategories(api: FinanceApiClient, ctx: ToolContext): Promise<CategoryRef[]> {
  const tree = await api.get<CategoryTreeDto>('/categories', { bearer: ctx.bearer, signal: ctx.signal });
  if (!tree || !Array.isArray(tree.expense) || !Array.isArray(tree.income)) {
    throw new FinanceApiError('DATA_UNAVAILABLE');
  }
  return [...flattenCategories(tree.expense), ...flattenCategories(tree.income)];
}

const namedList = z.array(z.object({ id: z.string(), name: z.string() }));

async function fetchNamed(api: FinanceApiClient, path: string, ctx: ToolContext): Promise<NamedRef[]> {
  const raw = await api.get<unknown>(path, { bearer: ctx.bearer, signal: ctx.signal });
  const parsed = namedList.safeParse(raw);
  if (!parsed.success) throw new FinanceApiError('DATA_UNAVAILABLE');
  return parsed.data.map((r) => ({ id: r.id, name: sanitizeText(r.name) }));
}

export const fetchAccounts = (api: FinanceApiClient, ctx: ToolContext) => fetchNamed(api, '/accounts', ctx);
export const fetchCards = (api: FinanceApiClient, ctx: ToolContext) => fetchNamed(api, '/cards', ctx);
