---
description: "Task list for 011-pluggy-scheduled-import"
---

# Tasks: Importação Agendada via Pluggy (credenciais do usuário)

**Input**: Design documents from `/specs/011-pluggy-scheduled-import/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Obrigatórios e escritos **antes** da implementação (devem falhar primeiro) para regras de dinheiro, isolamento por usuário e proteção do Client Secret (Constituição VIII). Demais testes conforme listados.

**Organization**: Tarefas agrupadas por user story (spec.md: US1–US3 P1, US4 P2).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivos diferentes, sem dependência pendente)
- **[Story]**: US1..US4
- Caminhos relativos à raiz do repositório.

## Convenções que valem para todas as tarefas

- Backend segue `docs/backend-architecture.md`: módulo plano, regra em `<nome>.service.ts`, `@InjectRepository(Entity)`, **sem** `*.repository.ts`, controller sem entity/repository, `private readonly logger = new Logger(<Class>.name)` em controllers e services.
- `userId` só de `@CurrentUser()` (banking-ms `services/banking-ms/src/common/decorators/current-user.decorator.ts`); toda query filtra por `user_id`; recurso alheio → 404.
- Dinheiro: `numeric(18,2)` e string decimal; nunca `parseFloat` para cálculo.
- Validação de input com `ZodValidationPipe` + schemas de `@finance/contracts`.
- Nunca logar `clientSecret`, `apiKey` nem payload de transação.

---

## Phase 1: Setup (Shared Infrastructure)

- [X] T001 Criar o ADR `docs/decisions/ADR-016-pluggy-user-credentials-scheduled-import.md` (via `scripts/new-adr.sh`) registrando: credenciais Pluggy por usuário no `banking-ms`, AES-256-GCM com `PLUGGY_CREDENTIALS_KEY`, cron de 5 min com claim por `UPDATE` condicional, rota batch atômica por item na API-MS e coluna `user_edited_at` (research.md R1–R9)
- [X] T002 [P] Adicionar `PLUGGY_CREDENTIALS_KEY: z.string().optional()` em `libs/config/src/env.ts` e documentar a variável (com `openssl rand -base64 32`) nos `.env.example`/compose do banking-ms (`docker-compose.yml`, `docker-compose.apps.yml`, `services/banking-ms/.env.example` se existir)
- [X] T003 [P] Adicionar `clientSecret`, `*.clientSecret`, `client_secret`, `*.client_secret` aos caminhos de redaction em `libs/logger/src/logger.ts` e cobrir no teste existente `libs/logger/src/logger.spec.ts`
- [X] T004 [P] Criar o diretório de contratos `packages/contracts/src/pluggy-sync/` com `index.ts` vazio exportando os arquivos das próximas tarefas e incluir `export * from './pluggy-sync/index.js';` em `packages/contracts/src/index.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**⚠️ CRITICAL**: nenhuma user story começa antes desta fase.

### Contratos compartilhados

- [X] T005 [P] Criar `packages/contracts/src/pluggy-sync/config.ts` com `pluggySyncIntervalSchema` (literais 1|6|12|24), `pluggySyncConfigInputSchema` (`clientId` 1..128, `clientSecret` opcional 1..256, `intervalHours`, `refreshOnSchedule`, `enabled`), `pluggySyncConfigDtoSchema` (`clientIdHint`, `clientSecretSet`, `intervalHours`, `refreshOnSchedule`, `enabled`, `status`, `statusReason`, `nextRunAt`, `lastRunAt`, `running`) e `pluggySyncStatusDtoSchema` — conforme `specs/011-pluggy-scheduled-import/contracts/pluggy-sync-api.md` e `contracts-zod.md`
- [X] T006 [P] Criar `packages/contracts/src/pluggy-sync/item.ts` com `pluggyItemPreviewInputSchema`, `pluggyItemPreviewDtoSchema` (contas `BANK`/`CREDIT`, `balance`/`creditLimit` via `moneyAmountSchema`), `pluggyLinkTargetSchema` (discriminated union `existing_account|existing_card|new_account|new_card|ignore`), `pluggyItemCreateInputSchema`, `pluggyItemLinksInputSchema`, `pluggyAccountLinkDtoSchema`, `pluggyItemDtoSchema`
- [X] T007 [P] Criar `packages/contracts/src/pluggy-sync/run.ts` com `pluggyImportRunTriggerSchema`, `pluggyImportRunStatusSchema`, `pluggyImportRunCountsSchema`, `pluggyImportRunSummaryDtoSchema`, `pluggyImportRunItemDtoSchema`, `pluggyImportRunDetailDtoSchema`, `pluggyImportRunEntryActionSchema` (`created|updated|removed|duplicate|skipped_user_edited|error`), `pluggyImportRunEntryDtoSchema` (com `installmentNumber`/`installmentCount` nulos e enum de `reason` conforme `contracts/contracts-zod.md`), `pluggyImportRunsQuerySchema` (page, pageSize ≤ 100) e `pluggyImportRunEntriesQuerySchema` (+ `action` opcional), reutilizando `packages/contracts/src/common/pagination.ts`
- [X] T008 Constantes de código de erro (`pluggy_invalid_credentials`, `pluggy_not_configured`, `pluggy_item_not_found`, `pluggy_item_already_registered`, `pluggy_link_conflict`, `pluggy_link_type_mismatch`, `pluggy_run_in_progress`) exportadas em `packages/contracts/src/pluggy-sync/index.ts`; rodar `pnpm turbo run build --filter=@finance/contracts`

