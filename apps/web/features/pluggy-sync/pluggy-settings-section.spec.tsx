import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluggySyncConfigDto } from '@finance/contracts';
import { ApiError } from '../../services/api-client';
import { PluggySettingsSection } from './pluggy-settings-section';

const api = vi.hoisted(() => ({
  getPluggyConfig: vi.fn(),
  savePluggyConfig: vi.fn(),
  startPluggyRun: vi.fn(),
  clearPluggyImportedData: vi.fn(),
}));

vi.mock('./pluggy-sync-api', () => api);

afterEach(() => {
  cleanup();
  Object.values(api).forEach((m) => m.mockReset());
});

function config(over: Partial<PluggySyncConfigDto> = {}): PluggySyncConfigDto {
  return {
    clientIdHint: 'a1b2',
    clientSecretSet: true,
    intervalHours: 24,
    refreshOnSchedule: false,
    enabled: true,
    status: 'active',
    statusReason: null,
    nextRunAt: null,
    lastRunAt: null,
    running: false,
    ...over,
  };
}

function renderSection() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <PluggySettingsSection />
    </QueryClientProvider>,
  );
}

describe('PluggySettingsSection', () => {
  it('masks the secret when reopening a saved configuration', async () => {
    api.getPluggyConfig.mockResolvedValue(config());
    renderSection();

    const secret = (await screen.findByLabelText('Client Secret')) as HTMLInputElement;
    expect(secret.type).toBe('password');
    expect(secret.value).toBe('');
    expect(secret.placeholder).toBe('••••');
  });

  it('does not send clientSecret when editing without typing one', async () => {
    api.getPluggyConfig.mockResolvedValue(config());
    api.savePluggyConfig.mockResolvedValue(config());
    renderSection();

    fireEvent.change(await screen.findByLabelText('Client ID'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }));

    await waitFor(() => expect(api.savePluggyConfig).toHaveBeenCalled());
    const payload = api.savePluggyConfig.mock.calls[0]![0];
    expect(payload).toEqual({
      clientId: 'abc',
      intervalHours: 24,
      refreshOnSchedule: false,
      enabled: true,
    });
    expect('clientSecret' in payload).toBe(false);
  });

  it('requires the secret on first setup', async () => {
    api.getPluggyConfig.mockResolvedValue(null);
    renderSection();

    fireEvent.change(await screen.findByLabelText('Client ID'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }));

    expect(await screen.findByText('Informe o Client Secret')).toBeInTheDocument();
    expect(api.savePluggyConfig).not.toHaveBeenCalled();
  });

  it('shows the credential error returned by the backend', async () => {
    api.getPluggyConfig.mockResolvedValue(null);
    api.savePluggyConfig.mockRejectedValue(
      new ApiError(422, 'Request failed: 422', 'pluggy_invalid_credentials'),
    );
    renderSection();

    fireEvent.change(await screen.findByLabelText('Client ID'), { target: { value: 'abc' } });
    fireEvent.change(screen.getByLabelText('Client Secret'), { target: { value: 'xyz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Pluggy recusou/);
  });

  it('disables "Importar agora" while a run is in progress', async () => {
    api.getPluggyConfig.mockResolvedValue(config({ running: true }));
    renderSection();

    const button = await screen.findByRole('button', { name: /Importação em andamento/ });
    expect(button).toBeDisabled();
  });

  it('shows a clear message when a run is already in progress (409)', async () => {
    api.getPluggyConfig.mockResolvedValue(config());
    api.startPluggyRun.mockRejectedValue(
      new ApiError(409, 'Request failed: 409', 'pluggy_run_in_progress'),
    );
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Importar agora' }));
    expect(await screen.findByText('Já existe uma importação em andamento.')).toBeInTheDocument();
  });

  it('clears the typed Client Secret after a successful save', async () => {
    api.getPluggyConfig.mockResolvedValue(config());
    api.savePluggyConfig.mockResolvedValue(config());
    renderSection();

    fireEvent.change(await screen.findByLabelText('Client ID'), { target: { value: 'abc' } });
    fireEvent.change(screen.getByLabelText('Client Secret'), { target: { value: 'topsecret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }));

    await screen.findByText('Configuração salva.');
    await waitFor(() =>
      expect((screen.getByLabelText('Client Secret') as HTMLInputElement).value).toBe(''),
    );
  });

  it('asks for confirmation before clearing and then reports how many transactions were removed', async () => {
    api.getPluggyConfig.mockResolvedValue(config());
    api.clearPluggyImportedData.mockResolvedValue({ removedCount: 12, alreadyGoneCount: 0 });
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Limpar dados do Pluggy' }));
    expect(api.clearPluggyImportedData).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Remover transações' }));

    await waitFor(() => expect(api.clearPluggyImportedData).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/12 transações importadas pelo Pluggy foram removidas/)).toBeInTheDocument();
  });

  it('does not clear when the user cancels', async () => {
    api.getPluggyConfig.mockResolvedValue(config());
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Limpar dados do Pluggy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));

    expect(api.clearPluggyImportedData).not.toHaveBeenCalled();
  });

  it('shows the error when an import is running while clearing', async () => {
    api.getPluggyConfig.mockResolvedValue(config());
    api.clearPluggyImportedData.mockRejectedValue(new ApiError(409, 'conflict', 'pluggy_run_in_progress'));
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Limpar dados do Pluggy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remover transações' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/importação em andamento/i);
  });
});
