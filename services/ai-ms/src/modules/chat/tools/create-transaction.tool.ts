import { z } from 'zod';
import { fromCents, toCents, splitEvenly } from './money';
import {
  dateField,
  dateToIso,
  fetchAccounts,
  fetchCards,
  fetchCategories,
  formatBrl,
  formatDate,
  moneyField,
} from './action-format';
import { FinanceApiClient } from './finance-api.client';
import { sanitizeText } from './sanitize';
import { ActionInputError } from './tool-registry';
import type { ChatWriteTool, PreparedAction } from './tool.types';
import { todayInSaoPaulo } from '../prompts/finance-agent.prompt';

const input = z
  .object({
    type: z.enum(['expense', 'income']).describe('despesa (expense) ou receita (income)'),
    description: z.string().trim().min(1, 'descrição obrigatória').max(120),
    amount: moneyField().optional().describe('Valor em reais (ex.: 49.90). Em compra parcelada é o valor de CADA parcela'),
    totalAmount: moneyField().optional().describe('Só para parcelada: valor TOTAL (alternativa a amount)'),
    date: dateField.optional().describe('YYYY-MM-DD: vencimento (conta) ou data da compra (cartão). Padrão: hoje'),
    categoryId: z.string().uuid('categoryId obrigatório: obtenha com list_categories').describe('id da categoria (list_categories); deve ser do mesmo tipo da transação'),
    accountId: z.string().uuid().optional().describe('id da conta (get_account_overview). Informe conta OU cartão'),
    creditCardId: z.string().uuid().optional().describe('id do cartão (get_card_overview). Informe conta OU cartão'),
    recurrence: z.enum(['single', 'fixed', 'installment']).default('single').describe('avulsa, fixa (mensal) ou parcelada'),
    installmentCount: z.number().int().min(2).max(120).optional().describe('Só parcelada: nº de parcelas'),
    endDate: dateField.optional().describe('Só fixa: data final (opcional)'),
    paid: z.boolean().optional().describe('Só avulsa em CONTA: true se já foi pago/recebido'),
    notes: z.string().trim().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (!v.accountId === !v.creditCardId) issue('accountId', 'informe conta OU cartão (exatamente um): pergunte ao usuário');
    if (v.recurrence === 'installment') {
      if (!v.installmentCount) issue('installmentCount', 'informe o número de parcelas: pergunte ao usuário');
      if ((v.amount === undefined) === (v.totalAmount === undefined)) {
        issue('amount', 'informe o valor da parcela OU o valor total (apenas um): pergunte ao usuário');
      }
    } else {
      if (v.amount === undefined) issue('amount', 'valor obrigatório: pergunte ao usuário');
      if (v.totalAmount !== undefined) issue('totalAmount', 'totalAmount só vale para parcelada');
      if (v.installmentCount !== undefined) issue('installmentCount', 'installmentCount só vale para parcelada');
    }
    if (v.recurrence !== 'fixed' && v.endDate) issue('endDate', 'endDate só vale para fixa');
    if (v.recurrence === 'fixed' && v.endDate && v.date && v.endDate < v.date) issue('endDate', 'data final anterior ao vencimento');
    if (v.paid && (v.recurrence !== 'single' || v.creditCardId)) issue('paid', 'paid só vale para avulsa em conta');
  });
export type CreateTransactionInput = z.infer<typeof input>;

const RECURRENCE_LABEL = { single: 'Avulsa', fixed: 'Fixa (mensal)', installment: 'Parcelada' } as const;