### Persistência banking-ms

- [X] T009 Criar a migration `services/banking-ms/src/database/migrations/1767000000000-create-pluggy-sync-schema.ts` com as 7 tabelas do `data-model.md` (`pluggy_sync_config`, `pluggy_sync_item`, `pluggy_sync_account_link`, `pluggy_imported_transaction`, `pluggy_import_run`, `pluggy_import_run_item`, `pluggy_import_run_entry` — com `pluggy_transaction_id` nulo permitido e colunas de parcela) no schema `banking`, incluindo CHECKs, UNIQUEs parciais, FKs, índices `(enabled, next_run_at)` e `(user_id, started_at DESC)`, e `down()` completo
- [X] T010 [P] Criar entities TypeORM em `services/banking-ms/src/modules/pluggy-sync/entities/` (`pluggy-sync-config.entity.ts`, `pluggy-sync-item.entity.ts`, `pluggy-sync-account-link.entity.ts`, `pluggy-imported-transaction.entity.ts`, `pluggy-import-run.entity.ts`, `pluggy-import-run-item.entity.ts`, `pluggy-import-run-entry.entity.ts`) espelhando a migration T009 (colunas `numeric(18,2)` mapeadas como `string`, `bytea` como `Buffer`)

### Cifragem do Client Secret (test-first)

- [X] T011 [P] Escrever testes (devem falhar) em `services/banking-ms/src/modules/pluggy-sync/credentials-cipher.spec.ts`: roundtrip encrypt/decrypt; IV diferente a cada gravação; tag adulterada lança erro; chave ausente/tamanho ≠ 32 bytes lança erro na construção; `toString`/JSON do resultado não contém o texto puro
- [X] T012 Implementar `services/banking-ms/src/modules/pluggy-sync/credentials-cipher.ts` (AES-256-GCM, `node:crypto`, chave de `PLUGGY_CREDENTIALS_KEY` em base64, retorna `{ ciphertext, iv, tag, keyVersion }`) até T011 passar

### Cliente Pluggy por usuário (estende a 006)

- [X] T013 Estender `services/banking-ms/src/modules/bank-connections/pluggy-client.port.ts`: `authenticate(): Promise<void>` e `listTransactions(accountId, from: Date, to: Date): Promise<PluggyTransaction[]>` (mantendo compatibilidade com a chamada atual da 006: `to` opcional)
- [X] T014 Implementar em `services/banking-ms/src/modules/bank-connections/pluggy-client.adapter.ts`: `authenticate()` público (POST `/auth`; 401/403 → `PluggyInvalidCredentialsError` em `errors.ts`) e paginação por cursor de `GET /v2/transactions` (`dateFrom`/`dateTo` como `YYYY-MM-DD`, segue o `after` do `next`; o `/transactions` por página está descontinuado — 410); atualizar `pluggy-client.adapter.spec.ts` com casos de paginação e credencial inválida
- [X] T015 [P] Criar `services/banking-ms/src/modules/pluggy-sync/pluggy-client.factory.ts` (`create(configId, clientId, clientSecret)` → `PluggyClientAdapter`, reutiliza instância/`apiKey` em cache por `configId`+hash do secret; `invalidate(configId)`) com teste `pluggy-client.factory.spec.ts`

### Rota batch na API-MS (test-first — dinheiro/isolamento)

