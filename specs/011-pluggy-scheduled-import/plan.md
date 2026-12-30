# Implementation Plan: Importação Agendada via Pluggy (credenciais do usuário)

**Branch**: `011-pluggy-scheduled-import` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/011-pluggy-scheduled-import/spec.md`

## Summary

O usuário cadastra as próprias credenciais Pluggy, o intervalo e os items. Cada conta/cartão
de um item é vinculado a uma conta/cartão do app (existente ou criado na hora). Um job no
`banking-ms` roda a cada 5 minutos, pega as configurações vencidas e importa as transações
de conta e cartão. A gravação acontece na API-MS, numa rota batch atômica por item, que
deduplica, categoriza por histórico (fallback "A classificar") e calcula status/vencimento.
Toda execução gera um log com as transações vinculadas. A abordagem reutiliza o
`PluggyClientAdapter` e o cliente service-to-service da feature 006 (ADR-013).

## Technical Context

**Language/Version**: TypeScript 5 / Node 22

**Primary Dependencies**: NestJS (`@nestjs/schedule`, `@nestjs/typeorm`), Zod, `node:crypto` (AES-256-GCM), Next.js App Router + TanStack Query (web)

**Storage**: PostgreSQL — schema `banking` (7 tabelas novas) e schema da API-MS (1 coluna nova em `transactions`)

**Testing**: Jest (unit + integração com Postgres onde já existe `*.int.spec.ts`), Testing Library (web)

**Target Platform**: Serviços Linux em Docker (`banking-ms`, `api`, `bff`) + web Next.js

**Project Type**: monorepo web-service (microserviço `banking-ms` + modular monolith `api` + BFF + web)

**Performance Goals**: execução agendada iniciada em ≤ 15 min do horário previsto (SC-004); item com até ~2.000 transações na janela processado em < 60 s, excluindo espera de refresh

**Constraints**: espera de refresh do item ≤ 5 min; gravação atômica por item; Client Secret nunca em log/resposta; uma execução por usuário por vez; dinheiro como string decimal

**Scale/Scope**: dezenas a poucas centenas de usuários; ≤ 10 items por usuário; ~12 endpoints novos; 3 telas/seções web (config + items, lista de execuções, detalhe)

Nenhum `NEEDS CLARIFICATION` em aberto (ver `research.md`).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- [x] **I. Dinheiro**: `numeric(18,2)` nas entradas do log; string decimal em contratos e batch; conversão do valor Pluggy reutiliza `money.ts` (R11). Sem `parseFloat` em cálculo.
- [x] **II. Identidade/isolamento**: rotas de usuário usam `@CurrentUser()`; todas as tabelas novas têm `user_id` e toda query filtra por ele; recurso alheio → 404. Batch é service-to-service (`ServiceAccountGuard`) com `userId` no corpo, como na 006. Testes com dois usuários planejados em banking-ms (config, items, runs) e API-MS (batch).
- [x] **III. Fronteiras**: categoria, dedup por equivalência, status e vencimento ficam na API-MS (rota batch). O `banking-ms` só orquestra o Pluggy e o log. O BFF só faz proxy. Contratos de front em `@finance/contracts/pluggy-sync`; o batch fica fora dos contratos públicos.
- [x] **IV. IA**: não se aplica (sem IA nesta feature).
- [x] **V. Persistência**: migrations em `services/banking-ms/src/database/migrations` e `services/api/src/database/migrations`. `Idempotency-Key` em `POST /pluggy-sync/items` e no batch. Batch roda numa transação de banco por item.
- [x] **VI. Web**: chamadas só em `features/pluggy-sync/pluggy-sync-api.ts` via `apiFetch`; estado de servidor em TanStack Query (polling do log `running`); Redux não é usado.
- [x] **VII. Simplicidade**: sem broker nem serviço novo; um cron com claim por `UPDATE` condicional; reuso do adapter Pluggy via factory simples. ADR-016 registra credenciais por usuário + cifragem + rota batch.
- [x] **VIII. Test-first**: testes antes da implementação para batch (dedup, status/vencimento, `user_edited_at`, atomicidade/rollback), isolamento (dois usuários) e cifragem (secret nunca no DTO/log). Gate completo antes de concluir.

**Resultado**: PASS (pré e pós-design). Nenhuma violação a justificar.

## Project Structure

### Documentation (this feature)

```text
specs/011-pluggy-scheduled-import/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── pluggy-sync-api.md               # web → BFF → banking-ms
│   ├── transactions-batch-import-api.md  # banking-ms → API-MS (service-to-service)
│   └── contracts-zod.md                  # @finance/contracts/pluggy-sync
├── checklists/requirements.md
└── tasks.md                              # /speckit-tasks
```

### Source Code (repository root)

```text
services/banking-ms/src/
├── modules/pluggy-sync/                      # NOVO módulo
│   ├── dto/                                  # inputs/respostas (tipos de @finance/contracts)
│   ├── converters/                           # entity → DTO (config, item, link, run, entry)
│   ├── entities/                             # 7 entidades (data-model.md)
│   ├── scheduling/pluggy-scheduled-import.job.ts   # @Cron('*/5 * * * *')
│   ├── credentials-cipher.ts                 # AES-256-GCM (R2)
│   ├── pluggy-client.factory.ts              # cria PluggyClientAdapter por config (R3)
│   ├── pluggy-import-runner.ts               # execução: claim, refresh, janela, diff, batch, log
│   ├── pluggy-sync.controller.ts
│   ├── pluggy-sync.service.ts                # config, items, links, runs, status
│   ├── pluggy-sync.module.ts
│   └── *.spec.ts
├── modules/bank-connections/
│   ├── pluggy-client.adapter.ts              # + authenticate(), listTransactions(from,to) paginado
│   ├── pluggy-client.port.ts                 # idem
│   ├── transactions-importer.port.ts         # + importBatch()
│   └── transactions-ms-importer.adapter.ts   # + importBatch(), get account/card com token do usuário
└── database/migrations/<ts>-create-pluggy-sync-schema.ts

