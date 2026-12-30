import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportRunsView } from './import-runs-view';

const api = vi.hoisted(() => ({ listPluggyRuns: vi.fn() }));
const push = vi.hoisted(() => vi.fn());

vi.mock('./pluggy-sync-api', () => api);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  api.listPluggyRuns.mockReset();
  push.mockReset();
});

function renderView() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ImportRunsView />
    </QueryClientProvider>,
  );
}

describe('ImportRunsView', () => {
  it('lists runs and navigates to the detail when a row is clicked', async () => {
    api.listPluggyRuns.mockResolvedValue({
      items: [
        {
          id: 'run-1',
          trigger: 'scheduled',
          status: 'partial',
          startedAt: '2026-12-28T03:00:00.000Z',
          finishedAt: '2026-12-28T03:01:00.000Z',
          counts: { imported: 12, updated: 1, removed: 0, duplicate: 3, error: 1 },
        },
      ],
      page: 1,
      pageSize: 20,
      totalItems: 1,
      totalPages: 1,
    });
    renderView();

    expect(await screen.findByText('Agendada')).toBeInTheDocument();
    expect(screen.getByText('Parcial')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Agendada'));
    expect(push).toHaveBeenCalledWith('/configuracoes/importacoes-pluggy/run-1');
  });

  it('shows an empty state', async () => {
    api.listPluggyRuns.mockResolvedValue({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
      totalPages: 0,
    });
    renderView();
    expect(await screen.findByText('Nenhuma importação executada ainda.')).toBeInTheDocument();
  });
});