- [X] T016 Criar migration `services/api/src/database/migrations/9200000000000-add-user-edited-at-to-transactions.ts` (`ALTER TABLE transactions ADD COLUMN user_edited_at timestamptz NULL` + `down`) e mapear `userEditedAt` em `services/api/src/modules/transactions/entities/transaction.entity.ts`, `transaction.model.ts` e `converters/transaction.converter.ts` (não expor no DTO público)
- [X] T017 Escrever testes (devem falhar) em `services/api/src/modules/transactions/transactions.service.spec.ts` (bloco `describe('user_edited_at')`): update, efetivar, desefetivar e recategorizar pelo usuário preenchem `userEditedAt`; `importSyncedCreate/Patch/Delete` e o batch não preenchem
- [X] T018 Implementar o preenchimento de `userEditedAt` nos métodos de usuário de `services/api/src/modules/transactions/transactions.service.ts` / `transaction.model.ts` até T017 passar
- [X] T019 Adicionar schemas do batch em `services/api/src/modules/transactions/import-synced-transaction.schemas.ts` (`importSyncedBatchInput` com `userId`, `creates[]`, `updates[]`, `deletes[]`; `amount` via `moneyAmountSchema` positivo; `date` `YYYY-MM-DD`; exatamente um de `accountId`/`creditCardId` por create; `SyncedBatchResult` com `results[]` e `outcome` `created|claimed_installment|duplicate_external|duplicate_equivalent|updated|removed|not_found|skipped_user_edited`, `matchedTransactionId`, `projectedInstallments`, `removedInstallmentIds`) conforme `contracts/transactions-batch-import-api.md`
- [X] T020 Escrever testes (devem falhar) em `services/api/src/modules/transactions/transactions.service.spec.ts` (bloco `describe('importSyncedBatch')`, com fakes de `__testing__/in-memory-repositories.ts`): create de conta grava `paid` com `effectiveDate=effectiveAmount` da data/valor; create de cartão grava `pending` com `purchaseDate` e `dueDate = invoiceDueDateForPurchase`; `externalId` existente → `duplicate_external`; mesma conta+data+valor+descrição normalizada → `duplicate_equivalent` (e conta diferente NÃO é duplicada); categoria pelo histórico do mesmo tipo (mais recente); sem histórico → cria/reusa "A classificar" do tipo; update/delete com `userEditedAt` → `skipped_user_edited`; valores somados/comparados como string decimal exata (ex.: `"0.10"` + `"0.20"` sem erro de float); **ordem deletes → updates → creates**: batch com delete do id pendente antigo + create do id lançado novo (mesma data/valor/descrição) termina com a transação presente exatamente uma vez (D1); `duplicate_external` e `duplicate_equivalent` retornam `matchedTransactionId`; equivalência em cartão compara `purchase_date` e ignora linhas com `purchase_date` nulo, em conta compara a data da transação; **parcelas**: create 2/5 gera parcelas 3..5 no mesmo `group_id` com vencimentos mensais seguintes; batch seguinte com 3/5 reaproveita a parcela 3 existente (`claimed_installment`, grava `external_id`) sem criar nova; parcelas já criadas pela Importação de Fatura ou manualmente (mesma descrição normalizada + valor + total + número) são reaproveitadas, não duplicadas; delete da parcela reportada remove as futuras sem `external_id` e sem `user_edited_at`; **N1**: creates 2/5 e 3/5 do mesmo parcelamento com a **mesma data de compra**, valor e descrição resultam em cada parcela existindo uma vez (nenhuma vira `duplicate_equivalent`), e a 3/5 vincula o `external_id` à parcela futura gerada antes; parcelas futuras geradas têm `purchaseDate` igual ao da parcela N; update de valor na parcela reportada não altera as futuras; create com dados de parcela em **conta** é gravado como avulso
- [X] T021 Escrever teste de integração (deve falhar) em `services/api/src/modules/transactions/transactions.service.int.spec.ts`: batch com cartão de **outro usuário** → 404 e nada gravado; erro no meio do batch → rollback total (nenhuma linha nova, nenhuma categoria "A classificar" criada)
- [X] T022 Generalizar `suggestCategories(userId, descriptions)` para `suggestCategories(userId, type, descriptions)` em `services/api/src/modules/transactions/transactions.service.ts` e ajustar o chamador da Importação de Fatura para `type = 'expense'` (comportamento inalterado; testes existentes continuam verdes)
- [X] T023 Implementar `importSyncedBatch(input)` em `services/api/src/modules/transactions/transactions.service.ts` numa única transação de banco (`DataSource.transaction`), seguindo `contracts/transactions-batch-import-api.md`: valida posse de contas/cartões; processa **deletes → updates → creates**; dedup por `externalId`; creates parcelados em cartão vão direto ao reaproveitamento/geração de parcelas **sem** passar pela equivalência (N1); equivalência para os demais (`normalizeDescription`; cartão por `purchase_date`, conta pela data; inclui `installment_number/count`) devolvendo `matchedTransactionId`; parcelas: reaproveita/gera N..T no mesmo `group_id` sem duplicar (vencimentos com `addMonthClamped` de `recurrence.ts`, `purchaseDate` igual ao da N; dados de parcela em conta ignorados), delete em cascata das futuras não reportadas e não editadas; categoria via T022 + find-or-create "A classificar" por `(owner_id, type, name)` em `categories`; status/vencimento via `billing-cycle.ts`; updates/deletes respeitando `userEditedAt`; retorna snapshot por operação + `projectedInstallments`/`removedInstallmentIds` — até T020/T021 passarem
- [X] T024 Expor `POST /transactions/synced-import/batch` em `services/api/src/modules/transactions/transactions.controller.ts` com `@UseGuards(ServiceAccountGuard)`, `Idempotency-Key` obrigatório (400 se ausente; apenas registrado em log — sem tabela de idempotência nem 409, ver research R6) e `ZodValidationPipe(importSyncedBatchInput)`; teste de controller em `services/api/src/modules/transactions/synced-import.controller.spec.ts` (sem service account → 403; sem header → 400)

