# Data Model: Importação Agendada via Pluggy

Dinheiro sempre `numeric(18,2)` no banco e string decimal no contrato. Todas as tabelas novas
do `banking-ms` ficam no schema `banking` e carregam `user_id` (filtro obrigatório em toda
query — Constituição II).

## banking-ms (schema `banking`)

### `pluggy_sync_config` — Configuração Pluggy do Usuário (1 por usuário)

| Coluna | Tipo | Regras |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | UNIQUE |
| client_id | varchar(128) | obrigatório |
| client_secret_ciphertext | bytea | AES-256-GCM (R2) |
| client_secret_iv | bytea | 12 bytes, novo a cada gravação |
| client_secret_tag | bytea | 16 bytes |
| key_version | smallint | default 1 |
| interval_hours | smallint | CHECK IN (1, 6, 12, 24); default 24 |
| refresh_on_schedule | boolean | default false (FR-004a) |
| enabled | boolean | default true |
| status | varchar(24) | `active` \| `needs_attention` |
| status_reason | varchar(64) null | ex.: `invalid_credentials` (único modelo de "credencial recusada") |
| next_run_at | timestamptz | default now() |
| running_run_id | uuid null | claim (R4) |
| running_since | timestamptz null | |
| last_run_at | timestamptz null | |
| created_at / updated_at | timestamptz | |

Índice: `(enabled, next_run_at)`.

**Transições de `status`**: `active` → `needs_attention` + `invalid_credentials` (Pluggy
recusou as credenciais numa execução; as execuções agendadas continuam e geram log `failed`)
→ `active` (uma execução autentica com sucesso ou o usuário salva credenciais válidas).

### `pluggy_sync_item` — Item Pluggy

| Coluna | Tipo | Regras |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | |
| config_id | uuid FK → pluggy_sync_config | |
| pluggy_item_id | uuid | |
| institution_name | varchar(120) | |
| status | varchar(24) | `active` \| `needs_attention` \| `removed` |
| status_reason | varchar(64) null | `login_error`, `waiting_user_input`, … |
| last_success_at | timestamptz null | base da janela (R10) |
| created_at / updated_at / removed_at | timestamptz | |

UNIQUE parcial `(user_id, pluggy_item_id) WHERE status <> 'removed'`.

**Transições**: `active` ⇄ `needs_attention` (erro de autenticação do item / item volta a
`UPDATED`); `active|needs_attention` → `removed` (terminal; remoção pelo usuário).

### `pluggy_sync_account_link` — Vínculo de Conta Pluggy

| Coluna | Tipo | Regras |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | |
| item_id | uuid FK → pluggy_sync_item | |
| pluggy_account_id | uuid | |
| pluggy_account_type | varchar(8) | `BANK` \| `CREDIT` |
| name | varchar(120) | |
| masked_number | varchar(32) null | só últimos dígitos |
| currency_code | char(3) | |
| target_kind | varchar(16) | `account` \| `credit_card` \| `ignored` |
| api_account_id | uuid null | obrigatório se `target_kind = account`; CHECK BANK |
| api_credit_card_id | uuid null | obrigatório se `target_kind = credit_card`; CHECK CREDIT |
| created_at / updated_at | timestamptz | |

UNIQUE `(user_id, pluggy_account_id)`; UNIQUE parciais `(user_id, api_account_id) WHERE
api_account_id IS NOT NULL` e `(user_id, api_credit_card_id) WHERE api_credit_card_id IS NOT
NULL` (FR-009). Conta/cartão do app excluído → vínculo vira `ignored` (detectado quando a
API-MS responde 404 na importação).

### `pluggy_imported_transaction` — Rastreio de transações importadas (R9)

| Coluna | Tipo | Regras |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | |
| link_id | uuid FK → pluggy_sync_account_link | |
| pluggy_transaction_id | uuid | UNIQUE `(user_id, pluggy_transaction_id)` |
| transactions_ms_id | uuid | id na API-MS |
| transaction_date | date | |
| fingerprint | char(64) | sha256(description\|amount\|date\|installment) |
| state | varchar(16) | `active` \| `removed` \| `diverged` |
| created_at / updated_at | timestamptz | |

`diverged`: a origem mudou/sumiu mas o usuário já editou a transação (não alterada — FR-022a).
Criado/atualizado também na reconciliação (`duplicate_external`/`claimed_installment` com
`matchedTransactionId`) quando o rastreio local não existe (research R9/D2).

### `pluggy_import_run` — Log de Importação (execução)

| Coluna | Tipo | Regras |
|---|---|---|
| id | uuid PK | |
| user_id | uuid | |
| trigger | varchar(16) | `scheduled` \| `manual` |
| status | varchar(16) | `running` \| `success` \| `partial` \| `failed` |
| started_at / finished_at | timestamptz | finished null enquanto `running` |
| imported_count / updated_count / removed_count / duplicate_count / error_count | int | derivados das entradas ao fechar |
| error_code | varchar(64) null | ex.: `invalid_credentials`, `pluggy_unavailable`, `interrupted` |
| error_message | varchar(500) null | texto para o usuário, sem segredos (FR-030) |

Índice `(user_id, started_at DESC)`. Status final: todos os items ok → `success`; algum ok e
algum com erro → `partial`; nenhum ok (ou credenciais recusadas) → `failed`.

### `pluggy_import_run_item` — Resultado por item

| Coluna | Tipo |
|---|---|
| id uuid PK, run_id FK, item_id FK, user_id | |
| status | `success` \| `failed` \| `skipped` |
| refresh_requested boolean, refresh_outcome varchar(24) null | `updated` \| `login_error` \| `timeout` \| … |
| window_from date, window_to date | |
| counts (imported/updated/removed/duplicate/error) int | |
| error_code varchar(64) null, error_message varchar(500) null | |

### `pluggy_import_run_entry` — Transação no log (FR-028)

| Coluna | Tipo | Regras |
|---|---|---|
| id | uuid PK | |
| run_id / run_item_id | uuid FK | |
| user_id | uuid | |
| action | varchar(24) | `created` \| `updated` \| `removed` \| `duplicate` \| `skipped_user_edited` \| `error` |
| pluggy_transaction_id | uuid null | nulo em parcelas futuras geradas (`reason = projected_installment`) |
| transactions_ms_id | uuid null | null em `duplicate`/`error` quando não houver |
| description | varchar(120) | snapshot |
| amount | numeric(18,2) | snapshot, positivo |
| transaction_date | date | |
| type | varchar(8) | `expense` \| `income` |
| category_id | uuid null | |
| account_id / credit_card_id | uuid null | |
| reason | varchar(64) null | `duplicate_external`, `duplicate_equivalent`, `reconciled`, `claimed_installment`, `projected_installment`, `unsupported_currency`, … |
| installment_number / installment_count | int null | snapshot quando parcela |

Invariante SC-005: `run.imported_count = count(entries WHERE action = 'created')`.

## services/api (schema existente)

### `transactions` (alteração)

| Coluna | Tipo | Regra |
|---|---|---|
| user_edited_at | timestamptz null | preenchida só por ações do usuário (R8) |

Reutiliza: `source = 'synced'`, `external_id` (= id Pluggy; nulo em parcelas futuras ainda
não reportadas), `purchase_date`, `status`, `effective_date/amount`,
`installment_number/count`, `group_id` (agrupa as parcelas — FR-018), `recurrence`
(`installment` para parceladas), `original_description`.

### `categories` (sem migration)

Categoria do usuário "A classificar" criada sob demanda por tipo (R7).
