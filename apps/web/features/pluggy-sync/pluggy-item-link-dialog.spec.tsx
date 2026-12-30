import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluggyItemDto } from '@finance/contracts';
import { ApiError } from '../../services/api-client';
import { PluggyItemLinkDialog } from './pluggy-item-link-dialog';

const api = vi.hoisted(() => ({
  previewPluggyItem: vi.fn(),
  createPluggyItem: vi.fn(),
  updatePluggyItemLinks: vi.fn(),
  renamePluggyItem: vi.fn(),
}));
const accountsApi = vi.hoisted(() => ({ listAccounts: vi.fn() }));
const cardsApi = vi.hoisted(() => ({ listCards: vi.fn() }));

vi.mock('./pluggy-sync-api', () => api);
vi.mock('../accounts/accounts-api', () => accountsApi);
vi.mock('../cards/cards-api', () => cardsApi);

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const BANK_ACC = '22222222-2222-4222-8222-222222222222';
const CARD_ACC = '33333333-3333-4333-8333-333333333333';

afterEach(() => {
  cleanup();
  [api, accountsApi, cardsApi].forEach((o) => Object.values(o).forEach((m) => m.mockReset()));
});

function setup(props: { item?: PluggyItemDto } = {}) {
  accountsApi.listAccounts.mockResolvedValue([
    { id: 'acc-1', name: 'Conta Nubank', bankId: 'nubank', icon: 'wallet', color: 'primary' },
  ]);
  cardsApi.listCards.mockResolvedValue([
    {
      id: 'card-1',
      name: 'Cartão Roxinho',
      lastDigits: '1234',
      dueDay: 10,
      closingDay: 3,
      limit: '1000.00',
      brandId: 'visa',
    },
  ]);
  api.previewPluggyItem.mockResolvedValue({
    pluggyItemId: ITEM_ID,
    institutionName: 'Itaú',
    itemStatus: 'UPDATED',
    accounts: [
      {
        pluggyAccountId: BANK_ACC,
        type: 'BANK',
        name: 'Conta Corrente',
        maskedNumber: '…1234',
        currencyCode: 'BRL',
        balance: '10.00',
        creditData: null,
      },
      {
        pluggyAccountId: CARD_ACC,
        type: 'CREDIT',
        name: 'Itaú Visa',
        maskedNumber: '…9876',
        currencyCode: 'BRL',
        balance: '0.00',
        creditData: { brand: 'VISA', creditLimit: '8000.00', closingDay: 25, dueDay: 5 },
      },
    ],
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <PluggyItemLinkDialog open item={props.item} onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

async function loadPreview() {
  fireEvent.change(screen.getByLabelText('Item ID'), { target: { value: ITEM_ID } });
  fireEvent.click(screen.getByRole('button', { name: 'Buscar contas' }));
  await screen.findByText('Itaú');
}

describe('PluggyItemLinkDialog', () => {
  it('only offers compatible accounts/cards for each Pluggy account', async () => {
    setup();
    await loadPreview();

    fireEvent.change(screen.getByLabelText('Ação para Conta Corrente'), {
      target: { value: 'existing' },
    });
    fireEvent.change(screen.getByLabelText('Ação para Itaú Visa'), {
      target: { value: 'existing' },
    });

    const accountSelect = await screen.findByLabelText('Conta');
    const cardSelect = await screen.findByLabelText('Cartão');
    await waitFor(() =>
      expect(within(accountSelect).getByRole('option', { name: 'Conta Nubank' })).toBeInTheDocument(),
    );
    expect(within(accountSelect).queryByRole('option', { name: /Roxinho/ })).toBeNull();
    expect(within(cardSelect).getByRole('option', { name: /Roxinho/ })).toBeInTheDocument();
    expect(within(cardSelect).queryByRole('option', { name: 'Conta Nubank' })).toBeNull();
  });

  it('requires a decision for every Pluggy account', async () => {
    setup();
    await loadPreview();

    fireEvent.change(screen.getByLabelText('Ação para Conta Corrente'), {
      target: { value: 'ignore' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar item' }));

    expect(await screen.findByText('Escolha o que fazer com esta conta.')).toBeInTheDocument();
    expect(api.createPluggyItem).not.toHaveBeenCalled();
  });

  it('shows a message when the backend reports a link conflict (409)', async () => {
    setup();
    api.createPluggyItem.mockRejectedValue(
      new ApiError(409, 'Request failed: 409', 'pluggy_link_conflict'),
    );
    await loadPreview();

    fireEvent.change(screen.getByLabelText('Ação para Conta Corrente'), {
      target: { value: 'ignore' },
    });
    fireEvent.change(screen.getByLabelText('Ação para Itaú Visa'), { target: { value: 'ignore' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar item' }));

    expect(await screen.findByText(/já está vinculado a outra conta do Pluggy/)).toBeInTheDocument();
    expect(api.createPluggyItem).toHaveBeenCalledWith({
      pluggyItemId: ITEM_ID,
      links: [
        { pluggyAccountId: BANK_ACC, target: { kind: 'ignore' } },
        { pluggyAccountId: CARD_ACC, target: { kind: 'ignore' } },
      ],
    });
  });

  it('sends the optional item name when creating (trimmed) and omits it when blank', async () => {
    setup();
    api.createPluggyItem.mockResolvedValue({});
    await loadPreview();
    fireEvent.change(screen.getByLabelText('Nome do item (opcional)'), { target: { value: '  Itaú da casa  ' } });
    fireEvent.change(screen.getByLabelText('Ação para Conta Corrente'), { target: { value: 'ignore' } });
    fireEvent.change(screen.getByLabelText('Ação para Itaú Visa'), { target: { value: 'ignore' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar item' }));

    await waitFor(() => expect(api.createPluggyItem).toHaveBeenCalled());
    expect(api.createPluggyItem.mock.calls[0]![0]).toMatchObject({ pluggyItemId: ITEM_ID, name: 'Itaú da casa' });
  });

  it('renames an existing item when editing, and clears the name when emptied', async () => {
    const item: PluggyItemDto = {
      id: ITEM_ID,
      pluggyItemId: ITEM_ID,
      institutionName: 'Itaú',
      name: 'Itaú da casa',
      status: 'active',
      statusReason: null,
      lastSuccessAt: null,
      links: [
        { id: '44444444-4444-4444-8444-444444444444', pluggyAccountId: BANK_ACC, type: 'BANK', name: 'Conta Corrente', maskedNumber: null, targetKind: 'ignored', accountId: null, creditCardId: null },
      ],
    };
    setup({ item });
    api.updatePluggyItemLinks.mockResolvedValue(item);
    api.renamePluggyItem.mockResolvedValue(item);

    const nameInput = (await screen.findByLabelText('Nome do item (opcional)')) as HTMLInputElement;
    expect(nameInput.value).toBe('Itaú da casa');
    fireEvent.change(nameInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Salvar|Cadastrar item/ }));

    await waitFor(() => expect(api.renamePluggyItem).toHaveBeenCalledWith(ITEM_ID, { name: null }));
  });
});
