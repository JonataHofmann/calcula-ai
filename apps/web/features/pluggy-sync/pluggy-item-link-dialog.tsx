'use client';

import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  CARD_BRANDS,
  CARD_BRAND_IDS,
  pluggyItemPreviewInputSchema,
  type PluggyItemDto,
  type PluggyItemPreviewDto,
  type PluggyItemPreviewInput,
  type PluggyLinkInput,
  type PluggyLinkTarget,
  type PluggyAccountType,
} from '@finance/contracts';
import {
  BankSelect,
  Button,
  CurrencyInput,
  Input,
  Modal,
  Select,
  type SelectOption,
} from '@finance/ui';
import { useAccounts } from '../accounts/use-accounts';
import { useCards } from '../cards/use-cards';
import { pluggyErrorMessage } from './pluggy-errors';
import {
  useCreatePluggyItem,
  usePreviewPluggyItem,
  useRenamePluggyItem,
  useUpdatePluggyItemLinks,
} from './use-pluggy-sync';

/** Conta do Pluggy a decidir (preview na criação; vínculos atuais na edição). */
interface AccountRow {
  pluggyAccountId: string;
  type: PluggyAccountType;
  name: string;
  maskedNumber: string | null;
  creditData?: {
    brand: string | null;
    creditLimit: string | null;
    closingDay: number | null;
    dueDay: number | null;
  } | null;
}

interface NewFields {
  name: string;
  bankId: string;
  lastDigits: string;
  brandId: string;
  limit: string;
  closingDay: string;
  dueDay: string;
}

type Decision =
  | { mode: 'unset' }
  | { mode: 'existing'; id: string }
  | ({ mode: 'new' } & NewFields)
  | { mode: 'ignore' };

const BRAND_OPTIONS: SelectOption[] = CARD_BRANDS.map((b) => ({ value: b.id, label: b.name }));

function newFieldsFor(row: AccountRow): NewFields {
  const brand = row.creditData?.brand?.toLowerCase() ?? '';
  const digits = (row.maskedNumber ?? '').replace(/\D/g, '').slice(-4);
  return {
    name: row.name,
    bankId: 'nubank',
    lastDigits: digits.length === 4 ? digits : '',
    brandId: CARD_BRAND_IDS.includes(brand) ? brand : 'other',
    limit: row.creditData?.creditLimit ?? '0.00',
    closingDay: String(row.creditData?.closingDay ?? 3),
    dueDay: String(row.creditData?.dueDay ?? 10),
  };
}

function initialDecisions(item: PluggyItemDto): Record<string, Decision> {
  const out: Record<string, Decision> = {};
  for (const link of item.links) {
    if (link.targetKind === 'ignored') out[link.pluggyAccountId] = { mode: 'ignore' };
    else if (link.targetKind === 'account' && link.accountId)
      out[link.pluggyAccountId] = { mode: 'existing', id: link.accountId };
    else if (link.targetKind === 'credit_card' && link.creditCardId)
      out[link.pluggyAccountId] = { mode: 'existing', id: link.creditCardId };
    else out[link.pluggyAccountId] = { mode: 'unset' };
  }
  return out;
}

function validDay(value: string): boolean {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 31;
}

/** Valida a decisão de uma conta; devolve mensagem pt-BR ou null. */
function decisionError(row: AccountRow, d: Decision): string | null {
  if (d.mode === 'unset') return 'Escolha o que fazer com esta conta.';
  if (d.mode === 'existing' && !d.id) return 'Selecione a conta ou o cartão.';
  if (d.mode === 'new') {
    if (!d.name.trim()) return 'Informe o nome.';
    if (row.type === 'BANK') return null;
    if (!/^\d{4}$/.test(d.lastDigits)) return 'Informe os 4 últimos dígitos.';
    if (!validDay(d.closingDay) || !validDay(d.dueDay)) return 'Dias devem ficar entre 1 e 31.';
    if (!d.limit) return 'Informe o limite.';
  }
  return null;
}

function toTarget(row: AccountRow, d: Decision): PluggyLinkTarget {
  if (d.mode === 'ignore') return { kind: 'ignore' };
  if (d.mode === 'existing') {
    return row.type === 'BANK'
      ? { kind: 'existing_account', accountId: d.id }
      : { kind: 'existing_card', creditCardId: d.id };
  }
  if (d.mode === 'new' && row.type === 'BANK') {
    return {
      kind: 'new_account',
      name: d.name.trim(),
      bankId: d.bankId,
      icon: 'wallet',
      color: 'primary',
    };
  }
  const n = d as Extract<Decision, { mode: 'new' }>;
  return {
    kind: 'new_card',
    name: n.name.trim(),
    lastDigits: n.lastDigits,
    brandId: n.brandId,
    limit: n.limit,
    closingDay: Number(n.closingDay),
    dueDay: Number(n.dueDay),
  };
}

