import { z } from 'zod';
import { moneyAmountSchema } from '../common/money.js';

/** Visão de contas (leitura): posição e pendências do mês. */
export const accountsOverviewQuerySchema = z.object({
  /** Data de corte (ISO). Padrão: agora. */
  asOf: z.string().datetime().optional(),
});
export type AccountsOverviewQuery = z.infer<typeof accountsOverviewQuerySchema>;

export const accountOverviewSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  bankId: z.string(),
  /** Definição fixada na tarefa T040 (regra do dashboard portada para o api). */
  position: moneyAmountSchema,
  pendingIncomeThisMonth: moneyAmountSchema,
  pendingExpenseThisMonth: moneyAmountSchema,
});
export type AccountOverview = z.infer<typeof accountOverviewSchema>;

export const accountsOverviewResponseSchema = z.object({ accounts: z.array(accountOverviewSchema) });
export type AccountsOverviewResponse = z.infer<typeof accountsOverviewResponseSchema>;