### Cliente service-to-service no banking-ms

- [X] T025 Estender `services/banking-ms/src/modules/bank-connections/transactions-importer.port.ts` com `importBatch(input, idempotencyKey)` e `assertOwnedAccount(userToken, accountId)` / `assertOwnedCard(userToken, cardId)` (GET `/accounts/:id`, `/cards/:id` com o token do usuário; 404 → `LinkTargetNotFoundError`) e implementar em `transactions-ms-importer.adapter.ts` + `transactions-ms-importer.adapter.spec.ts`

### Módulo pluggy-sync (esqueleto) e BFF

- [X] T026 Criar `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.module.ts` (TypeOrm `forFeature` das 7 entities; providers: `PluggySyncService`, `CredentialsCipher`, `PluggyClientFactory`, reaproveitando `TRANSACTIONS_IMPORTER` e `PLUGGY_CLIENT`: adicionar `exports: [TRANSACTIONS_IMPORTER]` em `services/banking-ms/src/modules/bank-connections/bank-connections.module.ts` e `imports: [BankConnectionsModule]` em `pluggy-sync.module.ts`; `PluggyClientAdapter` é instanciado pela `PluggyClientFactory`, não pelo provider da 006), `pluggy-sync.controller.ts` (`@Controller('pluggy-sync')`, vazio) e `pluggy-sync.service.ts` (vazio, com logger); registrar em `services/banking-ms/src/app.module.ts`
- [X] T027 [P] Criar converters em `services/banking-ms/src/modules/pluggy-sync/converters/` (`config.converter.ts` — nunca inclui secret, gera `clientIdHint` com 4 últimos caracteres; `item.converter.ts`; `run.converter.ts`; `entry.converter.ts`) e DTO types em `dto/` re-exportando tipos de `@finance/contracts`
- [X] T028 [P] Criar proxy BFF `services/bff/src/modules/pluggy-sync/{pluggy-sync.module.ts,pluggy-sync.controller.ts,pluggy-sync.service.ts}` seguindo `services/bff/src/modules/bank-connections/` (token da sessão, repassa `Idempotency-Key`, mesmo status/corpo de erro), registrar em `services/bff/src/app.module.ts`; rotas adicionadas por story
- [X] T029 [P] Criar `apps/web/features/pluggy-sync/pluggy-sync-api.ts` (funções via `apiFetch`, adicionadas por story) e `apps/web/features/pluggy-sync/use-pluggy-sync.ts` (query keys `['pluggy-sync', ...]`)

**Checkpoint**: contratos, schema, cifragem, cliente Pluggy e rota batch prontos.

---

## Phase 3: User Story 1 — Configurar credenciais e intervalo (Priority: P1) 🎯 MVP

**Goal**: usuário salva Client ID/Secret validados, intervalo, refresh agendado e ativo/inativo; secret nunca reexibido.

**Independent Test**: quickstart cenários 1–3 (credencial inválida recusada; válida salva com status ativa; secret ausente em resposta/log).

### Tests (primeiro — devem falhar)

- [X] T030 [P] [US1] Testes em `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.service.spec.ts` (`describe('config')`): criar sem secret → erro de validação; credencial recusada pelo fake Pluggy → `pluggy_invalid_credentials` e nada gravado; atualizar só intervalo sem secret mantém o cifrado anterior e não chama `/auth`; troca de secret revalida e volta `status` a `active`; DTO serializado não contém o secret nem o ciphertext; desativar preserva dados; isolamento: usuário B não lê/edita config de A (404)
- [X] T031 [P] [US1] Teste de controller `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.controller.spec.ts` para `GET/PUT /pluggy-sync/config` (404 quando não configurado; 422 credencial inválida; resposta conforme `pluggySyncConfigDtoSchema`)

### Implementation

