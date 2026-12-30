# ADR-016: Pluggy com credenciais do usuário e importação agendada

## Context

A feature 006 (ADR-013) integra o Pluggy com as credenciais da plataforma e o widget de
consentimento. Usuários que já têm conta Pluggy própria (Client ID/Secret e items criados) querem
trazer essas credenciais, vincular as contas/cartões do item às contas/cartões do app e deixar uma
rotina importar as transações periodicamente, com log auditável (spec 011).

## Problem

Como guardar credenciais de terceiro por usuário, agendar execuções por usuário sem broker e
gravar transações importadas com regras financeiras corretas (dedup, categoria, vencimento,
parcelas), de forma atômica por item, sem quebrar as fronteiras entre `banking-ms` e `api`?

## Decision

- **Onde**: novo módulo `pluggy-sync` em `services/banking-ms`, reutilizando `PluggyClientAdapter`
  (via `PluggyClientFactory`) e `TransactionsImporter` da 006.
- **Segredo**: Client Secret cifrado com AES-256-GCM (`node:crypto`), chave 32 bytes em
  `PLUGGY_CREDENTIALS_KEY` (base64), IV aleatório por gravação, `key_version` para rotação.
  Nunca em DTO nem em log (redaction em `libs/logger`).
- **Agendamento**: um `@Cron('*/5 * * * *')` seleciona configurações vencidas; claim atômico por
  `UPDATE ... WHERE running_run_id IS NULL OR running_since < now() - 30 min`; execuções de
  usuários diferentes em paralelo sem aguardar; claim vencido fecha o run antigo como `interrupted`.
- **Gravação**: nova rota service-to-service `POST /transactions/synced-import/batch` na `api`,
  uma transação de banco por item, ordem deletes → updates → creates; a `api` deduplica
  (`externalId` e equivalência), categoriza (histórico → "A classificar"), calcula status/vencimento
  e reaproveita/gera parcelas sem duplicar.
- **Edição do usuário**: coluna `transactions.user_edited_at`, preenchida só por ações do usuário;
  atualização/remoção vindas da origem só valem para linhas sem ela.
- **Log**: `pluggy_import_run`, `pluggy_import_run_item` e `pluggy_import_run_entry` (snapshot).

## Alternatives

- Módulo no monólito `api`: rejeitado (contraria ADR-013, mistura credenciais e jobs).
- Cron dinâmico por usuário / broker: rejeitado (não sobrevive a restart, Constituição VII).
- `pgcrypto` ou cofre externo para o secret: rejeitado por ora (chave em SQL; infraestrutura nova).
- Gravar 1 a 1 via `synced-import`: rejeitado (sem atomicidade por item).

## Consequences

- Uma nova variável de ambiente obrigatória no `banking-ms` (`PLUGGY_CREDENTIALS_KEY`).
- A `api` ganha uma rota e uma coluna; o contrato HTTP público de transações não muda.
- Gravação no `banking-ms` e na `api` não é atômica entre si; reconciliação por
  `matchedTransactionId` cobre a falha entre os dois commits.
- Rotação de chave exige re-cifrar os segredos (`key_version`).
