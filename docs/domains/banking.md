# Domain: Banking (Pluggy)

Integração com o Pluggy em `services/banking-ms` (ADR-013). Existem **dois modos que coexistem**:

| Modo | Feature | Credenciais | Como entra o dado |
|---|---|---|---|
| Conexão bancária | 006 | da plataforma (`PLUGGY_CLIENT_ID/SECRET`) | widget de consentimento + webhook |
| Importação agendada | 011 | **do usuário** (Client ID/Secret) | cron por usuário + "Importar agora" |

Este documento cobre o modo 011 (ADR-016). Specs: `specs/011-pluggy-scheduled-import/`.

## Purpose

O usuário traz as próprias credenciais Pluggy e os Item IDs que já existem na conta Pluggy dele,
vincula cada conta/cartão do item a uma conta/cartão do app (existente ou criada na hora) e o
sistema importa as transações periodicamente, registrando um log auditável de cada execução.
Apenas **contas bancárias e cartões de crédito**; investimentos e empréstimos ficam fora.

## Entities (schema `banking`)

- **`pluggy_sync_config`** — uma por usuário: Client ID, Client Secret **cifrado** (AES-256-GCM,
  chave `PLUGGY_CREDENTIALS_KEY`), intervalo (1/6/12/24 h), `refresh_on_schedule`, `enabled`,
  `status` (`active` | `needs_attention` + `status_reason`), `next_run_at`, claim
  (`running_run_id`, `running_since`).
- **`pluggy_sync_item`** — Item ID, instituição, nome opcional dado pelo usuário (até 80 caracteres;
  sem nome exibe-se a instituição; renomear é local, sem chamar o Pluggy), status (`active` | `needs_attention` | `removed`),
  `last_success_at`.
- **`pluggy_sync_account_link`** — conta Pluggy (`BANK`/`CREDIT`) → conta/cartão do app, ou `ignored`.
- **`pluggy_imported_transaction`** — rastreio local de cada transação importada (fingerprint,
  estado `active` | `removed` | `diverged` | `deleted_by_user`).
- **`pluggy_import_run`**, **`pluggy_import_run_item`**, **`pluggy_import_run_entry`** — o log.

No `services/api`: coluna `transactions.user_edited_at` (preenchida só por ações do usuário) e a
rota interna `POST /transactions/synced-import/batch`.

## Invariants

- **Dinheiro**: `numeric(18,2)` e string decimal; nunca float. Valor com 3+ casas ou zero é
  rejeitado como entrada `error` (`invalid_amount`), não arredondado.
- **Segredo**: o Client Secret nunca aparece em DTO, resposta, erro ou log (redaction em
  `libs/logger`); a API só expõe `clientSecretSet` e os 4 últimos caracteres do Client ID.
- **Isolamento**: toda query filtra por `user_id`; recurso de outro usuário → 404; `:id` não-UUID → 404.
- **Uma execução por usuário**: claim atômico por `UPDATE` condicional; claim vence em 30 min
  (heartbeat a cada item); execução interrompida fecha como `failed`/`interrupted`.
- **Um vínculo por conta**: cada conta/cartão do app a no máximo uma conta Pluggy (inclusive contra
  vínculos da 006).
- **Gravação atômica por item** na `api` (uma transação de banco); erro → nada gravado.

## Regras de importação

- **Janela**: por vínculo — sem rastreio prévio, 90 dias (+3 de margem); com rastreio,
  `last_success_at − 3 dias`.
- **Atualização do item no Pluggy**: sempre no "Importar agora"; nas agendadas só se
  `refresh_on_schedule`. Espera até 5 min; falha/timeout/MFA → lê os dados já disponíveis e marca o
  item `needs_attention`.
- **Conta bancária**: gravada como `paid` na data da transação. **Cartão**: `pending`, com
  `purchase_date` e vencimento pela regra de fatura do cartão.
- **Fatura já fechada**: transação de cartão cuja fatura já fechou (data de fechamento anterior a
  hoje, pelo ciclo `closingDay`/`dueDay` do cartão) é criada **paga**, efetivada na data de vencimento
  da fatura (ou hoje, se o vencimento ainda for futuro). Fatura aberta continua `pending`. Vale só na
  criação: linhas que já existiam não mudam de status, e parcelas futuras projetadas seguem a mesma
  regra pelo próprio vencimento. "Fechada" e "paga" são um estado só na importação sincronizada.