- [X] T032 [US1] Implementar `getConfig(userId)` e `upsertConfig(userId, input)` em `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.service.ts` (valida via `PluggyClientFactory`+`authenticate()` apenas quando id/secret mudam; cifra com `CredentialsCipher`; `next_run_at` recalculado quando intervalo muda ou ao reativar; `factory.invalidate` ao trocar credencial)
- [X] T033 [US1] Implementar `getStatus(userId)` (config `needs_attention`, items `needs_attention`, última execução `failed`/`partial` → `reasons[]`) em `pluggy-sync.service.ts`; testes em `pluggy-sync.service.spec.ts`
- [X] T034 [US1] Rotas `GET /pluggy-sync/config`, `PUT /pluggy-sync/config`, `GET /pluggy-sync/status` em `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.controller.ts` e proxies equivalentes em `services/bff/src/modules/pluggy-sync/pluggy-sync.controller.ts`/`.service.ts`
- [X] T035 [US1] Funções `getPluggyConfig`, `savePluggyConfig`, `getPluggyStatus` em `apps/web/features/pluggy-sync/pluggy-sync-api.ts` e hooks `usePluggyConfig`, `useSavePluggyConfig`, `usePluggyStatus` (staleTime 60 s) em `use-pluggy-sync.ts`
- [X] T036 [US1] Criar `apps/web/features/pluggy-sync/pluggy-settings-section.tsx` (React Hook Form + `pluggySyncConfigInputSchema`; secret em campo password com placeholder "••••" quando `clientSecretSet`; select de intervalo 1/6/12/24h; toggle "Atualizar items nas execuções agendadas"; toggle ativo; mensagens de erro em pt-BR) e incluí-la em `apps/web/features/settings/settings-view.tsx`
- [X] T037 [P] [US1] Teste `apps/web/features/pluggy-sync/pluggy-settings-section.spec.tsx` (secret mascarado ao reabrir; erro de credencial exibido; submit sem secret na edição não envia o campo)

**Checkpoint**: US1 funcional e testável isoladamente.

---

## Phase 4: User Story 2 — Cadastrar items e vincular contas/cartões (Priority: P1)

**Goal**: usuário informa Item ID, vê contas/cartões do item e vincula a existente, cria novo ou ignora.

**Independent Test**: quickstart cenários 4–5.

### Tests (primeiro — devem falhar)

- [X] T038 [P] [US2] Testes em `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.service.spec.ts` (`describe('items')`): preview lista só `BANK`/`CREDIT`; item inexistente → `pluggy_item_not_found`; item já cadastrado (não removido) → `pluggy_item_already_registered`; BANK→card ou CREDIT→account → `pluggy_link_type_mismatch`; conta do app já vinculada (nesta feature ou em `linked_account.api_account_id`/`linked_credit_card.api_credit_card_id` da 006) → `pluggy_link_conflict`; conta do app de outro usuário (`assertOwnedAccount` 404) → 404; `new_card`/`new_account` chamam `createSyncedCard/createSyncedAccount` e gravam o vínculo; toda conta do item precisa estar em `links`; remover item marca `removed` e não apaga entradas/importadas; isolamento entre dois usuários (listar, editar vínculos, remover)

### Implementation

- [X] T039 [US2] Implementar `previewItem(userId, pluggyItemId)` em `pluggy-sync.service.ts` (exige config ativa → senão `pluggy_not_configured`; `getItem` + `listAccounts`; converte `creditData` para `closingDay`/`dueDay` a partir de `balanceCloseDate`/`balanceDueDate`; valores com `money.ts`)
- [X] T040 [US2] Implementar `createItem(userId, userToken, input, idempotencyKey)` e `replaceLinks(userId, userToken, itemId, links)` em `pluggy-sync.service.ts` (validações do T038; cria contas/cartões novos antes de gravar vínculos; grava item + vínculos numa transação TypeORM; idempotência pela chave: mesma chave → mesmo resultado)
- [X] T041 [US2] Implementar `listItems(userId)` (exclui `removed`) e `removeItem(userId, itemId)` em `pluggy-sync.service.ts`
- [X] T042 [US2] Rotas `POST /pluggy-sync/items/preview`, `POST /pluggy-sync/items`, `GET /pluggy-sync/items`, `PUT /pluggy-sync/items/:id/links`, `DELETE /pluggy-sync/items/:id` em `pluggy-sync.controller.ts` (repassa o bearer do usuário ao service para `assertOwned*`) e proxies no BFF `services/bff/src/modules/pluggy-sync/`; testes de controller em `pluggy-sync.controller.spec.ts`
- [X] T043 [US2] Funções/hooks web `previewPluggyItem`, `createPluggyItem` (gera `Idempotency-Key`), `listPluggyItems`, `updatePluggyItemLinks`, `removePluggyItem` em `apps/web/features/pluggy-sync/pluggy-sync-api.ts` e `use-pluggy-sync.ts` (invalidar `['accounts']`/`['cards']` ao criar novos)
- [X] T044 [US2] Criar `apps/web/features/pluggy-sync/pluggy-item-link-dialog.tsx` (passo 1: Item ID → preview; passo 2: por conta Pluggy, select "Vincular a existente" (filtrado por tipo, usando hooks existentes de `features/accounts` e `features/cards`) / "Criar nova" (form pré-preenchido, editável) / "Ignorar")
- [X] T045 [US2] Criar `apps/web/features/pluggy-sync/pluggy-items-section.tsx` (lista de items com instituição, status, última importação, vínculos; ações editar vínculos e remover com confirmação) e incluí-la em `apps/web/features/settings/settings-view.tsx` abaixo da seção de credenciais
- [X] T046 [P] [US2] Teste `apps/web/features/pluggy-sync/pluggy-item-link-dialog.spec.tsx` (só oferece contas/cartões compatíveis; exige decisão para todas as contas; conflito 409 mostra mensagem)

