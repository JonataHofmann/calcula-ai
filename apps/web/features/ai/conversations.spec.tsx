import { configureStore } from '@reduxjs/toolkit';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDetail, ConversationSummary } from '@finance/contracts';
import { chatDraftReducer } from '../../store/chat-draft-slice';
import { ChatView } from './chat-view';

const api = vi.hoisted(() => ({
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  listConversations: vi.fn(),
  deleteConversation: vi.fn(),
  streamMessage: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock('./chat-api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, ...api };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const ID_NEW = '11111111-1111-4111-8111-111111111111';
const ID_OLD = '22222222-2222-4222-8222-222222222222';

function summary(id: string, title: string, updatedAt: string): ConversationSummary {
  return { id, title, createdAt: '2026-12-01T00:00:00.000Z', updatedAt };
}

const NEWER = summary(ID_NEW, 'Gastos de dezembro', '2026-12-20T10:00:00.000Z');
const OLDER = summary(ID_OLD, 'Cartões em aberto', '2026-12-10T10:00:00.000Z');

function oldDetail(): ConversationDetail {
  return {
    ...OLDER,
    messages: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        role: 'user',
        content: 'Quais cartões têm fatura aberta?',
        status: 'complete',
        errorCode: null,
        toolsUsed: [], actions: [],
        createdAt: '2026-12-10T10:00:00.000Z',
      },
      {
        id: '44444444-4444-4444-8444-444444444444',
        role: 'assistant',
        content: 'Você tem duas faturas em aberto.',
        status: 'complete',
        errorCode: null,
        toolsUsed: [], actions: [],
        createdAt: '2026-12-10T10:00:01.000Z',
      },
    ],
  };
}

function setup(conversationId?: string) {
  const store = configureStore({ reducer: { chatDraft: chatDraftReducer } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </Provider>
  );
  return render(<ChatView conversationId={conversationId} />, { wrapper });
}

beforeEach(() => {
  window.localStorage.clear();
  // Resposta do servidor já vem ordenada por updatedAt desc.
  api.listConversations.mockResolvedValue([NEWER, OLDER]);
  api.getConversation.mockImplementation(async (id: string) =>
    id === ID_OLD ? oldDetail() : { ...NEWER, messages: [] },
  );
  api.deleteConversation.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  Object.values(api).forEach((m) => m.mockReset());
  router.push.mockReset();
});

describe('conversation list', () => {
  it('lists conversations most recent first', async () => {
    setup();
    const list = await screen.findByRole('navigation', { name: 'Conversas' });
    const items = await within(list).findAllByRole('button', { name: /Abrir conversa/ });
    expect(items.map((el) => el.textContent)).toEqual([
      expect.stringContaining('Gastos de dezembro'),
      expect.stringContaining('Cartões em aberto'),
    ]);
  });

  it('shows an empty state when there are no conversations', async () => {
    api.listConversations.mockResolvedValue([]);
    setup();
    expect(await screen.findByText('Nenhuma conversa ainda')).toBeInTheDocument();
  });

  it('opens an old conversation by navigating to its route', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Abrir conversa.*Cartões em aberto/ }));
    expect(router.push).toHaveBeenCalledWith(`/assistente/${ID_OLD}`);
  });

  it('loads the history when opened by id', async () => {
    setup(ID_OLD);
    const log = await screen.findByRole('log');
    expect(await within(log).findByText('Quais cartões têm fatura aberta?')).toBeInTheDocument();
    expect(within(log).getByText('Você tem duas faturas em aberto.')).toBeInTheDocument();
    expect(api.getConversation).toHaveBeenCalledWith(ID_OLD);
    expect(
      screen.getByRole('button', { name: /Abrir conversa.*Cartões em aberto/ }),
    ).toHaveAttribute('aria-current', 'true');
  });

  it('"Nova conversa" clears the thread and does not inherit context', async () => {
    setup(ID_OLD);
    const log = await screen.findByRole('log');
    await within(log).findByText('Quais cartões têm fatura aberta?');

    fireEvent.click(screen.getByRole('button', { name: 'Nova conversa' }));

    await waitFor(() => expect(screen.queryByRole('log')).not.toBeInTheDocument());
    expect(screen.getByText('Como foram meus gastos este mês?')).toBeInTheDocument();
    expect(screen.queryByText('Você tem duas faturas em aberto.')).not.toBeInTheDocument();
    expect(router.push).toHaveBeenCalledWith('/assistente');
  });

  it('asks for confirmation before deleting and removes it from the list', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Apagar conversa.*Cartões em aberto/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Cartões em aberto');
    expect(api.deleteConversation).not.toHaveBeenCalled();

    api.listConversations.mockResolvedValue([NEWER]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apagar' }));

    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith(ID_OLD));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Abrir conversa.*Cartões em aberto/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: /Abrir conversa.*Gastos de dezembro/ })).toBeInTheDocument();
  });

  it('does not delete when the confirmation is cancelled', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: /Apagar conversa.*Cartões em aberto/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.deleteConversation).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Abrir conversa.*Cartões em aberto/ })).toBeInTheDocument();
  });

  it('returns to the empty state when the open conversation is deleted', async () => {
    setup(ID_OLD);
    const log = await screen.findByRole('log');
    await within(log).findByText('Você tem duas faturas em aberto.');

    fireEvent.click(screen.getByRole('button', { name: /Apagar conversa.*Cartões em aberto/ }));
    const dialog = await screen.findByRole('dialog');
    api.listConversations.mockResolvedValue([NEWER]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apagar' }));

    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith(ID_OLD));
    await waitFor(() => expect(screen.queryByRole('log')).not.toBeInTheDocument());
    expect(screen.getByText('Como foram meus gastos este mês?')).toBeInTheDocument();
    expect(router.push).toHaveBeenCalledWith('/assistente');
  });

  it('refreshes the list (new title) after a turn ends with titleUpdate', async () => {
    api.listConversations.mockResolvedValue([]);
    api.createConversation.mockResolvedValue(summary(ID_NEW, 'Nova conversa', '2026-12-21T10:00:00.000Z'));
    api.streamMessage.mockImplementation(async function* () {
      yield {
        type: 'message_start',
        conversationId: ID_NEW,
        userMessageId: ID_OLD,
        assistantMessageId: ID_NEW,
        duplicate: false,
      };
      yield { type: 'text_delta', delta: 'Oi' };
      yield { type: 'message_end', status: 'complete', titleUpdate: 'Saudação' };
    });
    setup();
    await screen.findByText('Nenhuma conversa ainda');

    api.listConversations.mockResolvedValue([summary(ID_NEW, 'Saudação', '2026-12-21T10:00:05.000Z')]);
    fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: 'oi' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }));

    expect(await screen.findByRole('button', { name: /Abrir conversa.*Saudação/ })).toBeInTheDocument();
  });
});