- **Pagamento de fatura (cartão)**: linha de crédito no cartão que paga a própria fatura
  (categoria Pluggy "Credit card payment" ou descrição como "PAGAMENTO DE FATURA", "Pagamento
  recebido") **não vira receita**: é registrada no log como `ignored` / `invoice_payment`. Estornos
  (descrição com estorno/reembolso/devolução/cancelamento) **não** são pagamentos e continuam sendo
  importados como receita. Um pagamento que uma versão anterior importou como receita é removido na
  próxima execução (se você o editou, é mantido). A regra vale só para contas do tipo cartão; o
  débito do pagamento na conta corrente não é tratado.
- **Fatura da linha (cartão)**: quando o Pluggy informa `creditCardMetadata.billPostDate` (data de
  fechamento/emissão da fatura), é ela que decide a fatura: vencimento = primeiro `dueDay` a partir
  dessa data (ex.: fatura de 04/12 com vencimento dia 11 → 11/12), sem depender do dia de
  fechamento configurado no cartão (que pode estar errado). Fatura com data de emissão já passada é
  fechada (entra paga). Sem `billPostDate`, vale o ciclo do cartão. Na Neon, `date` é a data da
  fatura e `purchaseDate` a da compra original; no Inter, `date` é a cobrança mensal.
- **Parcelas (cartão)**: a parcela reportada N/T é gravada e as futuras N+1..T são geradas no mesmo
  grupo, sem duplicar parcelas já existentes (do Pluggy, da Importação de Fatura ou manuais).
  O Pluggy reporta **cada parcela como uma cobrança mensal com a data do próprio mês** (verificado
  com faturas reais do Inter: 13/18 em 28/10, 14/18 em 28/11…), não a data original da compra.
  Por isso a parcela reportada vai para a fatura da sua própria data
  (`invoiceDueDateForPurchase(data)`, sem deslocar meses) e as futuras avançam um mês por parcela
  (vencimento e `purchase_date`). Quando o mês seguinte reporta a parcela k, ela assume a linha
  projetada (sem duplicar). Quando a descrição traz o número da parcela ("MECANICA WEBER 4/10", Neon),
  o casamento e o agrupamento ignoram esse sufixo e as parcelas geradas recebem o próprio número
  ("… 5/10"). Update na origem altera só descrição/valor da parcela reportada.
- **Categoria**: histórico do usuário (mesma descrição normalizada, mesmo tipo, mais recente);
  senão a categoria do usuário **"A classificar"** (criada sob demanda, uma por tipo).
- **Duplicatas**: mesmo `externalId` (id Pluggy) ou equivalente a uma transação **sem
  `external_id`** (manual/fatura) na mesma conta/cartão com mesma data, valor e descrição normalizada.
- **Mudanças na origem**: atualiza/remove só transações com `user_edited_at` nulo; senão registra
  `skipped_user_edited` e o rastreio fica `diverged`. Remoção só é inferida com a listagem completa
  e o item em `UPDATED`/`OUTDATED`. Transação apagada pelo usuário nunca volta (`deleted_by_user`).
- **Ordem no batch**: deletes → updates → creates (o Pluggy pode trocar o id de uma pendente ao
  lançá-la).
- **Credencial recusada**: config `needs_attention` (`invalid_credentials`); as execuções agendadas
  continuam no intervalo e cada uma gera um log `failed` até a credencial voltar a ser aceita.

## Log de importação

Toda execução (agendada/manual, com ou sem transações) cria um `pluggy_import_run` com status
`running` → `success` | `partial` | `failed`, contagens (importadas, atualizadas, removidas,
duplicadas, erros — derivadas das entradas) e o resultado por item. Cada transação criada,
atualizada, removida, duplicada ou com erro é uma entrada com snapshot (`reason` explica o motivo).
O usuário vê a lista e o detalhe em `/configuracoes/importacoes-pluggy`.

## API surface

BFF `/pluggy-sync/*` (proxy 1:1 do `banking-ms`; contrato em
`specs/011-pluggy-scheduled-import/contracts/pluggy-sync-api.md`, schemas em
`@finance/contracts/pluggy-sync`): `config`, `status`, `items` (+ `/preview`, `/:id/links`),
`runs` (+ `/:id`, `/:id/entries`). Interno `banking-ms → api`:
`POST /transactions/synced-import/batch` (service account; contrato em
`contracts/transactions-batch-import-api.md`).

## JSON recebido do Pluggy (log)

Cada item de uma execução guarda, em `pluggy_import_run_item_payload` (jsonb), o que a API do
Pluggy devolveu **exatamente como chegou**: por conta/cartão vinculado, a janela pedida e as
transações cruas de `GET /v2/transactions` (inclusive as que foram ignoradas, como pagamento de
fatura). Se a leitura falhou, a conta traz `error` com o motivo técnico e fica sem transações — o
JSON é gravado mesmo quando o item falha. Guardado por **14 dias** (removido no fim das execuções
seguintes); apagado em cascata com a execução. Leitura:
`GET /pluggy-sync/runs/:id/items/:runItemId/payload` (404 para outro usuário, inexistente ou
expirado), mostrada em "Ver JSON recebido" no detalhe da execução, com copiar/baixar. O JSON não
contém credenciais; é dado financeiro e nunca vai para os logs do servidor.

## Limpar dados do Pluggy

`DELETE /pluggy-sync/imported-data` (botão em Configurações → Integração Pluggy, com confirmação)
remove do app **todas** as transações rastreadas por `pluggy_imported_transaction` — inclusive as
que o usuário editou (`force: true` no batch da api) — e esquece o rastreio, inclusive o de
`deleted_by_user`; a próxima importação recomeça pela janela inicial. O histórico de execuções é
mantido. Transações manuais, de importação de fatura ou da conexão 006 não são tocadas. Usa o mesmo
claim das execuções: com uma importação em andamento responde 409 `pluggy_run_in_progress`.
Resposta: `{ removedCount, alreadyGoneCount }`. Aplica em lotes de 500; se um lote falha, o que já
foi apagado já teve o rastreio esquecido (estado consistente) e a operação pode ser repetida.

## Operação

- Variável obrigatória para o modo 011: `PLUGGY_CREDENTIALS_KEY` (`openssl rand -base64 32`).
  Sem ela o `banking-ms` sobe, mas a feature falha no primeiro uso.
- Rotação de chave: usar `key_version`; exige re-cifrar os segredos existentes.
- Testes de integração (`*.int.spec.ts`) exigem `TEST_DATABASE_URL` apontando para um banco
  descartável (`*_it`/`*_test`); na `api` rode com `--runInBand` (as suítes recriam o schema).
- Limitações conhecidas: a chave de idempotência de "criar item" é um cache em memória; conta/cartão
  criados na `api` antes de uma falha ao gravar vínculos podem ficar órfãos; não há índice único
  em `categories(owner_id, type, name)` para "A classificar" sob concorrência.