**Checkpoint**: US1 + US2 funcionais.

---

## Phase 5: User Story 3 — Importação automática agendada (Priority: P1)

**Goal**: job e "Importar agora" importam transações de contas/cartões vinculados, sem duplicar, com categoria e log.

**Independent Test**: quickstart cenários 6, 8–12, 14.

### Tests (primeiro — devem falhar)

- [X] T047 [P] [US3] Testes em `services/banking-ms/src/modules/pluggy-sync/pluggy-import-runner.spec.ts` com fakes de `PluggyClient` e `TransactionsImporter`:
  janela = `last_success_at - 3d` ou `now - 93d` (90 + 3) na primeira execução; vínculo `ignored` não é buscado; moeda ≠ BRL → entrada `error` (`unsupported_currency`); id novo → create; fingerprint diferente → update; registro na janela ausente da resposta → delete, mas **não** quando a paginação falhou; sentido: BANK `DEBIT`→expense/`CREDIT`→income, CREDIT positivo→expense e negativo→income com valor absoluto, valores como string decimal exata; parcelas repassadas; resultado `skipped_user_edited` marca `pluggy_imported_transaction.state = diverged`; **reconciliação (D2)**: `duplicate_external`/`claimed_installment` com `matchedTransactionId` sem rastreio local cria o `pluggy_imported_transaction` e grava entrada `duplicate` com `reason = reconciled` (não conta como importada); `projectedInstallments` viram entradas `created` com `reason = projected_installment` e `pluggy_transaction_id` nulo; **item `needs_attention` continua sendo processado** (lê dados disponíveis — FR-015); batch com 404 de referência → vínculo vira `ignored` e item falha; erro de um item não impede o próximo (run `partial`); credencial recusada → config `needs_attention` + `invalid_credentials`, run `failed`; execução seguinte com credencial aceita volta a config para `active`; contagens do run = contagem das entradas (SC-005); `last_success_at` só avança em item com sucesso
- [X] T048 [P] [US3] Testes de refresh em `pluggy-import-runner.spec.ts`: manual sempre chama `forceRefreshItem`; agendada só se `refresh_on_schedule`; `LOGIN_ERROR`/`WAITING_USER_INPUT` → item `needs_attention` e segue lendo dados disponíveis; timeout de 5 min (relógio fake) registra `refresh_outcome = timeout`; `ItemAlreadyUpdatingError` apenas aguarda
- [X] T049 [P] [US3] Testes do claim em `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.service.spec.ts` (`describe('runs')`): segundo `startManualRun` com execução em andamento → `pluggy_run_in_progress`; claim vencido (> 30 min) pode ser retomado e o run anterior `running` é fechado como `failed` com `error_code = interrupted` (N2); no boot, runs `running` com claim vencido são fechados como `interrupted`; integração desativada/não configurada → `pluggy_not_configured`; usuário B não dispara run de A
- [X] T050 [P] [US3] Teste `services/banking-ms/src/modules/pluggy-sync/scheduling/pluggy-scheduled-import.job.spec.ts`: seleciona configs `enabled`, `next_run_at <= now` e sem claim ativo — **inclusive** as com `status_reason = invalid_credentials` (cada execução gera log `failed` — FR-025); dispara as execuções de usuários diferentes **em paralelo** sem aguardar (uma execução lenta de A não atrasa B — teste com relógio/promises controladas); exceção de um usuário não afeta os demais; `next_run_at = started_at + interval_hours` ao final

### Implementation

