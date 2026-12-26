import { z } from 'zod';
import { moneyAmountSchema } from '../common/money.js';
import { transactionTypeSchema } from './transaction.js';

const yearMonth = z.string().regex(/^\d{4}-\d{2}$/, 'Use o formato YYYY-MM');

/** Agrupamentos suportados pelo resumo de transações (leitura, usado pelo assistente). */
export const summaryGroupBySchema = z.enum(['category', 'month', 'account', 'card']);
export type SummaryGroupBy = z.infer<typeof summaryGroupBySchema>;

/** Intervalo máximo (meses) aceito por consulta de resumo. */
export const SUMMARY_MAX_MONTHS = 24;

export const summaryQuerySchema = z
  .object({
    from: yearMonth,
    to: yearMonth,
    groupBy: summaryGroupBySchema.default('category'),
    type: transactionTypeSchema.optional(),
    categoryId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    creditCardId: z.string().uuid().optional(),
    limit: z.preprocess(
      (v) => (typeof v === 'string' ? Number(v) : v),
      z.number().int().min(1).max(50).default(20),
    ),
  })
  .superRefine((q, ctx) => {
    const [fy, fm] = q.from.split('-').map(Number) as [number, number];
    const [ty, tm] = q.to.split('-').map(Number) as [number, number];
    const span = (ty - fy) * 12 + (tm - fm) + 1;
    if (span < 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: '`to` deve ser ≥ `from`' });
    if (span > SUMMARY_MAX_MONTHS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: `Intervalo máximo de ${SUMMARY_MAX_MONTHS} meses`,
      });
    }
  });
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

export const summaryGroupSchema = z.object({
  key: z.string(),
  label: z.string(),
  total: moneyAmountSchema,
  /** Percentual (string, 1 casa decimal) sobre o total do tipo filtrado. */
  share: z.string().regex(/^\d+\.\d$/),
  count: z.number().int().nonnegative(),
});
export type SummaryGroup = z.infer<typeof summaryGroupSchema>;

export const summaryResponseSchema = z.object({
  period: z.object({ from: yearMonth, to: yearMonth }),
  groupBy: summaryGroupBySchema,
  totals: z.object({ income: moneyAmountSchema, expense: moneyAmountSchema, net: moneyAmountSchema }),
  groups: z.array(summaryGroupSchema),
  /** true quando `limit` cortou grupos. */
  truncated: z.boolean(),
});
export type SummaryResponse = z.infer<typeof summaryResponseSchema>;
