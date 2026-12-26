import { z } from 'zod';
import type { CategoryNodeDto, CategoryTreeDto } from '@finance/contracts';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { sanitizeText } from './sanitize';
import type { ChatTool } from './tool.types';

const input = z.object({
  type: z.enum(['expense', 'income']).optional().describe('Filtra categorias de despesa ou de receita'),
});
export type ListCategoriesInput = z.infer<typeof input>;

interface FlatCategory {
  id: string;
  name: string;
  type: 'expense' | 'income';
}

function flatten(nodes: CategoryNodeDto[], prefix = ''): FlatCategory[] {
  return nodes.flatMap((n) => {
    const name = sanitizeText(prefix ? `${prefix} > ${n.name}` : n.name);
    return [{ id: n.id, name, type: n.type }, ...flatten(n.children, n.name)];
  });
}

export function createListCategoriesTool(api: FinanceApiClient): ChatTool<ListCategoriesInput> {
  return {
    name: 'list_categories',
    description:
      'Lista as categorias do usuário (id e nome, subcategorias como "Pai > Filho"). Use para converter um nome de categoria ("mercado") em categoryId antes de filtrar outras consultas.',
    input,
    async execute(args, ctx): Promise<unknown> {
      const tree = await api.get<CategoryTreeDto>('/categories', { bearer: ctx.bearer, signal: ctx.signal });
      if (!tree || !Array.isArray(tree.expense) || !Array.isArray(tree.income)) {
        throw new FinanceApiError('DATA_UNAVAILABLE');
      }
      const all = [...flatten(tree.expense), ...flatten(tree.income)];
      const categories = args.type ? all.filter((c) => c.type === args.type) : all;
      return { empty: categories.length === 0, categories };
    },
  };
}
