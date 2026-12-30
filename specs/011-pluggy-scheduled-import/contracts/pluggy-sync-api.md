# Contract: Pluggy Sync API (web → BFF → banking-ms)

Rotas públicas do BFF em `/pluggy-sync/*`, repassadas 1:1 ao `banking-ms` com o token da
sessão. `userId` vem **só** do JWT. Recurso de outro usuário → 404. Schemas Zod em
`packages/contracts/src/pluggy-sync/` (ver `contracts-zod.md`). Erros no formato padrão
`{ code, message }`.

## Configuração

### `GET /pluggy-sync/config` → 200 `PluggySyncConfigDto` | 404 (não configurado)

```json
{
  "clientIdHint": "…a1b2",
  "clientSecretSet": true,
  "intervalHours": 24,
  "refreshOnSchedule": false,
  "enabled": true,
  "status": "active",
  "statusReason": null,
  "nextRunAt": "2026-12-29T03:00:00.000Z",
  "lastRunAt": "2026-12-28T03:01:12.000Z",
  "running": false
}
```
O Client Secret **nunca** aparece em resposta.

### `PUT /pluggy-sync/config` (body `PluggySyncConfigInput`) → 200 `PluggySyncConfigDto`

```json
{ "clientId": "abc", "clientSecret": "xyz", "intervalHours": 6, "refreshOnSchedule": true, "enabled": true }
```
- `clientSecret` obrigatório na criação; opcional na atualização (omitido = mantém o atual).
- Se `clientId` ou `clientSecret` mudarem, valida com `POST /auth` do Pluggy antes de gravar.
- 422 `pluggy_invalid_credentials` se o Pluggy recusar; nada é gravado.
- Credencial válida volta `status` para `active`.

### `GET /pluggy-sync/status` → 200 `PluggySyncStatusDto`

```json
{
  "configured": true,
  "needsAttention": true,
  "reasons": [
    { "kind": "item", "itemId": "uuid", "code": "login_error", "message": "Reautentique o Itaú no Pluggy." },
    { "kind": "last_run", "runId": "uuid", "code": "pluggy_unavailable", "message": "…" }
  ]
}
```

## Items e vínculos

### `POST /pluggy-sync/items/preview` (body `{ pluggyItemId }`) → 200 `PluggyItemPreviewDto`

```json
{
  "pluggyItemId": "uuid",
  "institutionName": "Itaú",
  "itemStatus": "UPDATED",
  "accounts": [
    { "pluggyAccountId": "uuid", "type": "BANK", "name": "Conta Corrente", "maskedNumber": "…1234", "currencyCode": "BRL", "balance": "1520.33" },
    { "pluggyAccountId": "uuid", "type": "CREDIT", "name": "Itaú Visa", "maskedNumber": "…9876", "currencyCode": "BRL",
      "creditData": { "brand": "VISA", "creditLimit": "8000.00", "closingDay": 25, "dueDay": 5 } }
  ]
}
```
Somente `BANK` e `CREDIT` (FR-007). 404 `pluggy_item_not_found`; 422 se a configuração não
existir ou estiver inválida; 409 `pluggy_item_already_registered`.

### `POST /pluggy-sync/items` (header `Idempotency-Key`, body `PluggyItemCreateInput`) → 201 `PluggyItemDto`

```json
{
  "pluggyItemId": "uuid",
  "links": [
    { "pluggyAccountId": "uuid", "target": { "kind": "existing_account", "accountId": "uuid" } },
    { "pluggyAccountId": "uuid", "target": { "kind": "new_card", "name": "Itaú Visa", "lastDigits": "9876",
        "brandId": "visa", "limit": "8000.00", "closingDay": 25, "dueDay": 5 } },
    { "pluggyAccountId": "uuid", "target": { "kind": "ignore" } }
  ]
}
```
`target.kind`: `existing_account` | `existing_card` | `new_account` (`name`, `bankId`,
`icon`, `color`) | `new_card` | `ignore`. `bankId` e `brandId` são os **slugs** do catálogo
do app (ex.: `nubank`, `visa` — `bankSchema`/`brandSchema`), `icon` e `color` seguem
`iconKeySchema`/`colorTokenSchema`; não são UUIDs. Tipo incompatível (BANK→card, CREDIT→account) → 422.
Conta/cartão alheio → 404. Já vinculado (aqui ou na 006) → 409 `pluggy_link_conflict`.
Toda conta Pluggy do item deve aparecer em `links`.

