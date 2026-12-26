import { z } from 'zod';
import { BANKS, colorTokenSchema, findBank } from '@finance/contracts';
import { fetchAccounts } from './action-format';
import { FinanceApiClient } from './finance-api.client';
import { sanitizeText } from './sanitize';
import { ActionInputError } from './tool-registry';
import type { ChatWriteTool, PreparedAction } from './tool.types';

const BANK_IDS = BANKS.map((b) => b.id) as [string, ...string[]];

const input = z.object({
  name: z.string().trim().min(1, 'nome obrigatório').max(60),
  bankId: z.enum(BANK_IDS).describe(`Banco/instituição: ${BANKS.map((b) => `${b.id} (${b.name})`).join(', ')}. Use "other" se não estiver na lista`),
  color: colorTokenSchema.optional().describe('Cor. Omita para o padrão'),
});
export type CreateAccountToolInput = z.infer<typeof input>;

export function createCreateAccountTool(api: FinanceApiClient): ChatWriteTool<CreateAccountToolInput> {
  return {
    name: 'create_account',
    description:
      'Cria uma conta bancária/carteira. Precisa de nome e banco; se faltar algum, pergunte ao usuário (o banco pode ser "Outro").',
    input,
    async prepare(args, ctx): Promise<PreparedAction> {
      const accounts = await fetchAccounts(api, ctx);
      const name = sanitizeText(args.name, 60);
      if (accounts.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        throw new ActionInputError(`já existe uma conta chamada "${name}"; avise o usuário em vez de criar duplicada`);
      }
      return {
        title: 'Criar conta',
        fields: [
          { label: 'Nome', value: name },
          { label: 'Banco', value: findBank(args.bankId)?.name ?? args.bankId },
        ],
        request: {
          method: 'POST',
          path: '/accounts',
          body: { name: args.name, bankId: args.bankId, icon: 'landmark', color: args.color ?? 'primary' },
          successMessage: `Conta "${name}" criada.`,
        },
      };
    },
  };
}