export interface PluggyItemLinkDialogProps {
  open: boolean;
  onClose: () => void;
  /** Quando informado, edita os vínculos do item em vez de cadastrar um novo. */
  item?: PluggyItemDto;
}

export function PluggyItemLinkDialog({ open, onClose, item }: PluggyItemLinkDialogProps) {
  const editing = Boolean(item);
  const [preview, setPreview] = useState<PluggyItemPreviewDto | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>(() =>
    item ? initialDecisions(item) : {},
  );
  const [itemName, setItemName] = useState(item?.name ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const { data: accounts = [] } = useAccounts();
  const { data: cards = [] } = useCards();
  const previewItem = usePreviewPluggyItem();
  const createItem = useCreatePluggyItem();
  const updateLinks = useUpdatePluggyItemLinks();
  const renameItem = useRenamePluggyItem();

  const {
    register,
    handleSubmit,
    formState: { errors: idErrors },
  } = useForm<PluggyItemPreviewInput>({ resolver: zodResolver(pluggyItemPreviewInputSchema) });

  const rows: AccountRow[] = useMemo(() => {
    if (item) {
      return item.links.map((l) => ({
        pluggyAccountId: l.pluggyAccountId,
        type: l.type,
        name: l.name,
        maskedNumber: l.maskedNumber,
      }));
    }
    return preview?.accounts ?? [];
  }, [item, preview]);

  const accountOptions: SelectOption[] = accounts.map((a) => ({ value: a.id, label: a.name }));
  const cardOptions: SelectOption[] = cards.map((c) => ({
    value: c.id,
    label: `${c.name} •••• ${c.lastDigits}`,
  }));

  function close() {
    setPreview(null);
    setDecisions(item ? initialDecisions(item) : {});
    setErrors({});
    setItemName(item?.name ?? '');
    setNameError(null);
    setFormError(null);
    onClose();
  }

  const lookup = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await previewItem.mutateAsync(values.pluggyItemId);
      setPreview(result);
      setDecisions(Object.fromEntries(result.accounts.map((a) => [a.pluggyAccountId, { mode: 'unset' } as Decision])));
    } catch (error) {
      setFormError(pluggyErrorMessage(error, 'Não foi possível consultar o item no Pluggy.'));
    }
  });

  function setMode(row: AccountRow, mode: string) {
    setErrors((e) => ({ ...e, [row.pluggyAccountId]: '' }));
    setDecisions((prev) => {
      let next: Decision;
      if (mode === 'existing') next = { mode: 'existing', id: '' };
      else if (mode === 'new') next = { mode: 'new', ...newFieldsFor(row) };
      else if (mode === 'ignore') next = { mode: 'ignore' };
      else next = { mode: 'unset' };
      return { ...prev, [row.pluggyAccountId]: next };
    });
  }

  function patchNew(id: string, patch: Partial<NewFields>) {
    setDecisions((prev) => {
      const current = prev[id];
      if (!current || current.mode !== 'new') return prev;
      return { ...prev, [id]: { ...current, ...patch } };
    });
  }

  async function confirm() {
    setFormError(null);
    const nextErrors: Record<string, string> = {};
    for (const row of rows) {
      const err = decisionError(row, decisions[row.pluggyAccountId] ?? { mode: 'unset' });
      if (err) nextErrors[row.pluggyAccountId] = err;
    }
    setErrors(nextErrors);
    const trimmedName = itemName.trim();
    if (trimmedName.length > 80) {
      setNameError('Máximo de 80 caracteres');
      return;
    }
    setNameError(null);
    if (Object.keys(nextErrors).length > 0) return;

    const links: PluggyLinkInput[] = rows.map((row) => ({
      pluggyAccountId: row.pluggyAccountId,
      target: toTarget(row, decisions[row.pluggyAccountId] as Decision),
    }));
    try {
      if (item) {
        await updateLinks.mutateAsync({ id: item.id, input: { links } });
        // Vazio remove o nome (volta a exibir a instituição); só chama quando mudou.
        if (trimmedName !== (item.name ?? '')) {
          await renameItem.mutateAsync({ id: item.id, name: trimmedName || null });
        }
      } else if (preview) {
        await createItem.mutateAsync({
          pluggyItemId: preview.pluggyItemId,
          ...(trimmedName ? { name: trimmedName } : {}),
          links,
        });
      }
      close();
    } catch (error) {
      setFormError(pluggyErrorMessage(error, 'Não foi possível salvar os vínculos.'));
    }
  }

  const showAccounts = editing || preview !== null;
  const saving = createItem.isPending || updateLinks.isPending || renameItem.isPending;

  return (
    <Modal
      open={open}
      onClose={close}
      title={editing ? `Editar item — ${item?.name ?? item?.institutionName}` : 'Adicionar item do Pluggy'}
      description={
        showAccounts
          ? 'Para cada conta do Pluggy, vincule a uma existente, crie uma nova ou ignore.'
          : 'Informe o Item ID (conexão criada no painel do Pluggy).'
      }
      className="max-w-2xl"
    >
      {!showAccounts ? (
        <form onSubmit={lookup} className="flex flex-col gap-4" noValidate>
          <Input
            label="Item ID"
            placeholder="00000000-0000-0000-0000-000000000000"
            autoComplete="off"
            error={
              idErrors.pluggyItemId ? 'Informe um Item ID válido (UUID).' : undefined
            }
            {...register('pluggyItemId')}
          />
          {formError ? (
            <p role="alert" className="text-danger text-sm">
              {formError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close}>
              Cancelar
            </Button>
            <Button type="submit" loading={previewItem.isPending}>
              Buscar contas
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          {!editing && preview ? (
            <p className="text-text text-sm font-medium">{preview.institutionName}</p>
          ) : null}
          <Input
            label="Nome do item (opcional)"
            placeholder={item?.institutionName ?? preview?.institutionName}
            helpText="Um nome para identificar este item, ex.: “Nubank pessoal”."
            maxLength={80}
            autoComplete="off"
            error={nameError ?? undefined}
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
          />
          {rows.map((row) => {
            const d = decisions[row.pluggyAccountId] ?? { mode: 'unset' };
            const existingOptions = row.type === 'BANK' ? accountOptions : cardOptions;
            const label = `${row.name}${row.maskedNumber ? ` (${row.maskedNumber})` : ''}`;
            return (
              <fieldset
                key={row.pluggyAccountId}
                className="border-border flex flex-col gap-3 rounded-card border p-4"
              >
                <legend className="text-text px-1 text-sm font-semibold">
                  {label} · {row.type === 'BANK' ? 'Conta' : 'Cartão de crédito'}
                </legend>
                <Select
                  label={`Ação para ${row.name}`}
                  value={d.mode}
                  onChange={(e) => setMode(row, e.target.value)}
                  options={[
                    { value: 'unset', label: 'Selecione…', disabled: true },
                    {
                      value: 'existing',
                      label: row.type === 'BANK' ? 'Vincular a conta existente' : 'Vincular a cartão existente',
                    },
                    { value: 'new', label: row.type === 'BANK' ? 'Criar nova conta' : 'Criar novo cartão' },
                    { value: 'ignore', label: 'Ignorar' },
                  ]}
                />
                {d.mode === 'existing' ? (
                  <Select
                    label={row.type === 'BANK' ? 'Conta' : 'Cartão'}
                    value={d.id}
                    placeholder={row.type === 'BANK' ? 'Selecione a conta' : 'Selecione o cartão'}
                    options={existingOptions}
                    onChange={(e) =>
                      setDecisions((p) => ({
                        ...p,
                        [row.pluggyAccountId]: { mode: 'existing', id: e.target.value },
                      }))
                    }
                  />
                ) : null}
                {d.mode === 'new' ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Input
                      label="Nome"
                      value={d.name}
                      onChange={(e) => patchNew(row.pluggyAccountId, { name: e.target.value })}
                    />
                    {row.type === 'BANK' ? (
                      <BankSelect
                        label="Banco"
                        value={d.bankId}
                        onChange={(bankId) => patchNew(row.pluggyAccountId, { bankId })}
                      />
                    ) : (
                      <>
                        <Input
                          label="4 últimos dígitos"
                          inputMode="numeric"
                          maxLength={4}
                          value={d.lastDigits}
                          onChange={(e) =>
                            patchNew(row.pluggyAccountId, { lastDigits: e.target.value })
                          }
                        />
                        <Select
                          label="Bandeira"
                          options={BRAND_OPTIONS}
                          value={d.brandId}
                          onChange={(e) =>
                            patchNew(row.pluggyAccountId, { brandId: e.target.value })
                          }
                        />
                        <CurrencyInput
                          label="Limite"
                          value={d.limit}
                          onChange={(limit) => patchNew(row.pluggyAccountId, { limit })}
                        />
                        <Input
                          label="Dia de fechamento"
                          type="number"
                          min={1}
                          max={31}
                          value={d.closingDay}
                          onChange={(e) =>
                            patchNew(row.pluggyAccountId, { closingDay: e.target.value })
                          }
                        />
                        <Input
                          label="Dia de vencimento"
                          type="number"
                          min={1}
                          max={31}
                          value={d.dueDay}
                          onChange={(e) =>
                            patchNew(row.pluggyAccountId, { dueDay: e.target.value })
                          }
                        />
                      </>
                    )}
                  </div>
                ) : null}
                {errors[row.pluggyAccountId] ? (
                  <p role="alert" className="text-danger text-sm">
                    {errors[row.pluggyAccountId]}
                  </p>
                ) : null}
              </fieldset>
            );
          })}

          {formError ? (
            <p role="alert" className="text-danger text-sm">
              {formError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close}>
              Cancelar
            </Button>
            <Button type="button" onClick={confirm} loading={saving}>
              {editing ? 'Salvar vínculos' : 'Cadastrar item'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
