import type { FinanceApiClient } from './finance-api.client';
import { createGetAccountOverviewTool } from './get-account-overview.tool';
import { createGetCardOverviewTool } from './get-card-overview.tool';
import { createGetSpendingSummaryTool } from './get-spending-summary.tool';
import { createListCategoriesTool } from './list-categories.tool';
import { createListTransactionsTool } from './list-transactions.tool';
import type { ChatTool } from './tool.types';

/** Catálogo de tools somente-leitura do assistente (contracts/tools.md). */
export function buildChatTools(api: FinanceApiClient): ChatTool[] {
  return [
    createGetSpendingSummaryTool(api),
    createListTransactionsTool(api),
    createListCategoriesTool(api),
    createGetCardOverviewTool(api),
    createGetAccountOverviewTool(api),
  ] as ChatTool[];
}
