import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssistantPersonaSettings } from './assistant-persona-settings';

const api = vi.hoisted(() => ({
  getAssistantSettings: vi.fn(),
  saveAssistantSettings: vi.fn(),
  resetAssistantSettings: vi.fn(),
}));
vi.mock('../ai/chat-settings-api', () => api);

const DEFAULT = 'Seja acolhedor.';
const MODEL = { model: 'm', defaultModel: 'm', availableModels: ['m'] };

beforeEach(() => {
  api.getAssistantSettings.mockResolvedValue({ persona: DEFAULT, isDefault: true, defaultPersona: DEFAULT, ...MODEL });
});
afterEach(() => {
  cleanup();
  Object.values(api).forEach((m) => m.mockReset());
});

function renderIt() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AssistantPersonaSettings />
    </QueryClientProvider>,
  );
}

const box = () => screen.findByLabelText('Instruções do assistente', { selector: 'textarea' });

describe('AssistantPersonaSettings', () => {
  it('loads the persona, shows the counter and keeps Save disabled until changed', async () => {
    renderIt();
    const textarea = await box();
    expect(textarea).toHaveValue(DEFAULT);
    expect(screen.getByText(`${DEFAULT.length}/4000`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Restaurar padrão/ })).toBeDisabled();
  });

  it('saves the edited persona and confirms', async () => {
    api.saveAssistantSettings.mockResolvedValue({ persona: 'Seja direto.', isDefault: false, defaultPersona: DEFAULT, ...MODEL });
    renderIt();
    fireEvent.change(await box(), { target: { value: 'Seja direto.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Instruções salvas.')).toBeInTheDocument();
    expect(api.saveAssistantSettings).toHaveBeenCalledWith({ persona: 'Seja direto.' });
  });

  it('restores the default and resets the draft', async () => {
    api.getAssistantSettings.mockResolvedValue({ persona: 'Custom', isDefault: false, defaultPersona: DEFAULT, ...MODEL });
    api.resetAssistantSettings.mockImplementation(async () => {
      api.getAssistantSettings.mockResolvedValue({ persona: DEFAULT, isDefault: true, defaultPersona: DEFAULT, ...MODEL });
    });
    renderIt();
    expect(await box()).toHaveValue('Custom');
    fireEvent.click(screen.getByRole('button', { name: /Restaurar padrão/ }));
    await waitFor(() => expect(screen.getByLabelText('Instruções do assistente', { selector: 'textarea' })).toHaveValue(DEFAULT));
    expect(await screen.findByText(/restauradas para o padrão/)).toBeInTheDocument();
  });

  it('shows an accessible error when saving fails', async () => {
    api.saveAssistantSettings.mockRejectedValue(new Error('x'));
    renderIt();
    fireEvent.change(await box(), { target: { value: 'novo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível salvar');
  });

  it('enforces the 4000-char limit (maxLength and counter)', async () => {
    renderIt();
    const textarea = await box();
    expect(textarea).toHaveAttribute('maxlength', '4000');
    fireEvent.change(textarea, { target: { value: 'a'.repeat(4000) } });
    expect(screen.getByText('4000/4000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled();
  });

  it('shows a load error when settings cannot be fetched', async () => {
    api.getAssistantSettings.mockRejectedValue(new Error('x'));
    renderIt();
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
  });
});
