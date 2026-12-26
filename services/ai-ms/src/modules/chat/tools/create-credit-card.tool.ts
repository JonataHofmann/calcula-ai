import { z } from 'zod';
import { CARD_BRANDS, findCardBrand } from '@finance/contracts';
import { fetchCards, formatBrl, moneyField } from './action-format';
import { FinanceApiClient } from './finance-api.client';
import { sanitizeText } from './sanitize';
import { ActionInputError } from './tool-registry';
import type { ChatWriteTool, PreparedAction } from './tool.types';

const BRAND_IDS = CARD_BRANDS.map((b) => b.id) as [string, ...string[]];
const day = z.number().int().min(1).max(31);

const input = z.object({
  name: z.string().trim().min(1, 'nome obrigatório').max(60),
  lastDigits: z.string().regex(/^\d{4}$/, 'informe os 4 últimos dígitos').describe('4 últimos dígitos do cartão'),
  closingDay: day.describe('Dia de fechamento da fatura (1-31)'),
  dueDay: day.describe('Dia de vencimento da fatura (1-31)'),
  limit: moneyField(true).describe('Limite do cartão em reais (ex.: 5000.00)'),
  brandId: z.enum(BRAND_IDS).describe(`Bandeira: ${CARD_BRANDS.map((b) => `${b.id} (${b.name})`).join(', ')}`),
});
export type CreateCreditCardToolInput = z.infer<typeof input>;

export function createCreateCreditCardTool(api: FinanceApiClient): ChatWriteTool<CreateCreditCardToolInput> {
  return {
    name: 'create_credit_card',
    description:
      'Cria um cartão de crédito. Precisa de nome, 4 últimos dígitos, dia de fechamento, dia de vencimento, limite e bandeira; ' +
      'se faltar qualquer um, pergunte ao usuário antes de chamar.',
    input,
    async prepare(args, ctx): Promise<PreparedAction> {
      const cards = await fetchCards(api, ctx);
      const name = sanitizeText(args.name, 60);
      if (cards.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        throw new ActionInputError(`já existe um cartão chamado "${name}"; avise o usuário em vez de criar duplicado`);
      }
      return {
        title: 'Criar cartão de crédito',
        fields: [
          { label: 'Nome', value: name },
          { label: 'Bandeira', value: findCardBrand(args.brandId)?.name ?? args.brandId },
          { label: 'Final', value: args.lastDigits },
          { label: 'Limite', value: formatBrl(args.limit) },
          { label: 'Fechamento', value: `dia ${args.closingDay}` },
          { label: 'Vencimento', value: `dia ${args.dueDay}` },
        ],
        request: {
          method: 'POST',
          path: '/cards',
          body: {
            name: args.name,
            lastDigits: args.lastDigits,
            closingDay: args.closingDay,
            dueDay: args.dueDay,
            limit: args.limit,
            brandId: args.brandId,
          },
          successMessage: `Cartão "${name}" criado.`,
        },
      };
    },
  };
}
