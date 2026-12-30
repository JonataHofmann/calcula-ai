import { HttpException } from '@nestjs/common';
import type { PluggySyncErrorCode } from '@finance/contracts';

/** No Pluggy configuration exists for the user: 404. */
export class PluggySyncConfigNotFoundError extends Error {
  constructor() {
    super('Pluggy sync configuration not found');
    this.name = 'PluggySyncConfigNotFoundError';
  }
}

/** Business input rejected by the service (e.g. Client Secret missing on creation): 400. */
export class PluggySyncValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluggySyncValidationError';
  }
}

/** HTTP error with a stable `code` from PLUGGY_SYNC_ERROR_CODES (body `{ code, message }`). */
export function pluggySyncHttpError(
  status: number,
  code: PluggySyncErrorCode,
  message: string,
): HttpException {
  return new HttpException({ code, message }, status);
}

/** The import run does not exist for this user (or belongs to another one): 404. */
export class PluggyRunNotFoundError extends Error {
  constructor() {
    super('Pluggy import run not found');
    this.name = 'PluggyRunNotFoundError';
  }
}
