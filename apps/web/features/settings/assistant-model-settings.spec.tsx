import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssistantModelSettings } from './assistant-model-settings';

const api = vi.hoisted(() => ({
  getAssistantSettings: vi.fn(),
  saveAssistantSettings: vi.fn(),
  resetAssistantSettings: vi.fn(),
}));
vi.mock('../ai/chat-settings-api', () => api);

const base = {
  persona: 'p',
  isDefault: true,
  defaultPersona: 'p',
  defaultModel: 'a/default',
  availableModels: ['a/default', 'b/other'],
};

afterEach(() => {
  cleanup();
  Object.values(api).forEach((m) => m.mockReset());
});

function renderIt() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AssistantModelSettings />
    </QueryClientProvider>,
  );
}

describe('AssistantModelSettings', () => {
  it('shows the current model and saves the chosen one', async () => {
    api.getAssistantSettings.mockResolvedValue({ ...base, model: 'a/default' });
    api.saveAssistantSettings.mockResolvedValue({ ...base, model: 'b/other' });
    renderIt();
    const select = await screen.findByLabelText('Modelo');
    expect(select).toHaveValue('a/default');
    expect(screen.getByRole('option', { name: 'a/default (padrão)' })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'b/other' } });
    await waitFor(() => expect(api.saveAssistantSettings).toHaveBeenCalledWith({ model: 'b/other' }));
  });

  it('shows an error when saving fails', async () => {
    api.getAssistantSettings.mockResolvedValue({ ...base, model: 'a/default' });
    api.saveAssistantSettings.mockRejectedValue(new Error('x'));
    renderIt();
    fireEvent.change(await screen.findByLabelText('Modelo'), { target: { value: 'b/other' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível alterar');
  });
});
