import { configureStore } from '@reduxjs/toolkit';
import { cleanup, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uiReducer } from '../store/ui-slice';
import { Header } from './header';

const sessionMock = vi.hoisted(() => ({
  value: { user: undefined as unknown, isLoading: true },
}));

vi.mock('../features/auth/use-session', () => ({
  useSession: () => sessionMock.value,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock('./period-selector', () => ({ PeriodSelector: () => null }));

const pluggyStatusMock = vi.hoisted(() => ({
  value: { data: undefined as unknown },
}));

vi.mock('../features/pluggy-sync/use-pluggy-sync', () => ({
  usePluggyStatus: () => pluggyStatusMock.value,
}));

function renderHeader() {
  const store = configureStore({ reducer: { ui: uiReducer } });
  return render(
    <Provider store={store}>
      <Header />
    </Provider>,
  );
}

afterEach(() => {
  cleanup();
  sessionMock.value = { user: undefined, isLoading: true };
  pluggyStatusMock.value = { data: undefined };
});

describe('Header', () => {
  it('shows skeleton while session loads', () => {
    sessionMock.value = { user: undefined, isLoading: true };
    const { container } = renderHeader();
    expect(container.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('shows user name and email when loaded', () => {
    sessionMock.value = {
      user: { id: 'kc-1', name: 'Maria Silva', email: 'maria@ex.com', roles: ['user'] },
      isLoading: false,
    };
    renderHeader();
    expect(screen.getByText('Maria Silva')).toBeInTheDocument();
    expect(screen.getByText('maria@ex.com')).toBeInTheDocument();
  });

  it('shows an attention badge on the avatar linking to /configuracoes', () => {
    sessionMock.value = { user: { id: 'kc-1', name: 'Maria', roles: [] }, isLoading: false };
    pluggyStatusMock.value = { data: { configured: true, needsAttention: true, reasons: [] } };
    renderHeader();
    const badge = screen.getByRole('link', { name: 'Integração Pluggy precisa de atenção' });
    expect(badge).toHaveAttribute('href', '/configuracoes');
  });

  it('hides the attention badge when nothing needs attention', () => {
    sessionMock.value = { user: { id: 'kc-1', name: 'Maria', roles: [] }, isLoading: false };
    pluggyStatusMock.value = { data: { configured: true, needsAttention: false, reasons: [] } };
    renderHeader();
    expect(
      screen.queryByRole('link', { name: 'Integração Pluggy precisa de atenção' }),
    ).not.toBeInTheDocument();
  });

  it('has a mobile hamburger button', () => {
    sessionMock.value = { user: undefined, isLoading: true };
    renderHeader();
    expect(screen.getByRole('button', { name: 'Abrir menu' })).toBeInTheDocument();
  });
});
