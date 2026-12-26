import { z } from 'zod';
import { moneyAmountSchema } from '../common/money.js';

const yearMonth = z.string().regex(/^\d{4}-\d{2}$/, 'Use o formato YYYY-MM');

/** Visão de cartões (leitura): fatura aberta, limite usado/disponível e parcelas. */
export const cardsOverviewQuerySchema = z.object({
  month: yearMonth.optional(),
});
export type CardsOverviewQuery = z.infer<typeof cardsOverviewQuerySchema>;

export const cardOverviewSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  lastDigits: z.string(),
  limit: moneyAmountSchema,
  openInvoice: z.object({
    month: yearMonth,
    total: moneyAmountSchema,
    closingDate: z.string().datetime(),
    dueDate: z.string().datetime(),
  }),
  limitUsed: moneyAmountSchema,
  limitAvailable: moneyAmountSchema,
  upcomingInstallments: z.object({
    monthTotal: moneyAmountSchema,
    nextMonthsTotal: z.array(z.object({ month: yearMonth, total: moneyAmountSchema })),
  }),
});
export type CardOverview = z.infer<typeof cardOverviewSchema>;

export const cardsOverviewResponseSchema = z.object({ cards: z.array(cardOverviewSchema) });
export type CardsOverviewResponse = z.infer<typeof cardsOverviewResponseSchema>;