services/api/src/
├── modules/transactions/
│   ├── import-synced-transaction.schemas.ts  # + batch schemas
│   ├── transactions.controller.ts            # + POST synced-import/batch (ServiceAccountGuard)
│   ├── transactions.service.ts               # + importSyncedBatch; suggestCategories(type); user_edited_at
│   ├── transaction.model.ts / entities/transaction.entity.ts  # + userEditedAt
│   └── *.spec.ts / *.int.spec.ts
└── database/migrations/<ts>-add-user-edited-at-to-transactions.ts

services/bff/src/modules/pluggy-sync/         # proxy (R4 de backend-architecture: sem dto/converters)
├── pluggy-sync.controller.ts
├── pluggy-sync.service.ts
└── pluggy-sync.module.ts

packages/contracts/src/pluggy-sync/{config,item,run,index}.ts

libs/config/src/env.ts                        # + PLUGGY_CREDENTIALS_KEY
libs/logger/src/logger.ts                     # + clientSecret / *.clientSecret na redaction

apps/web/
├── features/pluggy-sync/
│   ├── pluggy-sync-api.ts
│   ├── use-pluggy-sync.ts
│   ├── pluggy-settings-section.tsx           # credenciais, intervalo, refresh, ativar, "Importar agora"
│   ├── pluggy-items-section.tsx              # lista de items + status
│   ├── pluggy-item-link-dialog.tsx           # preview + mapeamento (existente/novo/ignorar)
│   ├── pluggy-attention-banner.tsx           # FR-029a
│   ├── import-runs-view.tsx                  # lista paginada
│   ├── import-run-detail-view.tsx            # detalhe + transações
│   └── *.spec.tsx
├── features/settings/settings-view.tsx       # inclui as seções Pluggy
├── features/navigation/nav-items.ts          # selo "requer atenção"
├── components/sidebar.tsx                 # badge "requer atenção" no item Configurações (FR-029a)
├── components/header.tsx                  # selo no avatar
└── app/(app)/configuracoes/importacoes-pluggy/{page.tsx,[runId]/page.tsx}

docs/decisions/ADR-016-pluggy-user-credentials-scheduled-import.md
docs/domains/<banking>.md                     # seção da importação agendada
```

**Structure Decision**: módulo novo e plano no `banking-ms` (convenção de
`docs/backend-architecture.md`), com `scheduling/` igual ao `bank-connections` (R5 da
convenção). As portas/adapters Pluggy e API-MS da 006 são estendidas, não duplicadas, e
importadas pelo novo módulo. A regra financeira entra como uma rota nova no módulo
`transactions` da API-MS. BFF e web seguem o padrão de proxy e de feature folder.

## Fluxo de uma execução (resumo)

1. **Claim** da configuração (agendada: `next_run_at <= now`, inclusive configs com
   credencial recusada; manual: imediato); cria o `pluggy_import_run` (`running`). O job
   dispara a execução de cada usuário em paralelo, sem aguardar (research R4).
2. Decifra o secret e autentica no Pluggy. Se for recusado, marca a config `needs_attention`
   (`invalid_credentials`) e encerra o run como `failed`; a próxima execução agendada tenta de
   novo. Se autenticar e a config estava `needs_attention`, volta a `active`.
3. Para cada item `active|needs_attention`:
   - refresh opcional (R5);
   - janela (R10);
   - para cada vínculo não `ignored`: lista as transações (paginado) e descarta as que não
     são BRL (entrada `error`);
   - diff contra `pluggy_imported_transaction` → creates, updates e deletes (R9);
   - `importBatch` (R6) — a API-MS aplica deletes → updates → creates, reaproveita/gera
     parcelas futuras sem duplicar e devolve `matchedTransactionId` para reconciliação;
   - grava/reconcilia `pluggy_imported_transaction`, `run_item`, `run_entries` e
     `last_success_at`;
   - em caso de falha, registra o erro do item e segue para o próximo.
4. Fecha o run: deriva as contagens e o status; solta o claim; calcula `next_run_at`.

## Complexity Tracking

Sem violações à constituição. A única adição não trivial é o job com claim por `UPDATE`
condicional, que é a alternativa mais simples que atende FR-014 e SC-004 sem broker nem
cron dinâmico (ver research R4).
