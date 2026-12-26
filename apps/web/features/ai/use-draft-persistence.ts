'use client';

import { useEffect, useRef } from 'react';
import { useAppDispatch, useAppSelector } from '../../hooks/use-store';
import {
  persistDrafts,
  readPersistedDrafts,
  restoreDrafts,
} from '../../store/chat-draft-slice';

/**
 * Mantém os rascunhos em localStorage: o redirect de reautenticação (401) recarrega a página e
 * apagaria o Redux em memória. Restaura na montagem e persiste a cada mudança.
 */
export function useDraftPersistence() {
  const dispatch = useAppDispatch();
  const drafts = useAppSelector((state) => state.chatDraft.drafts);
  const hydrated = useRef(false);

  useEffect(() => {
    dispatch(restoreDrafts(readPersistedDrafts()));
    hydrated.current = true;
  }, [dispatch]);

  useEffect(() => {
    if (hydrated.current) persistDrafts(drafts);
  }, [drafts]);
}
