/** Códigos de erro estáveis da integração Pluggy com credenciais do usuário (spec 011). */
export const PLUGGY_SYNC_ERROR_CODES = {
  invalidCredentials: 'pluggy_invalid_credentials',
  notConfigured: 'pluggy_not_configured',
  itemNotFound: 'pluggy_item_not_found',
  itemAlreadyRegistered: 'pluggy_item_already_registered',
  linkConflict: 'pluggy_link_conflict',
  linkTypeMismatch: 'pluggy_link_type_mismatch',
  runInProgress: 'pluggy_run_in_progress',
} as const;

export type PluggySyncErrorCode =
  (typeof PLUGGY_SYNC_ERROR_CODES)[keyof typeof PLUGGY_SYNC_ERROR_CODES];
