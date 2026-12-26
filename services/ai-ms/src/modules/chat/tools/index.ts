import type { FinanceApiClient } from './finance-api.client';
import { createComparePeriodsTool } from './compare-periods.tool';
import { createGetAccountOverviewTool } from './get-account-overview.tool';
import { createGetCardOverviewTool } from './get-card-overview.tool';
import { createGetForecastTool } from './get-forecast.tool';
import { createGetSpendingSummaryTool } from './get-spending-summary.tool';
import { createCreateAccountTool } from './create-account.tool';
import { createCreateCategoryTool } from './create-category.tool';
import { createCreateCreditCardTool } from './create-credit-card.tool';
import { createCreateTransactionTool } from './create-transaction.tool';
import { createListCategoriesTool } from './list-categories.tool';
import { createListTransactionsTool } from './list-transactions.tool';
import { createSimulatePlanTool } from './simulate-plan.tool';
import type { ChatTool, ChatWriteTool } from './tool.types';

/**
 * Catálogo de tools do assistente (contracts/tools.md): leitura sempre; escrita (criar) só é
 * oferecida ao modelo quando o usuário liga "permitir ações" (ver ToolRegistry.specs).
 */
export function buildChatTools(api: FinanceApiClient): Array<ChatTool | ChatWriteTool> {
  return [
    createGetSpendingSummaryTool(api),
    createListTransactionsTool(api),
    createListCategoriesTool(api),
    createGetCardOverviewTool(api),
    createGetAccountOverviewTool(api),
    createComparePeriodsTool(api),
    createGetForecastTool(api),
    createSimulatePlanTool(),
    createCreateTransactionTool(api),
    createCreateCategoryTool(api),
    createCreateAccountTool(api),
    createCreateCreditCardTool(api),
  ] as Array<ChatTool | ChatWriteTool>;
}