- [X] T051 [US3] Implementar `claimConfig(configId, runId)` / `releaseConfig(...)` em `pluggy-sync.service.ts` com `UPDATE ... WHERE id = :id AND (running_run_id IS NULL OR running_since < now() - interval '30 minutes')` (verifica `affected === 1`) e criação do `pluggy_import_run` `running`; ao retomar claim vencido, fechar o run anterior como `failed`/`interrupted`; criar `onApplicationBootstrap` em `pluggy-sync.service.ts` que fecha runs `running` com claim vencido (N2)
- [X] T052 [US3] Implementar `services/banking-ms/src/modules/pluggy-sync/pluggy-import-runner.ts` (`run(runId, configId, trigger)`): decifra secret, autentica (sucesso devolve config `needs_attention` para `active`), percorre items não removidos (inclusive `needs_attention`) e seus vínculos, refresh com polling 10 s/5 min, janela, listagem paginada, diff contra `pluggy_imported_transaction` (fingerprint sha256 via `node:crypto`), conversão via `services/banking-ms/src/modules/bank-connections/money.ts`, chamada `importBatch` com `Idempotency-Key: pluggy-sync:<runId>:<itemId>`, gravação/reconciliação de `pluggy_imported_transaction` (inclusive para `duplicate_external`/`claimed_installment` com `matchedTransactionId`), `run_item`, `run_entry` (snapshot do resultado), status de item, fechamento do run (contagens derivadas, status `success|partial|failed`, `error_message` sem segredos), libera claim e calcula `next_run_at` — até T047/T048 passarem
- [X] T053 [US3] Implementar `startManualRun(userId)` em `pluggy-sync.service.ts` (claim → cria run → dispara `runner.run(...)` sem aguardar, dentro de `runWithRequestContext` de `@finance/observability`, capturando erros no log do run) e rota `POST /pluggy-sync/runs` → 202 `{ runId }` em `pluggy-sync.controller.ts` + proxy BFF
- [X] T054 [US3] Criar `services/banking-ms/src/modules/pluggy-sync/scheduling/pluggy-scheduled-import.job.ts` (`@Cron('*/5 * * * *')`, seleciona configs vencidas, claim e dispara `runner.run(..., 'scheduled')` de cada usuário em paralelo — sem `await`, cada um em seu `runWithRequestContext` com erros capturados no log do run) e registrar no `pluggy-sync.module.ts` — até T050 passar
- [X] T055 [US3] Botão "Importar agora" em `apps/web/features/pluggy-sync/pluggy-settings-section.tsx` usando `startPluggyRun` (novo em `pluggy-sync-api.ts`/`use-pluggy-sync.ts`); desabilitado com `running = true`; 409 exibe "Já existe uma importação em andamento"; ao concluir invalida `['transactions']`, `['pluggy-sync','runs']` e `['pluggy-sync','status']`
- [X] T056 [US3] Criar `apps/web/features/pluggy-sync/pluggy-attention-banner.tsx` (usa `usePluggyStatus`; lista motivos com link para o item ou o log) exibido no topo de `settings-view.tsx`, selo de alerta no avatar de `apps/web/components/header.tsx` que leva a `/configuracoes`, e **badge no menu lateral**: adicionar campo opcional `badge?: 'attention'` em `NavItem` (`apps/web/features/navigation/nav-items.ts`), incluir o item `{ label: 'Configurações', href: '/configuracoes', icon: Settings }` (hoje comentado) e renderizar o badge em `apps/web/components/sidebar.tsx` quando `usePluggyStatus().needsAttention` (FR-029a); teste do badge em `apps/web/components/sidebar.spec.tsx`

**Checkpoint**: US1–US3 entregam o fluxo completo automatizado.

---

## Phase 6: User Story 4 — Consultar o histórico de importações (Priority: P2)

**Goal**: lista paginada de execuções e detalhe com contagens e transações.

**Independent Test**: quickstart cenários 7 e 13.

### Tests (primeiro — devem falhar)

- [X] T057 [P] [US4] Testes em `services/banking-ms/src/modules/pluggy-sync/pluggy-sync.service.spec.ts` (`describe('run history')`): lista ordenada por `started_at DESC` e paginada; detalhe com items e contagens; entries filtradas por `action`; execução com zero importadas aparece; usuário B recebe 404 para run/entries de A

### Implementation