### `GET /pluggy-sync/items` → 200 `PluggyItemDto[]`

```json
[{ "id": "uuid", "pluggyItemId": "uuid", "institutionName": "Itaú", "status": "active",
   "statusReason": null, "lastSuccessAt": "…",
   "links": [{ "id": "uuid", "pluggyAccountId": "uuid", "type": "BANK", "name": "Conta Corrente",
               "maskedNumber": "…1234", "targetKind": "account", "accountId": "uuid", "creditCardId": null }] }]
```
Items `removed` não são listados.

### `PUT /pluggy-sync/items/:id/links` (body `{ links: [...] }`) → 200 `PluggyItemDto`

Mesmas regras do POST (re-mapeamento; pode incluir contas novas que surgiram no item).

### `PUT /pluggy-sync/items/:id/name` (body `{ name: string | null }`) → 200 `PluggyItemDto`
Define (1–80 caracteres, aparado) ou limpa (`null`) o nome do item; só local. `POST /pluggy-sync/items`
aceita `name` opcional. `PluggyItemDto.name` é o nome do usuário (`null` = não definido).

### `DELETE /pluggy-sync/items/:id` → 204

Marca `removed`. Transações e logs permanecem (FR-010).

### `GET /pluggy-sync/runs/:id/items/:runItemId/payload` → 200 `PluggyRunItemPayloadDto`
O JSON como o Pluggy devolveu para um item da execução: `{ runItemId, runId, receivedAt, accounts:
[{ pluggyAccountId, type, name, windowFrom, windowTo, error, transactions: [raw…] }] }`. Guardado 14
dias; 404 para outro usuário, inexistente ou expirado.

## Limpeza

### `DELETE /pluggy-sync/imported-data` → 200 `PluggyClearDataResultDto`
`{ "removedCount": 12, "alreadyGoneCount": 0 }`. Remove do app todas as transações importadas pelo
Pluggy (rastreadas em `pluggy_imported_transaction`, inclusive as editadas pelo usuário) e esquece
o rastreio; o histórico de execuções é mantido. Sem configuração ou sem transações → zeros.
409 `pluggy_run_in_progress` enquanto uma importação estiver em andamento.

## Execuções (log)

### `POST /pluggy-sync/runs` → 202 `{ "runId": "uuid" }`

Dispara "Importar agora" (sempre pede atualização dos items). 409 `pluggy_run_in_progress` se
já houver execução. 422 se integração não configurada/desativada.

### `GET /pluggy-sync/runs?page=1&pageSize=20` → 200 `Paginated<PluggyImportRunSummaryDto>`

```json
{ "items": [{ "id": "uuid", "trigger": "scheduled", "status": "partial",
    "startedAt": "…", "finishedAt": "…",
    "counts": { "imported": 12, "updated": 1, "removed": 0, "duplicate": 3, "error": 1 } }],
  "page": 1, "pageSize": 20, "totalItems": 57, "totalPages": 3 }
```
Ordenado por `startedAt DESC`.

### `GET /pluggy-sync/runs/:id` → 200 `PluggyImportRunDetailDto`

Resumo + `items[]` (por item: instituição, status, janela, refresh, contagens, mensagem).

### `GET /pluggy-sync/runs/:id/entries?action=created&page=1&pageSize=50` → 200 `Paginated<PluggyImportRunEntryDto>`

```json
{ "items": [{ "id": "uuid", "action": "created", "transactionId": "uuid",
    "description": "PADARIA X", "amount": "23.50", "date": "2026-12-27", "type": "expense",
    "categoryId": "uuid", "accountId": null, "creditCardId": "uuid",
    "installmentNumber": null, "installmentCount": null, "reason": null }],
  "page": 1, "pageSize": 50, "totalItems": 12, "totalPages": 1 }
```
`action` opcional (padrão: todas).
`reason` (nulo ou): `duplicate_external`, `duplicate_equivalent`, `reconciled`,
`claimed_installment`, `projected_installment`, `unsupported_currency`, `invalid_amount`, `skipped_user_edited`.
`transactionId` nulo quando não houve gravação. Runs encerradas por reinício têm
`status = failed` e `errorCode = interrupted`.
