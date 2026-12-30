# Contract: `@finance/contracts` — `pluggy-sync`

Novo diretório `packages/contracts/src/pluggy-sync/`, exportado em `src/index.ts`. Dinheiro via
`moneyAmountSchema` (string decimal). Nomes indicativos:

| Arquivo | Schemas / tipos |
|---|---|
| `config.ts` | `pluggySyncIntervalSchema` (`z.union([1,6,12,24 literais])`), `pluggySyncConfigInputSchema` (`clientId` 1..128, `clientSecret` opcional 1..256, `intervalHours`, `refreshOnSchedule`, `enabled`), `pluggySyncConfigDtoSchema`, `pluggySyncStatusDtoSchema` |
| `item.ts` | `pluggyItemPreviewInputSchema` (`pluggyItemId` uuid), `pluggyItemPreviewDtoSchema`, `pluggyLinkTargetSchema` (discriminated union por `kind`: `existing_account`, `existing_card`, `new_account`, `new_card`, `ignore`), `pluggyItemCreateInputSchema`, `pluggyItemLinksInputSchema`, `pluggyItemDtoSchema`, `pluggyAccountLinkDtoSchema` |
| `run.ts` | `pluggyImportRunStatusSchema`, `pluggyImportRunTriggerSchema`, `pluggyImportRunCountsSchema`, `pluggyImportRunSummaryDtoSchema`, `pluggyImportRunDetailDtoSchema`, `pluggyImportRunItemDtoSchema`, `pluggyImportRunEntryActionSchema`, `pluggyImportRunEntryDtoSchema` (inclui `installmentNumber`/`installmentCount` nulos e `reason` enum: `duplicate_external`, `duplicate_equivalent`, `reconciled`, `claimed_installment`, `projected_installment`, `unsupported_currency`, `invalid_amount`, `skipped_user_edited`), `pluggyImportRunsQuerySchema` (`page`, `pageSize` ≤ 100), `pluggyImportRunEntriesQuerySchema` (+ `action` opcional) |

Regras:
- Nenhum DTO contém `clientSecret`, `apiKey` ou `userId`.
- `new_card.limit` usa `moneyAmountSchema`; `closingDay`/`dueDay` inteiros 1..31.
- Códigos de erro estáveis: `pluggy_invalid_credentials`, `pluggy_not_configured`,
  `pluggy_item_not_found`, `pluggy_item_already_registered`, `pluggy_link_conflict`,
  `pluggy_link_type_mismatch`, `pluggy_run_in_progress`.
