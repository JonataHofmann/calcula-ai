import type { FinanceApiClient } from './finance-api.client';
import { createComparePeriodsTool } from './compare-periods.tool';
import { createGetAccountOverviewTool } from './get-account-overview.tool';
import { createGetCardOverviewTool } from './get-card-overview.tool';
import { createGetForecastTool } from './get-forecast.tool';
import { createGetSpendingSummaryTool } from './get-spending-summary.tool';
import { createListCategoriesTool } from './list-categories.tool';
import { createListTransactionsTool } from './list-transactions.tool';
import { createSimulatePlanTool } from './simulate-plan.tool';
import type { ChatTool } from './tool.types';

/** Catálogo de tools somente-leitura do assistente (contracts/tools.md). */
export function buildChatTools(api: FinanceApiClient): ChatTool[] {
  return [
    createGetSpendingSummaryTool(api),
    createListTransactionsTool(api),
    createListCategoriesTool(api),
    createGetCardOverviewTool(api),
    createGetAccountOverviewTool(api),
    createComparePeriodsTool(api),
    createGetForecastTool(api),
    createSimulatePlanTool(),
  ] as ChatTool[];
}
