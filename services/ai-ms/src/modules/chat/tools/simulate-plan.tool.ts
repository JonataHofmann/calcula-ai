import { z } from 'zod';
import {
  allocateProportionally,
  ceilDiv,
  fromCents,
  percentOf,
  scaleByPermille,
  toCents,
} from './money';
import type { ChatTool } from './tool.types';

const money = z.string().regex(/^\d+(\.\d{1,2})?$/, 'Valor em reais com até 2 casas, ex.: 1500.00');
const name = z.string().trim().min(1).max(80);

const input = z
  .object({
    goalAmount: money.optional().describe('Meta de poupança/quitação em reais (use com `months`)'),
    months: z.number().int().min(1).max(120).optional().describe('Prazo em meses para a meta'),
    monthlySurplus: money
      .optional()
      .describe('Sobra mensal (receitas − despesas) obtida das consultas, para avaliar a viabilidade'),
    reductionPercent: z.number().min(0.1).max(100).optional().describe('Percentual de redução dos gastos mensais'),
    baselineByCategory: z
      .array(z.object({ name, monthlyAmount: money }))
      .max(30)
      .optional()
      .describe('Gasto mensal atual por categoria (valores vindos de get_spending_summary)'),
    categoryCuts: z
      .array(z.object({ name, percent: z.number().min(0.1).max(100) }))
      .max(30)
      .optional()
      .describe('Cortes explícitos por categoria, ex.: lazer pela metade = 50'),
  })
  .superRefine((v, ctx) => {
    const savings = v.goalAmount !== undefined && v.months !== undefined;
    const reduction = v.reductionPercent !== undefined && (v.baselineByCategory?.length ?? 0) > 0;
    if (!savings && !reduction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Informe (goalAmount + months) para meta de poupança OU (reductionPercent + baselineByCategory) para redução',
      });
    }
  });
export type SimulatePlanInput = z.infer<typeof input>;

const permille = (percent: number): number => Math.round(percent * 10);

function simulateSavings(v: SimulatePlanInput): Record<string, unknown> {
  const goal = toCents(v.goalAmount as string);
  const months = BigInt(v.months as number);
  const needed = ceilDiv(goal, months);
  const result: Record<string, unknown> = {
    kind: 'savings',
    goalAmount: fromCents(goal),
    months: v.months,
    monthlyNeeded: fromCents(needed),
    totalAccumulated: fromCents(needed * months),
  };
  if (v.monthlySurplus !== undefined) {
    const surplus = toCents(v.monthlySurplus);
    const feasible = surplus >= needed;
    result.monthlySurplus = fromCents(surplus);
    result.feasible = feasible;
    result.shortfall = fromCents(feasible ? 0n : needed - surplus);
    result.minMonthsAtSurplus = surplus > 0n ? Number(ceilDiv(goal, surplus)) : null;
    result.surplusSharePercent = surplus > 0n ? percentOf(needed, surplus) : null;
  }
  return result;
}

function simulateReduction(v: SimulatePlanInput): Record<string, unknown> {
  const items = (v.baselineByCategory ?? []).map((b) => ({ name: b.name, base: toCents(b.monthlyAmount) }));
  const total = items.reduce((a, i) => a + i.base, 0n);
  const target = scaleByPermille(total, permille(v.reductionPercent as number));
  const cuts = items.map(() => 0n);
  const explicit = new Set<number>();
  const warnings: string[] = [];

  for (const c of v.categoryCuts ?? []) {
    const idx = items.findIndex((i, n) => !explicit.has(n) && i.name.toLowerCase() === c.name.toLowerCase());
    if (idx < 0) {
      warnings.push(`Categoria não encontrada na base: ${c.name}`);
      continue;
    }
    explicit.add(idx);
    cuts[idx] = scaleByPermille(items[idx]!.base, permille(c.percent));
  }

  // Resto da meta distribuído proporcionalmente entre as demais, respeitando o teto de cada uma.
  let remaining = target - cuts.reduce((a, c) => a + c, 0n);
  const free = items.map((_, i) => i).filter((i) => !explicit.has(i));
  const open = new Set(free);
  while (remaining > 0n && open.size > 0) {
    const idxs = [...open];
    const alloc = allocateProportionally(remaining, idxs.map((i) => items[i]!.base - cuts[i]!));
    let progressed = 0n;
    idxs.forEach((i, n) => {
      const room = items[i]!.base - cuts[i]!;
      const add = alloc[n]! > room ? room : alloc[n]!;
      cuts[i] = cuts[i]! + add;
      progressed += add;
      if (cuts[i] === items[i]!.base) open.delete(i);
    });
    remaining -= progressed;
    if (progressed === 0n) break;
  }
  const uncovered = remaining > 0n ? remaining : 0n;
  const totalCut = cuts.reduce((a, c) => a + c, 0n);

  return {
    kind: 'reduction',
    baselineTotal: fromCents(total),
    reductionPercent: v.reductionPercent,
    targetSavingsPerMonth: fromCents(target),
    totalCut: fromCents(totalCut),
    uncovered: fromCents(uncovered),
    feasible: uncovered === 0n,
    cuts: items.map((i, n) => ({
      name: i.name,
      current: fromCents(i.base),
      cut: fromCents(cuts[n]!),
      newAmount: fromCents(i.base - cuts[n]!),
      cutPercent: percentOf(cuts[n]!, i.base),
    })),
    warnings,
  };
}

/** Tool PURA (sem rede/dados): metas e planos em centavos exatos — o modelo nunca faz a conta. */
export function createSimulatePlanTool(): ChatTool<SimulatePlanInput> {
  return {
    name: 'simulate_plan',
    description:
      'Calcula metas e planos com números exatos. (1) Meta de poupança/quitação: goalAmount + months (+ monthlySurplus para avaliar viabilidade) → valor mensal necessário, folga/falta e alternativas. ' +
      '(2) Redução de gastos: reductionPercent + baselineByCategory (gasto mensal atual por categoria) → corte por categoria que soma exatamente a meta; categoryCuts para cortes explícitos. ' +
      'SEMPRE use esta ferramenta para valores de metas e prazos em planos; nunca calcule de cabeça. Se informar goalAmount+months, o resultado é a meta de poupança.',
    input,
    async execute(args): Promise<unknown> {
      const savings = args.goalAmount !== undefined && args.months !== undefined;
      return savings ? simulateSavings(args) : simulateReduction(args);
    },
  };
}
