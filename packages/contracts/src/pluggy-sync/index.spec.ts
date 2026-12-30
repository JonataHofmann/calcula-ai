import { describe, expect, it } from 'vitest';
import {
  pluggyItemCreateInputSchema,
  pluggyItemRenameInputSchema,
  pluggyLinkTargetSchema,
  pluggySyncConfigDtoSchema,
  pluggySyncConfigInputSchema,
} from './index.js';

describe('pluggy-sync contracts', () => {
  it('accepts only the allowed intervals', () => {
    const base = { clientId: 'abc', refreshOnSchedule: false, enabled: true };
    expect(pluggySyncConfigInputSchema.safeParse({ ...base, intervalHours: 6 }).success).toBe(true);
    expect(pluggySyncConfigInputSchema.safeParse({ ...base, intervalHours: 5 }).success).toBe(false);
  });

  it('allows omitting clientSecret on update but rejects empty', () => {
    const base = { clientId: 'abc', intervalHours: 24, refreshOnSchedule: false, enabled: true };
    expect(pluggySyncConfigInputSchema.safeParse(base).success).toBe(true);
    expect(pluggySyncConfigInputSchema.safeParse({ ...base, clientSecret: '' }).success).toBe(false);
  });

  it('config DTO strips a clientSecret field', () => {
    const parsed = pluggySyncConfigDtoSchema.parse({
      clientIdHint: 'a1b2',
      clientSecretSet: true,
      intervalHours: 24,
      refreshOnSchedule: false,
      enabled: true,
      status: 'active',
      statusReason: null,
      nextRunAt: null,
      lastRunAt: null,
      running: false,
      clientSecret: 'leak',
    });
    expect(parsed).not.toHaveProperty('clientSecret');
  });

  it('link target is a discriminated union and new_card uses decimal-string money', () => {
    const card = {
      kind: 'new_card',
      name: 'Itaú Visa',
      lastDigits: '9876',
      brandId: 'visa',
      limit: '8000.00',
      closingDay: 25,
      dueDay: 5,
    };
    expect(pluggyLinkTargetSchema.safeParse(card).success).toBe(true);
    expect(pluggyLinkTargetSchema.safeParse({ ...card, limit: 8000 }).success).toBe(false);
    expect(pluggyLinkTargetSchema.safeParse({ ...card, brandId: 'not-a-brand' }).success).toBe(false);
    expect(pluggyLinkTargetSchema.safeParse({ kind: 'ignore' }).success).toBe(true);
  });

  it('item create requires at least one link', () => {
    expect(
      pluggyItemCreateInputSchema.safeParse({
        pluggyItemId: '11111111-1111-4111-8111-111111111111',
        links: [],
      }).success,
    ).toBe(false);
  });

  it('validates the optional item name (trimmed, 1-80 chars; null clears it)', () => {
    const link = { pluggyAccountId: '11111111-1111-4111-8111-111111111111', target: { kind: 'ignore' } };
    const base = { pluggyItemId: '22222222-2222-4222-8222-222222222222', links: [link] };
    expect(pluggyItemCreateInputSchema.safeParse(base).success).toBe(true);
    expect(pluggyItemCreateInputSchema.parse({ ...base, name: '  Nubank  ' }).name).toBe('Nubank');
    expect(pluggyItemCreateInputSchema.safeParse({ ...base, name: '   ' }).success).toBe(false);
    expect(pluggyItemCreateInputSchema.safeParse({ ...base, name: 'x'.repeat(81) }).success).toBe(false);
    expect(pluggyItemRenameInputSchema.safeParse({ name: null }).success).toBe(true);
    expect(pluggyItemRenameInputSchema.safeParse({ name: '' }).success).toBe(false);
  });
});
