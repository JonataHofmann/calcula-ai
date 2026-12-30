import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../services/api-client';
import { ImportRunDetailView } from './import-run-detail-view';

const api = vi.hoisted(() => ({
  getPluggyRun: vi.fn(),
  listPluggyRunEntries: vi.fn(),
  getPluggyRunItemPayload: vi.fn(),
}));
const accountsApi = vi.hoisted(() => ({ listAccounts: vi.fn() }));
const cardsApi = vi.hoisted(() => ({ listCards: vi.fn() }));
const categoriesApi = vi.hoisted(() => ({ listCategories: vi.fn() }));

vi.mock('./pluggy-sync-api', () => api);
vi.mock('../accounts/accounts-api', () => accountsApi);
vi.mock('../cards/cards-api', () => cardsApi);
vi.mock('../categories/categories-api', () => categoriesApi);

afterEach(() => {
  cleanup();
  [api, accountsApi, cardsApi, categoriesApi].forEach((o) =>
    Object.values(o).forEach((m) => m.mockReset()),
  );
});

const RUN = {
  id: 'run-1',
  trigger: 'manual' as const,
  status: 'success' as const,
  startedAt: '2026-12-28T03:00:00.000Z',
  finishedAt: '2026-12-28T03:01:00.000Z',
  counts: { imported: 2, updated: 0, removed: 0, duplicate: 1, error: 0 },
  errorCode: null,
  errorMessage: null,
  items: [],
};

function entry(id: string, description: string, amount: string) {
  return {
    id,
    action: 'created',
    transactionId: id,
    description,
    amount,
    date: '2026-12-27',
    type: 'expense',
    categoryId: 'cat-1',
    accountId: null,
    creditCardId: 'card-1',
    installmentNumber: null,
    installmentCount: null,
    reason: null,
  };
}

function setup() {
  accountsApi.listAccounts.mockResolvedValue([]);
  cardsApi.listCards.mockResolvedValue([{ id: 'card-1', name: 'Cartão Roxinho' }]);
  categoriesApi.listCategories.mockResolvedValue({
    expense: [{ id: 'cat-1', name: 'Mercado', children: [] }],
    income: [],
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ImportRunDetailView runId="run-1" />
    </QueryClientProvider>,
  );
}

describe('ImportRunDetailView', () => {
  it('shows the imported count equal to the rows of the "Importadas" tab', async () => {
    api.getPluggyRun.mockResolvedValue(RUN);
    api.listPluggyRunEntries.mockResolvedValue({
      items: [entry('e1', 'PADARIA X', '23.50'), entry('e2', 'MERCADO Y', '100.00')],
      page: 1,
      pageSize: 50,
      totalItems: 2,
      totalPages: 1,
    });
    setup();

    const tab = await screen.findByRole('tab', { name: 'Importadas (2)' });
    expect(tab).toHaveAttribute('aria-selected', 'true');
    const rows = await screen.findAllByRole('row');
    // header row + 2 entries
    expect(rows).toHaveLength(3);
    expect(screen.getByText('PADARIA X')).toBeInTheDocument();
    expect(within(rows[1]!).getByText(/23,50/)).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Cartão Roxinho')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Mercado')).toBeInTheDocument();
  });

  it('shows an empty state for a tab without entries and queries by action', async () => {
    api.getPluggyRun.mockResolvedValue(RUN);
    api.listPluggyRunEntries.mockResolvedValue({
      items: [],
      page: 1,
      pageSize: 50,
      totalItems: 0,
      totalPages: 0,
    });
    setup();

    fireEvent.click(await screen.findByRole('tab', { name: 'Duplicadas (1)' }));
    expect(await screen.findByText('Nenhuma transação nesta aba.')).toBeInTheDocument();
    expect(api.listPluggyRunEntries).toHaveBeenCalledWith('run-1', {
      action: 'duplicate',
      page: 1,
      pageSize: 50,
    });
  });

  describe('raw JSON received from Pluggy', () => {
    const WITH_ITEM = {
      ...RUN,
      items: [
        {
          id: 'ri-1', itemId: 'it-1', institutionName: 'Inter', status: 'success' as const, refreshRequested: false,
          refreshOutcome: null, windowFrom: '2026-09-27', windowTo: '2026-12-29',
          counts: { imported: 1, updated: 0, removed: 0, duplicate: 0, error: 0 },
          errorCode: null, errorMessage: null, errorDetail: null,
        },
      ],
    };
    const emptyEntries = { items: [], page: 1, pageSize: 50, totalItems: 0, totalPages: 0 };

    it('opens the JSON exactly as received, only fetching it when asked', async () => {
      api.getPluggyRun.mockResolvedValue(WITH_ITEM);
      api.listPluggyRunEntries.mockResolvedValue(emptyEntries);
      api.getPluggyRunItemPayload.mockResolvedValue({
        runItemId: 'ri-1', runId: 'run-1', receivedAt: '2026-12-29T03:00:00.000Z',
        accounts: [{ pluggyAccountId: 'acc-1', type: 'CREDIT', name: 'Cartão', windowFrom: '2026-09-27', windowTo: '2026-12-29', error: null, transactions: [{ id: 't1', description: 'PADARIA', amount: 10 }] }],
      });
      setup();

      const button = await screen.findByRole('button', { name: 'Ver JSON recebido' });
      expect(api.getPluggyRunItemPayload).not.toHaveBeenCalled();
      fireEvent.click(button);

      const pre = await screen.findByLabelText('JSON recebido do Pluggy');
      expect(api.getPluggyRunItemPayload).toHaveBeenCalledWith('run-1', 'ri-1');
      expect(pre.textContent).toContain('"description": "PADARIA"');
      expect(screen.getByText(/1 conta\(s\) · 1 transação\(ões\)/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Baixar JSON' })).toBeInTheDocument();
    });

    it('explains when the JSON is no longer available (404 after the retention)', async () => {
      api.getPluggyRun.mockResolvedValue(WITH_ITEM);
      api.listPluggyRunEntries.mockResolvedValue(emptyEntries);
      api.getPluggyRunItemPayload.mockRejectedValue(new ApiError(404, 'not found'));
      setup();

      fireEvent.click(await screen.findByRole('button', { name: 'Ver JSON recebido' }));

      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/não está mais disponível/));
    });
  });
});
