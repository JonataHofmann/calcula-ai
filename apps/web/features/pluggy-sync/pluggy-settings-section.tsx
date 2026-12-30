'use client';

import { useState } from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  pluggySyncConfigInputSchema,
  type PluggySyncConfigDto,
  type PluggySyncConfigInput,
} from '@finance/contracts';
import { Badge, Button, Card, Input, Modal, Select, Skeleton, Switch } from '@finance/ui';
import { Plug } from 'lucide-react';
import { pluggyErrorMessage } from './pluggy-errors';
import {
  useClearPluggyImportedData,
  usePluggyConfig,
  useSavePluggyConfig,
  useStartPluggyRun,
} from './use-pluggy-sync';

const INTERVAL_OPTIONS = [
  { value: '1', label: 'A cada 1 hora' },
  { value: '6', label: 'A cada 6 horas' },
  { value: '12', label: 'A cada 12 horas' },
  { value: '24', label: 'A cada 24 horas' },
];

/** Formulário aceita secret vazio (= manter o atual na edição). */
const formSchema = pluggySyncConfigInputSchema.extend({
  clientSecret: z.string().max(256, 'Máximo de 256 caracteres').optional(),
});
type FormValues = z.infer<typeof formSchema>;

function defaults(config: PluggySyncConfigDto | null | undefined): FormValues {
  return {
    clientId: '',
    clientSecret: '',
    intervalHours: config?.intervalHours ?? 24,
    refreshOnSchedule: config?.refreshOnSchedule ?? false,
    enabled: config?.enabled ?? true,
  };
}

function formatDateTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('pt-BR') : '—';
}

