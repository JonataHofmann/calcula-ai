import { configureStore } from '@reduxjs/toolkit';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatStreamEvent, ConversationDetail } from '@finance/contracts';
import { chatDraftReducer, setDraft } from '../../store/chat-draft-slice';
import { ChatApiError } from './chat-api';
import { ChatView } from './chat-view';

const api = vi.hoisted(() => ({
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  streamMessage: vi.fn(),
  listConversations: vi.fn(),
  deleteConversation: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

vi.mock('./chat-api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, ...api };
});

const CONV_ID = '11111111-1111-4111-8111-111111111111';
const USER_MSG = '22222222-2222-4222-8222-222222222222';
const ASSISTANT_MSG = '33333333-3333-4333-8333-333333333333';

const START: ChatStreamEvent = {
  type: 'message_start',
  conversationId: CONV_ID,
  userMessageId: USER_MSG,
  assistantMessageId: ASSISTANT_MSG,
  duplicate: false,
};
const END: ChatStreamEvent = { type: 'message_end', status: 'complete', titleUpdate: null };

function detail(messages: ConversationDetail['messages'] = []): ConversationDetail {
  return {
    id: CONV_ID,
    title: 'Nova conversa',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    messages,
  };
}

/** Gerador controlável: o teste empurra eventos e finaliza quando quiser. */
function controlledStream() {
  const queue: ChatStreamEvent[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  let failure: unknown = null;
  async function* gen(_id: string, _input: unknown, opts?: { signal?: AbortSignal }) {
    opts?.signal?.addEventListener('abort', () => {
      failure = Object.assign(new Error('aborted'), { name: 'AbortError' });
      wake?.();
    });
    for (;;) {
      if (failure) throw failure;
      const next = queue.shift();
      if (next) {
        yield next;
        continue;
      }
      if (closed) return;
      await new Promise<void>((resolve) => (wake = resolve));
    }
  }
  return {
    gen,
    push(event: ChatStreamEvent) {
      queue.push(event);
      wake?.();
    },
    close() {
      closed = true;
      wake?.();
    },
  };
}

function setup(preloaded: Record<string, string> = {}) {
  const store = configureStore({ reducer: { chatDraft: chatDraftReducer } });
  for (const [key, text] of Object.entries(preloaded)) store.dispatch(setDraft({ key, text }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </Provider>
  );
  const view = render(<ChatView />, { wrapper });
  return { store, ...view, wrapper };
}

function type(text: string) {
  fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: text } });
}

beforeEach(() => {
  window.localStorage.clear();
  api.createConversation.mockResolvedValue({
    id: CONV_ID,
    title: 'Nova conversa',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  api.getConversation.mockResolvedValue(detail());
  api.listConversations.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  Object.values(api).forEach((m) => m.mockReset());
});

describe('ChatView', () => {
  it('shows suggested prompts on an empty conversation and sends one on click', async () => {
    const s = controlledStream();
    api.streamMessage.mockImplementation(s.gen);
    setup();

    expect(screen.getByText('Como foram meus gastos este mês?')).toBeInTheDocument();
    expect(screen.getByText('Quais cartões têm fatura em aberto?')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Em que categoria gasto mais?'));
    await waitFor(() => expect(api.streamMessage).toHaveBeenCalled());
    expect(api.streamMessage.mock.calls[0]?.[1]).toMatchObject({
      content: 'Em que categoria gasto mais?',
    });
    s.push(START);
    s.push(END);
    s.close();
  });

  it('streams text progressively with an in-progress indicator', async () => {
    const s = controlledStream();
    api.streamMessage.mockImplementation(s.gen);
    setup();

    type('Quanto gastei?');
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }));

    const log = await screen.findByRole('log');
    expect(await within(log).findByText('Quanto gastei?')).toBeInTheDocument();
    expect(await screen.findByRole('status')).toBeInTheDocument();

    act(() => s.push(START));
    act(() => s.push({ type: 'tool_status', tool: 'list_transactions', status: 'start' }));
    expect(await screen.findByText(/consultando suas transações/)).toBeInTheDocument();

    act(() => s.push({ type: 'text_delta', delta: 'Você gastou ' }));
    expect(await screen.findByText(/Você gastou/)).toBeInTheDocument();
    act(() => s.push({ type: 'text_delta', delta: '**R$ 1.234,56**' }));
    expect(await screen.findByText('R$ 1.234,56')).toBeInTheDocument();

    api.getConversation.mockResolvedValue(
      detail([
        {
          id: USER_MSG,
          role: 'user',
          content: 'Quanto gastei?',
          status: 'complete',
          errorCode: null,
          toolsUsed: [], actions: [],
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: ASSISTANT_MSG,
          role: 'assistant',
          content: 'Você gastou **R$ 1.234,56**',
          status: 'complete',
          errorCode: null,
          toolsUsed: [], actions: [],
          createdAt: '2026-12-01T00:00:01.000Z',
        },
      ]),
    );
    act(() => {
      s.push(END);
      s.close();
    });
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(within(screen.getByRole('log')).getAllByText('Quanto gastei?')).toHaveLength(1);
    // rascunho limpo após o turno concluir
    expect(screen.getByLabelText('Mensagem')).toHaveValue('');
  });

  it('aborts the stream when Parar is clicked', async () => {
    const s = controlledStream();
    let signal: AbortSignal | undefined;
    api.streamMessage.mockImplementation((id: string, input: unknown, opts?: { signal?: AbortSignal }) => {
      signal = opts?.signal;
      return s.gen(id, input, opts);
    });
    setup();

    type('Olá');
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }));
    act(() => s.push(START));
    fireEvent.click(await screen.findByRole('button', { name: /Parar/ }));

    await waitFor(() => expect(signal?.aborted).toBe(true));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Parar/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a pt-BR error and retries with the same clientMessageId, keeping the typed text', async () => {
    api.streamMessage
      .mockImplementationOnce(async function* () {
        yield START;
        yield { type: 'error', code: 'MODEL_UNAVAILABLE', message: 'upstream boom' } as ChatStreamEvent;
      })
      .mockImplementationOnce(async function* () {
        yield START;
        yield { type: 'text_delta', delta: 'Pronto' } as ChatStreamEvent;
        yield END;
      });
    setup();

    type('Minha pergunta');
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('O assistente está indisponível no momento');
    expect(alert).not.toHaveTextContent('upstream boom');
    expect(screen.getByLabelText('Mensagem')).toHaveValue('Minha pergunta');

    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await waitFor(() => expect(api.streamMessage).toHaveBeenCalledTimes(2));

    const first = api.streamMessage.mock.calls[0]?.[1] as { clientMessageId: string; content: string };
    const second = api.streamMessage.mock.calls[1]?.[1] as { clientMessageId: string; content: string };
    expect(second.clientMessageId).toBe(first.clientMessageId);
    expect(second.content).toBe('Minha pergunta');
    expect(api.createConversation).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['get_forecast', /consultando compromissos futuros/],
    ['compare_periods', /comparando períodos/],
    ['simulate_plan', /montando seu plano/],
    ['unknown_tool', /consultando seus dados/],
  ])('shows a friendly status label for %s', async (tool, label) => {
    const s = controlledStream();
    api.streamMessage.mockImplementation(s.gen);
    setup();

    type('pergunta');
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }));
    act(() => s.push(START));
    act(() => s.push({ type: 'tool_status', tool, status: 'start' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(label));
    act(() => {
      s.push(END);
      s.close();
    });
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
  });

  it('shows the wait time for rate limiting (pre-stream error)', async () => {
    api.streamMessage.mockImplementation(() => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(new ChatApiError('RATE_LIMITED', 'x', 429, 90)),
      }),
    }));
    setup();

    type('oi');
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('2 minutos');
  });

  it('sends on Enter, breaks the line on Shift+Enter, and disables the composer during the turn', async () => {
    const s = controlledStream();
    api.streamMessage.mockImplementation(s.gen);
    setup();

    const box = screen.getByLabelText('Mensagem');
    type('linha');
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(api.streamMessage).not.toHaveBeenCalled();

    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(api.streamMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText('Mensagem')).toBeDisabled());
    s.push(START);
    s.push(END);
    s.close();
  });

  it('renders markdown lists, bold and tables but not raw HTML', async () => {
    const content =
      '- item um\n- **negrito**\n\n| Categoria | Total |\n|---|---|\n| Mercado | R$ 10,00 |\n\n<script>window.__pwned = 1</script><img src=x onerror="window.__pwned=1">\n\n[site](https://example.com)';
    api.getConversation.mockResolvedValue(
      detail([
        {
          id: ASSISTANT_MSG,
          role: 'assistant',
          content,
          status: 'complete',
          errorCode: null,
          toolsUsed: [], actions: [],
          createdAt: '2026-12-01T00:00:01.000Z',
        },
      ]),
    );
    api.streamMessage.mockImplementation(async function* () {
      yield START;
      yield { type: 'text_delta', delta: content } as ChatStreamEvent;
      yield END;
    });
    setup();

    type('md');
    fireEvent.click(screen.getByRole('button', { name: /Enviar/ }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(screen.getByText('negrito').tagName).toBe('STRONG');
    expect(screen.getByText('R$ 10,00')).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    const link = screen.getByRole('link', { name: 'site' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('preserves the draft in Redux across remounts', () => {
    const { store, unmount, wrapper } = setup();
    type('rascunho importante');
    expect(store.getState().chatDraft.drafts.new).toBe('rascunho importante');
    unmount();

    render(<ChatView />, { wrapper });
    expect(screen.getByLabelText('Mensagem')).toHaveValue('rascunho importante');
  });
});