- [X] T058 [US4] Implementar `listRuns(userId, query)`, `getRun(userId, runId)` e `listRunEntries(userId, runId, query)` em `pluggy-sync.service.ts` e rotas `GET /pluggy-sync/runs`, `GET /pluggy-sync/runs/:id`, `GET /pluggy-sync/runs/:id/entries` em `pluggy-sync.controller.ts` + proxies BFF
- [X] T059 [US4] Funções/hooks web `listPluggyRuns`, `getPluggyRun` (com `refetchInterval` de 3 s enquanto `status = running`), `listPluggyRunEntries` em `apps/web/features/pluggy-sync/pluggy-sync-api.ts` e `use-pluggy-sync.ts`
- [X] T060 [US4] Criar `apps/web/features/pluggy-sync/import-runs-view.tsx` (tabela: data, hora, origem, status, importadas/atualizadas/removidas/duplicadas/erros; paginação; linha clicável) e rota `apps/web/app/(app)/configuracoes/importacoes-pluggy/page.tsx`; link "Ver execuções" em `pluggy-settings-section.tsx`
- [X] T061 [US4] Criar `apps/web/features/pluggy-sync/import-run-detail-view.tsx` (cabeçalho com data, hora, contagens e status; resultado por item com mensagens; abas por ação; lista de transações com data, descrição, valor formatado BRL, conta/cartão e categoria resolvidos pelos hooks existentes) e rota `apps/web/app/(app)/configuracoes/importacoes-pluggy/[runId]/page.tsx`
- [X] T062 [P] [US4] Testes `apps/web/features/pluggy-sync/import-runs-view.spec.tsx` e `import-run-detail-view.spec.tsx` (navegação para o detalhe; contagem exibida = linhas da aba "Importadas"; estado vazio)

**Checkpoint**: todas as user stories funcionais.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T063 [P] Documentar a feature em `docs/domains/` (doc do domínio bancário/Pluggy existente; se não houver, criar `docs/domains/banking.md`): modos 006 vs 011, regras de categoria/dedup/status, `user_edited_at`, log
- [X] T064 [P] Verificar que nenhum log do `banking-ms` inclui `clientSecret`, `apiKey` ou descrição/valor de transação (revisão de `pluggy-sync.service.ts`, `pluggy-import-runner.ts`, `pluggy-client.adapter.ts`) e cobrir com teste que captura o logger durante `upsertConfig` + `run` em `pluggy-import-runner.spec.ts`
- [ ] T065 Rodar `pnpm lint && pnpm typecheck && pnpm test && pnpm build && scripts/check-architecture.sh` e corrigir violações
- [ ] T066 Executar `specs/011-pluggy-scheduled-import/quickstart.md` (cenários 1–16) contra o sandbox Pluggy e registrar resultado no PR

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)** → user stories.
- **US1 (Phase 3)**: depende só da Foundational.
- **US2 (Phase 4)**: precisa de uma configuração salva (US1) para o preview funcionar de ponta a ponta; o service pode ser desenvolvido em paralelo com fakes.
- **US3 (Phase 5)**: depende de US1 (credenciais) e US2 (vínculos) para valor real; o runner é testável com fakes após a Foundational.
- **US4 (Phase 6)**: lê logs criados por US3; testável com dados semeados após a Foundational.
- **Polish (Phase 7)**: após as stories desejadas.

### Dependências críticas entre tarefas

- T005–T008 antes de T027–T029 e de qualquer controller.
- T009 → T010 → T026.
- T011 → T012; T013 → T014 → T015.
- T016 → T017 → T018; T019 → T020/T021 → T022 → T023 → T024 → T025.
- T051 → T052 → T053/T054.

### Parallel Opportunities

- Setup: T002, T003, T004.
- Foundational: T005/T006/T007 juntos; T010, T011, T015 em paralelo após suas dependências; trilha API-MS (T016–T024) em paralelo com a trilha banking-ms (T009–T015); T027/T028/T029 juntos.
- Dentro de cada story, todas as tarefas de teste [P] juntas antes da implementação.
- Após a Foundational, desenvolvedores podem pegar US1, US2 (com fakes) e US4 (com dados semeados) em paralelo; US3 por último.

## Parallel Example: Foundational

```text
Trilha A (API-MS):     T016 → T017 → T018 → T019 → T020+T021 → T022 → T023 → T024
Trilha B (banking-ms): T009 → T010 ; T011 → T012 ; T013 → T014 → T015
Trilha C (contratos):  T005 + T006 + T007 → T008 → T027 + T028 + T029
```

## Parallel Example: User Story 3

```text
Testes juntos: T047, T048, T049, T050
Depois:        T051 → T052 → (T053 ‖ T054) → T055 → T056
```

## Implementation Strategy

### MVP

1. Phases 1 e 2.
2. US1 (credenciais) + US2 (vínculos) + US3 (importação) — as três são P1 e só juntas
   entregam o valor pedido ("os dados entram sozinhos"). **Parar e validar** com o quickstart
   cenários 1–12 e 14.
3. US4 (tela de histórico) como incremento seguinte; até lá, o log já é gravado e auditável via
   API.

### Incremental Delivery

- Incremento 1: Foundational + US1 → credenciais validadas e salvas com segurança.
- Incremento 2: + US2 → items vinculados.
- Incremento 3: + US3 → importação automática e "Importar agora" (MVP completo).
- Incremento 4: + US4 → histórico navegável.