export function PluggySettingsSection() {
  const { data: config, isLoading } = usePluggyConfig();
  const save = useSavePluggyConfig();
  const startRun = useStartPluggyRun();
  const clearData = useClearPluggyImportedData();
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [runMessage, setRunMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const configured = Boolean(config);
  const {
    control,
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    values: defaults(config),
    resetOptions: { keepDirtyValues: true },
  });

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    setSaved(false);
    const secret = values.clientSecret?.trim() ? values.clientSecret : undefined;
    if (!configured && !secret) {
      setError('clientSecret', { message: 'Informe o Client Secret' });
      return;
    }
    // Na edição, secret omitido = mantém o atual: o campo nem é enviado.
    const payload: PluggySyncConfigInput = {
      clientId: values.clientId,
      intervalHours: values.intervalHours,
      refreshOnSchedule: values.refreshOnSchedule,
      enabled: values.enabled,
      ...(secret ? { clientSecret: secret } : {}),
    };
    try {
      await save.mutateAsync(payload);
      setSaved(true);
      resetField('clientSecret', { defaultValue: '' });
    } catch (error) {
      setFormError(pluggyErrorMessage(error, 'Não foi possível salvar a configuração.'));
    }
  });

  async function handleRunNow() {
    setRunMessage(null);
    try {
      await startRun.mutateAsync();
      setRunMessage({ tone: 'ok', text: 'Importação iniciada. Acompanhe em "Ver execuções".' });
    } catch (error) {
      setRunMessage({
        tone: 'error',
        text: pluggyErrorMessage(error, 'Não foi possível iniciar a importação.'),
      });
    }
  }

  async function handleClear() {
    setClearError(null);
    try {
      const result = await clearData.mutateAsync();
      setConfirmingClear(false);
      setRunMessage({
        tone: 'ok',
        text:
          result.removedCount === 0
            ? 'Nenhuma transação importada pelo Pluggy para remover.'
            : `${result.removedCount} transações importadas pelo Pluggy foram removidas.`,
      });
    } catch (error) {
      setClearError(pluggyErrorMessage(error, 'Não foi possível limpar os dados do Pluggy.'));
    }
  }

  const running = config?.running === true;

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-start gap-3">
        <span className="bg-primary-soft text-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
          <Plug className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-text text-sm font-semibold">Integração Pluggy</p>
            {config?.status === 'needs_attention' ? (
              <Badge variant="warning">Atenção</Badge>
            ) : null}
          </div>
          <p className="text-text-muted text-sm">
            Informe suas credenciais do Pluggy para importar transações automaticamente. O Client
            Secret é guardado cifrado e nunca é exibido novamente.
          </p>
          {config?.statusReason ? (
            <p className="text-warning mt-1 text-sm">{config.statusReason}</p>
          ) : null}
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Client ID"
              autoComplete="off"
              placeholder={config ? `••••${config.clientIdHint}` : undefined}
              helpText={config ? 'Digite novamente o Client ID para confirmar a alteração.' : undefined}
              error={errors.clientId?.message}
              {...register('clientId')}
            />
            <Input
              label="Client Secret"
              type="password"
              autoComplete="new-password"
              placeholder={config?.clientSecretSet ? '••••' : undefined}
              helpText={
                config?.clientSecretSet ? 'Deixe em branco para manter o secret atual.' : undefined
              }
              error={errors.clientSecret?.message}
              {...register('clientSecret')}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Controller
              control={control}
              name="intervalHours"
              render={({ field }) => (
                <Select
                  label="Frequência da busca automática"
                  options={INTERVAL_OPTIONS}
                  value={String(field.value)}
                  onChange={(e) => field.onChange(Number(e.target.value))}
                  error={errors.intervalHours?.message}
                />
              )}
            />
            <div className="flex flex-col justify-end gap-3">
              <Controller
                control={control}
                name="refreshOnSchedule"
                render={({ field }) => (
                  <Switch
                    label="Atualizar items nas execuções agendadas"
                    checked={field.value}
                    onChange={(e) => field.onChange(e.target.checked)}
                  />
                )}
              />
              <Controller
                control={control}
                name="enabled"
                render={({ field }) => (
                  <Switch
                    label="Importação automática ativa"
                    checked={field.value}
                    onChange={(e) => field.onChange(e.target.checked)}
                  />
                )}
              />
            </div>
          </div>

          {formError ? (
            <p role="alert" className="text-danger text-sm">
              {formError}
            </p>
          ) : null}
          {saved ? (
            <p role="status" className="text-success text-sm">
              Configuração salva.
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" loading={save.isPending}>
              Salvar configuração
            </Button>
          </div>
        </form>
      )}

      {config ? (
        <div className="border-border flex flex-col gap-3 border-t pt-4">
          <div className="text-text-muted flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span>Última importação: {formatDateTime(config.lastRunAt)}</span>
            <span>Próxima importação: {formatDateTime(config.nextRunAt)}</span>
          </div>
          {runMessage ? (
            <p
              role={runMessage.tone === 'error' ? 'alert' : 'status'}
              className={runMessage.tone === 'error' ? 'text-danger text-sm' : 'text-success text-sm'}
            >
              {runMessage.text}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href="/configuracoes/importacoes-pluggy"
              className="text-primary text-sm font-medium hover:underline"
            >
              Ver execuções
            </Link>
            <Button
              variant="secondary"
              onClick={handleRunNow}
              loading={startRun.isPending}
              disabled={running || startRun.isPending}
            >
              {running ? 'Importação em andamento…' : 'Importar agora'}
            </Button>
          </div>
          <div className="flex justify-end">
            <Button
              variant="destructive"
              onClick={() => {
                setClearError(null);
                setConfirmingClear(true);
              }}
              disabled={running}
            >
              Limpar dados do Pluggy
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        open={confirmingClear}
        onClose={() => setConfirmingClear(false)}
        title="Limpar dados do Pluggy"
        description="Remove do app todas as transações importadas pelo Pluggy, inclusive as que você editou. Transações lançadas manualmente, por importação de fatura ou pela conexão bancária não são afetadas."
      >
        <div className="flex flex-col gap-4">
          <p className="text-text text-sm">
            O histórico de execuções é mantido. A próxima importação poderá trazer as transações
            novamente. Esta ação não pode ser desfeita.
          </p>
          {clearError ? (
            <p role="alert" className="text-danger text-sm">
              {clearError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmingClear(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleClear} loading={clearData.isPending}>
              Remover transações
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