export function createCreateTransactionTool(api: FinanceApiClient): ChatWriteTool<CreateTransactionInput> {
  return {
    name: 'create_transaction',
    description:
      'Cria UMA despesa ou receita (avulsa, fixa ou parcelada) em uma conta ou cartão. ' +
      'Antes de chamar, tenha TODOS os dados: tipo, descrição, valor, categoria (id via list_categories), conta OU cartão ' +
      '(id via get_account_overview/get_card_overview); se faltar algo, pergunte ao usuário em vez de chamar. ' +
      'Não executa sozinha: o usuário confirma (ou não) conforme as configurações dele.',
    input,
    async prepare(args, ctx): Promise<PreparedAction> {
      const [categories, accounts, cards] = await Promise.all([
        fetchCategories(api, ctx),
        args.accountId ? fetchAccounts(api, ctx) : Promise.resolve([]),
        args.creditCardId ? fetchCards(api, ctx) : Promise.resolve([]),
      ]);

      const category = categories.find((c) => c.id === args.categoryId);
      if (!category) throw new ActionInputError('categoryId não encontrado: chame list_categories e use um id da lista');
      if (category.type !== args.type) {
        throw new ActionInputError(
          `a categoria "${category.name}" é de ${category.type === 'expense' ? 'despesa' : 'receita'}; escolha uma categoria do mesmo tipo da transação`,
        );
      }
      const account = args.accountId ? accounts.find((a) => a.id === args.accountId) : undefined;
      if (args.accountId && !account) throw new ActionInputError('accountId não encontrado: use um id de get_account_overview');
      const card = args.creditCardId ? cards.find((c) => c.id === args.creditCardId) : undefined;
      if (args.creditCardId && !card) throw new ActionInputError('creditCardId não encontrado: use um id de get_card_overview');

      const date = args.date ?? todayInSaoPaulo();
      const iso = dateToIso(date);
      const base = {
        type: args.type,
        description: args.description,
        dueDate: iso,
        categoryId: args.categoryId,
        notes: args.notes || undefined,
        accountId: args.accountId,
        creditCardId: args.creditCardId,
        // Cartão: o campo é a DATA DA COMPRA; o api recalcula o vencimento da fatura.
        ...(card ? { purchaseDate: iso } : {}),
      };

      let body: Record<string, unknown>;
      const fields: PreparedAction['fields'] = [];
      const noun = args.type === 'expense' ? 'Despesa' : 'Receita';
      fields.push({ label: 'Descrição', value: sanitizeText(args.description, 120) });

      if (args.recurrence === 'installment') {
        const count = args.installmentCount as number;
        if (args.totalAmount !== undefined) {
          const parcels = splitEvenly(toCents(args.totalAmount), count);
          if (parcels.some((p) => p <= 0n)) throw new ActionInputError('valor total pequeno demais para o número de parcelas');
          fields.push({ label: 'Valor total', value: formatBrl(args.totalAmount) });
          fields.push({ label: 'Parcelas', value: `${count}x de ~${formatBrl(fromCents(parcels[0] as bigint))}` });
          body = { ...base, recurrence: 'installment', installmentCount: count, totalAmount: args.totalAmount };
        } else {
          const per = args.amount as string;
          fields.push({ label: 'Parcelas', value: `${count}x de ${formatBrl(per)}` });
          body = { ...base, recurrence: 'installment', installmentCount: count, amount: per };
        }
      } else if (args.recurrence === 'fixed') {
        fields.push({ label: 'Valor', value: `${formatBrl(args.amount as string)} por mês` });
        body = { ...base, recurrence: 'fixed', amount: args.amount, endDate: args.endDate ? dateToIso(args.endDate) : null };
      } else {
        fields.push({ label: 'Valor', value: formatBrl(args.amount as string) });
        body = { ...base, recurrence: 'single', amount: args.amount, ...(args.paid ? { paid: true } : {}) };
      }

      fields.push({ label: 'Tipo', value: `${noun} · ${RECURRENCE_LABEL[args.recurrence]}` });
      fields.push({ label: card ? 'Data da compra' : 'Vencimento', value: formatDate(date) });
      if (args.endDate) fields.push({ label: 'Até', value: formatDate(args.endDate) });
      fields.push({ label: 'Categoria', value: category.name });
      fields.push({ label: card ? 'Cartão' : 'Conta', value: (card ?? account)!.name });
      if (args.paid) fields.push({ label: 'Situação', value: args.type === 'expense' ? 'Já paga' : 'Já recebida' });
      if (args.notes) fields.push({ label: 'Observações', value: sanitizeText(args.notes, 500) });

      return {
        title: `Criar ${noun.toLowerCase()}`,
        fields,
        request: {
          method: 'POST',
          path: '/transactions',
          body,
          successMessage: `${noun} "${sanitizeText(args.description, 60)}" criada.`,
        },
      };
    },
  };
}
