'use client';

import { useEffect, useRef } from 'react';
import { useAppDispatch, useAppSelector } from '../../hooks/use-store';
import {
  persistAvatar,
  readPersistedAvatar,
  restoreAvatar,
  selectAvatar,
} from '../../store/assistant-avatar-slice';

/** Reidrata o avatar do localStorage na montagem e persiste cada alteração. Usar uma vez por página. */
export function useAvatarPersistence() {
  const dispatch = useAppDispatch();
  const avatar = useAppSelector(selectAvatar);
  const hydrated = useRef(false);

  useEffect(() => {
    dispatch(restoreAvatar(readPersistedAvatar()));
    hydrated.current = true;
  }, [dispatch]);

  useEffect(() => {
    if (hydrated.current) persistAvatar(avatar);
  }, [avatar]);
}
