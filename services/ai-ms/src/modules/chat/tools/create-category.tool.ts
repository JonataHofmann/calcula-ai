import { z } from 'zod';
import { colorTokenSchema, isIconKey } from '@finance/contracts';
import { fetchCategories } from './action-format';
import { FinanceApiClient } from './finance-api.client';
import { sanitizeText } from './sanitize';
import { ActionInputError } from './tool-registry';
import type { ChatWriteTool, PreparedAction } from './tool.types';

const DEFAULT_ICON = 'tag';
const DEFAULT_COLOR = 'primary';

const input = z.object({
  name: z.string().trim().min(1, 'nome obrigatório').max(60),
  type: z.enum(['expense', 'income']).describe('despesa ou receita (obrigatório para categoria raiz; em subcategoria vale o da categoria pai)'),
  parentCategoryId: z.string().uuid().optional().describe('Para criar SUBCATEGORIA: id da categoria raiz (list_categories)'),
  icon: z.string().optional().describe('Ícone lucide em kebab-case (ex.: "utensils", "car"). Omita para o padrão'),
  color: colorTokenSchema.optional().describe('Cor. Omita para o padrão'),
});
export type CreateCategoryToolInput = z.infer<typeof input>;

export function createCreateCategoryTool(api: FinanceApiClient): ChatWriteTool<CreateCategoryToolInput> {
  return {
    name: 'create_category',
    description:
      'Cria uma categoria de despesa/receita, ou uma subcategoria quando parentCategoryId é informado. ' +
      'Se faltar nome ou tipo, pergunte ao usuário. Ícone e cor são opcionais (escolha um ícone coerente com o nome ou omita).',
    input,
    async prepare(args, ctx): Promise<PreparedAction> {
      const categories = await fetchCategories(api, ctx);
      const icon = args.icon && isIconKey(args.icon) ? args.icon : DEFAULT_ICON;
      const color = args.color ?? DEFAULT_COLOR;
      const name = sanitizeText(args.name, 60);
      const typeLabel = args.type === 'expense' ? 'despesa' : 'receita';

      if (categories.some((c) => c.type === args.type && c.name.toLowerCase() === name.toLowerCase())) {
        throw new ActionInputError(`já existe uma categoria de ${typeLabel} chamada "${name}"; avise o usuário em vez de criar duplicada`);
      }

      const fields: PreparedAction['fields'] = [{ label: 'Nome', value: name }];
      let path = '/categories';
      let body: Record<string, unknown> = { name: args.name, type: args.type, icon, color };

      if (args.parentCategoryId) {
        const parent = categories.find((c) => c.id === args.parentCategoryId);
        if (!parent) throw new ActionInputError('parentCategoryId não encontrado: use um id de list_categories');
        if (parent.type !== args.type) throw new ActionInputError(`a categoria pai é de ${parent.type === 'expense' ? 'despesa' : 'receita'}`);
        path = `/categories/${parent.id}/subcategories`;
        body = { name: args.name, icon, color };
        fields.push({ label: 'Subcategoria de', value: parent.name });
      }
      fields.push({ label: 'Tipo', value: args.type === 'expense' ? 'Despesa' : 'Receita' });

      return {
        title: args.parentCategoryId ? 'Criar subcategoria' : 'Criar categoria',
        fields,
        request: { method: 'POST', path, body, successMessage: `Categoria "${name}" criada.` },
      };
    },
  };
}
