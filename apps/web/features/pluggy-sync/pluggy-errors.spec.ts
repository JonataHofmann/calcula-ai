import { describe, expect, it } from 'vitest';
import { ApiError } from '../../services/api-client';
import { pluggyErrorMessage } from './pluggy-errors';

const msg = (status: number, code?: string) =>
  pluggyErrorMessage(new ApiError(status, 'e', code), 'fallback');

describe('pluggyErrorMessage', () => {
  it('maps 422 invalid credentials', () => {
    expect(msg(422, 'pluggy_invalid_credentials')).toMatch(/recusou/);
  });
  it('maps each 409 by code', () => {
    expect(msg(409, 'pluggy_run_in_progress')).toBe('Já existe uma importação em andamento.');
    expect(msg(409, 'pluggy_item_already_registered')).toBe('Este item já está cadastrado.');
    expect(msg(409, 'pluggy_link_conflict')).toMatch(/já está vinculado/);
    expect(msg(409, 'pluggy_link_type_mismatch')).toMatch(/Tipo incompatível/);
  });
  it('uses a neutral message for an unknown 409', () => {
    const m = msg(409);
    expect(m).not.toMatch(/importação em andamento/);
    expect(m).not.toBe('fallback');
  });
  it('returns fallback for other errors', () => {
    expect(pluggyErrorMessage(new Error('x'), 'fallback')).toBe('fallback');
  });
});
