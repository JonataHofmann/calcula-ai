'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  PluggyImportRunEntryAction,
  PluggyItemCreateInput,
  PluggyItemLinksInput,
  PluggySyncConfigInput,
} from '@finance/contracts';
import {
  clearPluggyImportedData,
  createPluggyItem,
  getPluggyConfig,
  getPluggyRun,
  getPluggyRunItemPayload,
  getPluggyStatus,
  listPluggyItems,
  listPluggyRunEntries,
  listPluggyRuns,
  previewPluggyItem,
  removePluggyItem,
  renamePluggyItem,
  savePluggyConfig,
  startPluggyRun,
  updatePluggyItemLinks,
} from './pluggy-sync-api';
import { TRANSACTIONS_QUERY_KEY } from '../transactions/use-transactions';

export const PLUGGY_SYNC_QUERY_KEY = ['pluggy-sync'] as const;
const CONFIG_KEY = ['pluggy-sync', 'config'] as const;
const STATUS_KEY = ['pluggy-sync', 'status'] as const;
const ITEMS_KEY = ['pluggy-sync', 'items'] as const;
const RUNS_KEY = ['pluggy-sync', 'runs'] as const;

export function usePluggyConfig() {
  return useQuery({ queryKey: CONFIG_KEY, queryFn: getPluggyConfig });
}

export function useSavePluggyConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PluggySyncConfigInput) => savePluggyConfig(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: PLUGGY_SYNC_QUERY_KEY }),
  });
}

export function usePluggyStatus() {
  return useQuery({ queryKey: STATUS_KEY, queryFn: getPluggyStatus, staleTime: 60_000 });
}

export function usePreviewPluggyItem() {
  return useMutation({ mutationFn: (pluggyItemId: string) => previewPluggyItem(pluggyItemId) });
}

export function usePluggyItems() {
  return useQuery({ queryKey: ITEMS_KEY, queryFn: listPluggyItems });
}

function invalidateAfterItemChange(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: PLUGGY_SYNC_QUERY_KEY });
  // Vínculos podem ter criado contas/cartões novos.
  qc.invalidateQueries({ queryKey: ['accounts'] });
  qc.invalidateQueries({ queryKey: ['cards'] });
}

export function useCreatePluggyItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PluggyItemCreateInput) => createPluggyItem(input),
    onSuccess: () => invalidateAfterItemChange(qc),
  });
}

export function useUpdatePluggyItemLinks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: PluggyItemLinksInput }) =>
      updatePluggyItemLinks(id, input),
    onSuccess: () => invalidateAfterItemChange(qc),
  });
}

export function useRenamePluggyItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string | null }) => renamePluggyItem(id, { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: PLUGGY_SYNC_QUERY_KEY }),
  });
}

export function useRemovePluggyItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => removePluggyItem(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: PLUGGY_SYNC_QUERY_KEY }),
  });
}

export function useClearPluggyImportedData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => clearPluggyImportedData(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PLUGGY_SYNC_QUERY_KEY });
      qc.invalidateQueries({ queryKey: TRANSACTIONS_QUERY_KEY });
    },
  });
}

export function useStartPluggyRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => startPluggyRun(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PLUGGY_SYNC_QUERY_KEY });
      qc.invalidateQueries({ queryKey: TRANSACTIONS_QUERY_KEY });
    },
  });
}

export function usePluggyRuns(page: number, pageSize = 20) {
  return useQuery({
    queryKey: [...RUNS_KEY, 'list', page, pageSize],
    queryFn: () => listPluggyRuns(page, pageSize),
    placeholderData: keepPreviousData,
  });
}

export function usePluggyRun(id: string) {
  return useQuery({
    queryKey: [...RUNS_KEY, 'detail', id],
    queryFn: () => getPluggyRun(id),
    // Polling enquanto a execução está rodando.
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 3000 : false),
  });
}

/** JSON exactly as received from Pluggy for one item of a run; only fetched when `enabled` (modal open). */
export function usePluggyRunItemPayload(runId: string, runItemId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...RUNS_KEY, 'payload', runId, runItemId],
    queryFn: () => getPluggyRunItemPayload(runId, runItemId),
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

export function usePluggyRunEntries(
  id: string,
  action: PluggyImportRunEntryAction | undefined,
  page: number,
  pageSize = 50,
) {
  return useQuery({
    queryKey: [...RUNS_KEY, 'entries', id, action ?? 'all', page, pageSize],
    queryFn: () => listPluggyRunEntries(id, { action, page, pageSize }),
    placeholderData: keepPreviousData,
  });
}
