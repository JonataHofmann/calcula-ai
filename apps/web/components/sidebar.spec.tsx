import { configureStore } from '@reduxjs/toolkit';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NAV_ITEMS } from '../features/navigation/nav-items';
import { uiReducer } from '../store/ui-slice';
import { Sidebar } from './sidebar';

const pathnameMock = vi.hoisted(() => ({ current: '/' }));

vi.mock('next/navigation', () => ({
  usePathname: () => pathnameMock.current,
}));

const pluggyStatusMock = vi.hoisted(() => ({ needsAttention: false }));

vi.mock('../features/pluggy-sync/use-pluggy-sync', () => ({
  usePluggyStatus: () => ({
    data: { configured: true, needsAttention: pluggyStatusMock.needsAttention, reasons: [] },
  }),
}));

function renderSidebar(preloadedState?: {
  ui: { theme: 'light' | 'dark' | 'system'; sidebarOpen: boolean; sidebarMobileOpen: boolean };
}) {
  const store = configureStore({ reducer: { ui: uiReducer }, preloadedState });
  const view = render(
    <Provider store={store}>
      <Sidebar />
    </Provider>,
  );
  return { store, ...view };
}

afterEach(() => {
  cleanup();
  pathnameMock.current = '/';
  pluggyStatusMock.needsAttention = false;
});

describe('Sidebar', () => {
  it('renders every navigation item', () => {
    renderSidebar();
    const nav = screen.getAllByRole('navigation', { name: 'Menu principal' })[0]!;
    for (const item of NAV_ITEMS) {
      expect(nav).toHaveTextContent(item.label);
    }
  });

  it('marks active item with aria-current="page"', () => {
    pathnameMock.current = '/contas';
    renderSidebar();
    const active = screen
      .getAllByRole('link', { name: /Contas/ })
      .find((link) => link.getAttribute('aria-current') === 'page');
    expect(active).toBeDefined();
    const inactive = screen.getAllByRole('link', { name: /Cartões/ })[0]!;
    expect(inactive).not.toHaveAttribute('aria-current');
  });

  it('shows a badge on Configurações only when the Pluggy integration needs attention', () => {
    renderSidebar();
    expect(screen.queryByTestId('nav-badge')).not.toBeInTheDocument();
    cleanup();

    pluggyStatusMock.needsAttention = true;
    renderSidebar();
    const settingsLink = screen
      .getAllByRole('link', { name: /Configurações$/ })
      .find((l) => l.getAttribute('href') === '/configuracoes');
    expect(settingsLink).toBeDefined();
    expect(screen.getAllByTestId('nav-badge').length).toBeGreaterThan(0);
    expect(settingsLink).toContainElement(screen.getAllByTestId('nav-badge')[0]!);
  });

  it('closes mobile overlay on Escape', () => {
    const { store } = renderSidebar({
      ui: { theme: 'system', sidebarOpen: true, sidebarMobileOpen: true },
    });
    expect(store.getState().ui.sidebarMobileOpen).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(store.getState().ui.sidebarMobileOpen).toBe(false);
  });
});
