import { z } from 'zod';
import { moneyAmountSchema } from '../common/money.js';
import { bankSchema } from '../reference/bank.js';
import { brandSchema } from '../reference/brand.js';
import { iconKeySchema } from '../reference/icon.js';
import { colorTokenSchema } from '../reference/color.js';

export const pluggyItemStatusSchema = z.enum(['active', 'needs_attention']);
export type PluggyItemStatus = z.infer<typeof pluggyItemStatusSchema>;

export const pluggyAccountTypeSchema = z.enum(['BANK', 'CREDIT']);
export type PluggyAccountType = z.infer<typeof pluggyAccountTypeSchema>;

export const pluggyItemPreviewInputSchema = z.object({
  pluggyItemId: z.string().uuid(),
});
export type PluggyItemPreviewInput = z.infer<typeof pluggyItemPreviewInputSchema>;

export const pluggyPreviewAccountSchema = z.object({
  pluggyAccountId: z.string().uuid(),
  type: pluggyAccountTypeSchema,
  name: z.string(),
  maskedNumber: z.string().nullable(),
  currencyCode: z.string().length(3),
  balance: moneyAmountSchema,
  creditData: z
    .object({
      brand: z.string().nullable(),
      creditLimit: moneyAmountSchema.nullable(),
      closingDay: z.number().int().min(1).max(31).nullable(),
      dueDay: z.number().int().min(1).max(31).nullable(),
    })
    .nullable(),
});
export type PluggyPreviewAccount = z.infer<typeof pluggyPreviewAccountSchema>;

export const pluggyItemPreviewDtoSchema = z.object({
  pluggyItemId: z.string().uuid(),
  institutionName: z.string(),
  itemStatus: z.string(),
  accounts: z.array(pluggyPreviewAccountSchema),
});
export type PluggyItemPreviewDto = z.infer<typeof pluggyItemPreviewDtoSchema>;

/** O que fazer com cada conta/cartão do item: vincular a existente, criar nova ou ignorar (FR-008). */
export const pluggyLinkTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing_account'), accountId: z.string().uuid() }),
  z.object({ kind: z.literal('existing_card'), creditCardId: z.string().uuid() }),
  z.object({
    kind: z.literal('new_account'),
    name: z.string().trim().min(1).max(60),
    bankId: bankSchema,
    icon: iconKeySchema,
    color: colorTokenSchema,
  }),
  z.object({
    kind: z.literal('new_card'),
    name: z.string().trim().min(1).max(60),
    lastDigits: z.string().regex(/^\d{4}$/),
    brandId: brandSchema,
    limit: moneyAmountSchema,
    closingDay: z.number().int().min(1).max(31),
    dueDay: z.number().int().min(1).max(31),
  }),
  z.object({ kind: z.literal('ignore') }),
]);
export type PluggyLinkTarget = z.infer<typeof pluggyLinkTargetSchema>;

export const pluggyLinkInputSchema = z.object({
  pluggyAccountId: z.string().uuid(),
  target: pluggyLinkTargetSchema,
});
export type PluggyLinkInput = z.infer<typeof pluggyLinkInputSchema>;

/** Nome dado pelo usuário ao item (opcional; sem nome, exibe-se a instituição). */
export const pluggyItemNameSchema = z.string().trim().min(1, 'Informe um nome').max(80, 'Máximo de 80 caracteres');

export const pluggyItemCreateInputSchema = z.object({
  pluggyItemId: z.string().uuid(),
  name: pluggyItemNameSchema.optional(),
  links: z.array(pluggyLinkInputSchema).min(1),
});
export type PluggyItemCreateInput = z.infer<typeof pluggyItemCreateInputSchema>;

/** `name: null` remove o nome (volta a exibir a instituição). */
export const pluggyItemRenameInputSchema = z.object({
  name: pluggyItemNameSchema.nullable(),
});
export type PluggyItemRenameInput = z.infer<typeof pluggyItemRenameInputSchema>;

export const pluggyItemLinksInputSchema = z.object({
  links: z.array(pluggyLinkInputSchema).min(1),
});
export type PluggyItemLinksInput = z.infer<typeof pluggyItemLinksInputSchema>;

export const pluggyAccountLinkDtoSchema = z.object({
  id: z.string().uuid(),
  pluggyAccountId: z.string().uuid(),
  type: pluggyAccountTypeSchema,
  name: z.string(),
  maskedNumber: z.string().nullable(),
  targetKind: z.enum(['account', 'credit_card', 'ignored']),
  accountId: z.string().uuid().nullable(),
  creditCardId: z.string().uuid().nullable(),
});
export type PluggyAccountLinkDto = z.infer<typeof pluggyAccountLinkDtoSchema>;

export const pluggyItemDtoSchema = z.object({
  id: z.string().uuid(),
  pluggyItemId: z.string().uuid(),
  institutionName: z.string(),
  /** Nome dado pelo usuário; null = não definido. */
  name: z.string().nullable(),
  status: pluggyItemStatusSchema,
  statusReason: z.string().nullable(),
  lastSuccessAt: z.string().datetime().nullable(),
  links: z.array(pluggyAccountLinkDtoSchema),
});
export type PluggyItemDto = z.infer<typeof pluggyItemDtoSchema>;
