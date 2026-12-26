import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssistantActionsSettings } from './assistant-actions-settings';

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
  model: 'a',
  defaultModel: 'a',
  availableModels: ['a'],
  actionsEnabled: false,
  confirmBeforeAction: true,
};

afterEach(() => {
  cleanup();
  Object.values(api).forEach((m) => m.mockReset());
});

function renderIt() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AssistantActionsSettings />
    </QueryClientProvider>,
  );
}

describe('AssistantActionsSettings', () => {
  it('defaults: actions off, confirmation on (but disabled while actions are off)', async () => {
    api.getAssistantSettings.mockResolvedValue(base);
    renderIt();
    const actions = await screen.findByRole('switch', { name: 'Permitir assistente realizar ações' });
    const confirm = screen.getByRole('switch', { name: 'Confirmar antes de realizar a ação' });
    expect(actions).not.toBeChecked();
    expect(confirm).toBeChecked();
    expect(confirm).toBeDisabled();
  });

  it('turns actions on', async () => {
    api.getAssistantSettings.mockResolvedValue(base);
    api.saveAssistantSettings.mockResolvedValue({ ...base, actionsEnabled: true });
    renderIt();
    fireEvent.click(await screen.findByRole('switch', { name: 'Permitir assistente realizar ações' }));
    await waitFor(() => expect(api.saveAssistantSettings).toHaveBeenCalledWith({ actionsEnabled: true }));
  });

  it('turns the confirmation off (with a warning) once actions are on', async () => {
    api.getAssistantSettings.mockResolvedValue({ ...base, actionsEnabled: true });
    api.saveAssistantSettings.mockResolvedValue({ ...base, actionsEnabled: true, confirmBeforeAction: false });
    renderIt();
    const confirm = await screen.findByRole('switch', { name: 'Confirmar antes de realizar a ação' });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(api.saveAssistantSettings).toHaveBeenCalledWith({ confirmBeforeAction: false }));
  });

  it('shows an error when saving fails', async () => {
    api.getAssistantSettings.mockResolvedValue(base);
    api.saveAssistantSettings.mockRejectedValue(new Error('x'));
    renderIt();
    fireEvent.click(await screen.findByRole('switch', { name: 'Permitir assistente realizar ações' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível salvar');
  });
});
