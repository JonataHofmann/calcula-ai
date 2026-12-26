import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssistantAction } from '@finance/contracts';
import { ApiError } from '../../services/api-client';
import { ActionCard } from './action-card';

const api = vi.hoisted(() => ({ confirmAssistantAction: vi.fn(), cancelAssistantAction: vi.fn() }));
vi.mock('./chat-api', () => api);

const pending: AssistantAction = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'create_transaction',
  status: 'pending',
  title: 'Criar despesa',
  fields: [
    { label: 'Descrição', value: 'Café' },
    { label: 'Valor', value: 'R$ 10,00' },
  ],
  resultMessage: null,
  createdAt: '2026-12-26T10:00:00.000Z',
};

afterEach(() => {
  cleanup();
  Object.values(api).forEach((m) => m.mockReset());
});

function renderIt(action: AssistantAction) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  render(
    <QueryClientProvider client={queryClient}>
      <ActionCard action={action} />
    </QueryClientProvider>,
  );
  return { invalidate };
}

describe('ActionCard', () => {
  it('shows exactly what will be created and the confirm/cancel buttons while pending', () => {
    renderIt(pending);
    expect(screen.getByText('Criar despesa')).toBeInTheDocument();
    expect(screen.getByText('Café')).toBeInTheDocument();
    expect(screen.getByText('R$ 10,00')).toBeInTheDocument();
    expect(screen.getByText('Aguardando sua confirmação')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
  });

  it('confirm calls the api with only the id, shows the result and refreshes app data', async () => {
    api.confirmAssistantAction.mockResolvedValue({ ...pending, status: 'confirmed', resultMessage: 'Despesa "Café" criada.' });
    const { invalidate } = renderIt(pending);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(api.confirmAssistantAction).toHaveBeenCalledWith(pending.id));
    expect(await screen.findByText('Concluída')).toBeInTheDocument();
    expect(screen.getByText('Despesa "Café" criada.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar' })).not.toBeInTheDocument();
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
  });

  it('cancel marks it cancelled without refreshing app data', async () => {
    api.cancelAssistantAction.mockResolvedValue({ ...pending, status: 'cancelled' });
    const { invalidate } = renderIt(pending);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(await screen.findByText('Cancelada')).toBeInTheDocument();
    expect(api.confirmAssistantAction).not.toHaveBeenCalled();
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
  });

  it('409 explains that the action is no longer available', async () => {
    api.confirmAssistantAction.mockRejectedValue(new ApiError(409, 'x'));
    renderIt(pending);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('não está mais disponível');
  });

  it.each([
    ['confirmed', 'Concluída', 'Despesa criada.'],
    ['cancelled', 'Cancelada', null],
    ['expired', 'Expirada', null],
    ['failed', 'Não concluída', 'O sistema recusou os dados.'],
  ] as const)('%s: no buttons, status label shown', (status, label, message) => {
    renderIt({ ...pending, status, resultMessage: message });
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    if (message) expect(screen.getByText(message)).toBeInTheDocument();
  });
});
