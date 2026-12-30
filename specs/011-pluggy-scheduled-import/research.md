# Research: Importação Agendada via Pluggy (credenciais do usuário)

**Feature**: `011-pluggy-scheduled-import` | **Date**: 2026-12-28

Decisões técnicas que resolvem as incógnitas do plano. Base: código atual de
`services/banking-ms` (feature 006), `services/api/src/modules/transactions` e ADR-013.

---

## R1 — Onde hospedar a feature

- **Decision**: novo módulo `pluggy-sync` em `services/banking-ms`, ao lado de `bank-connections`.
- **Rationale**: o ADR-013 confina credenciais Pluggy e jobs assíncronos ao `banking-ms`; o
  serviço já tem `ScheduleModule`, `PluggyClientAdapter` e o cliente service-to-service para a
  API-MS (`TransactionsMsImporterAdapter`). Regras sobre a transação (categoria, vencimento,
  dedup por equivalência, status) continuam na API-MS (Constituição III).
- **Alternatives**: estender o módulo `bank-connections` (rejeitado — modelos diferentes:
  credencial da plataforma + widget vs. credencial do usuário + item informado; misturar
  aumentaria o acoplamento); módulo no monólito `api` (rejeitado — contraria ADR-013).

## R2 — Armazenamento do Client Secret

- **Decision**: AES-256-GCM com chave de 32 bytes em `PLUGGY_CREDENTIALS_KEY` (base64,
  só no `banking-ms`). Persistir `ciphertext`, `iv` (12 bytes aleatórios por gravação),
  `auth_tag` e `key_version` (inteiro, para rotação futura). Decifrar apenas em memória no
  momento de chamar `POST /auth` do Pluggy. Nunca retornar o secret em DTO; o DTO expõe só
  `clientSecretSet: true` e os 4 últimos caracteres do Client ID.
- **Rationale**: FR-003/SC-006. `node:crypto` nativo, sem dependência nova. GCM autentica o
  conteúdo (detecta adulteração).
- **Alternatives**: `pgcrypto` (rejeitado — a chave transitaria em SQL e logs de query);
  cofre externo (KMS/Vault) (rejeitado por ora — infraestrutura nova; revisitável).
- **Logger**: adicionar `clientSecret`, `client_secret`, `apiKey` aos caminhos de redaction
  de `libs/logger` (verificar se já existem).

## R3 — Cliente Pluggy por usuário

- **Decision**: reutilizar `PluggyClientAdapter` (já parametrizado por `baseUrl/clientId/
  clientSecret`) criando uma instância por configuração através de um
  `PluggyClientFactory` simples (`create(clientId, clientSecret)`), com cache em memória do
  `apiKey` por `configId` (TTL 110 min, como o adapter atual). Estender o adapter com:
  - `authenticate()` público (para validar credenciais no salvamento — FR-002);
  - `listTransactions(accountId, from, to)` via `GET /v2/transactions` (cursor: `accountId`, `dateFrom`,
    `dateTo`, `after`; páginas fixas de 500). O `GET /transactions` paginado por página foi descontinuado
    (responde 410; remoção em 2026-12-31) e não pode ser usado;
  - `getItem` / `forceRefreshItem` já existem.
- **Rationale**: evita duplicar o mapeamento de respostas Pluggy (`converters/`, `money.ts`).
- **Alternatives**: novo adapter (duplicação); SDK oficial `pluggy-sdk` (dependência nova sem
  ganho relevante).

## R4 — Agendamento por usuário e concorrência

- **Decision**: um único `@Cron('*/5 * * * *')` (`PluggyScheduledImportJob`) seleciona
  configurações `enabled = true AND next_run_at <= now()` (inclusive as com
  `status = 'needs_attention'` e `status_reason = 'invalid_credentials'`: elas continuam
  rodando no intervalo e cada execução gera um log `failed` — FR-025) e, para cada uma, tenta o **claim** atômico:
  `UPDATE pluggy_sync_config SET running_run_id = :runId, running_since = now()
   WHERE id = :id AND (running_run_id IS NULL OR running_since < now() - interval '30 min')`.
  Só executa se 1 linha foi afetada. Ao terminar: `running_run_id = NULL`,
  `next_run_at = started_at + interval_hours`. "Importar agora" usa o mesmo claim; se falhar,
  responde 409 (FR-014).
- **Rationale**: SC-004 (até 15 min de atraso) com tick de 5 min; claim por `UPDATE`
  condicional funciona mesmo com mais de uma instância do `banking-ms`; lock "vencido" após
  30 min evita travamento eterno após crash. **Execução interrompida (N2)**: ao assumir um
  claim vencido, o `pluggy_import_run` antigo (`running_run_id` anterior) é fechado como
  `failed` com `error_code = 'interrupted'` antes de criar o novo; no boot do `banking-ms`,
  runs `running` cujo claim já venceu também são fechados como `interrupted`.
- **Alternatives**: `SchedulerRegistry` com um cron dinâmico por usuário (não sobrevive a
  restart sem reidratação e não é multi-instância); fila/broker (proibido — Constituição VII).
- **Processamento**: após o claim, a execução de cada usuário é disparada **em paralelo**
  (fire-and-forget dentro de `runWithRequestContext`, sem aguardar), para que a espera de
  refresh de um usuário não atrase os outros (SC-004). Dentro de um usuário, items são
  processados sequencialmente (limita carga na cota Pluggy daquela credencial). O tick não
  aguarda as execuções; o claim impede reexecução do mesmo usuário enquanto roda.
- **Status da credencial**: um único modelo — `status = 'needs_attention'` +
  `status_reason = 'invalid_credentials'` (data-model.md). Volta a `active` quando uma
  execução autentica com sucesso ou o usuário salva credenciais válidas.

## R5 — Atualização do item antes de ler (FR-004a/FR-013a)

- **Decision**: quando a execução pede atualização (manual sempre; agendada se
  `refresh_on_schedule`), chamar `forceRefreshItem` e consultar `getItem` a cada 10 s por até
  5 min. Mapeamento de status: `UPDATED` → ler; `LOGIN_ERROR`/`WAITING_USER_INPUT` → item
  `needs_attention`, ler dados já disponíveis; `OUTDATED`/`ERROR`/timeout → registrar aviso e
  ler dados disponíveis. `ItemAlreadyUpdatingError` (já existe) → apenas aguardar.
- **Execução manual é assíncrona**: `POST /pluggy-sync/runs` cria o log (`running`) e responde
  `202 { runId }`; o processamento continua em background no mesmo processo; a UI acompanha o
  log via polling (TanStack Query `refetchInterval` enquanto `status = running`).
- **Alternatives**: bloquear a requisição até 5 min (timeouts de proxy/BFF); webhook do Pluggy
  (fora de escopo; credencial do usuário não aponta webhook para nós).

## R6 — Gravação atômica por item na API-MS

- **Decision**: nova rota service-to-service `POST /transactions/synced-import/batch`
  (guardada por `ServiceAccountGuard`) que recebe, para **um item**, listas de `creates`,
  `updates` e `deletes` e executa tudo em **uma transação de banco** (FR-026, Constituição V).
  A API-MS processa na ordem **deletes → updates → creates** (D1: o Pluggy pode trocar o id
  de uma transação pendente quando ela é lançada; remover a antiga antes evita que a nova seja
  descartada como equivalente e a transação suma). A API-MS é quem:
  1. ignora `creates` cujo `externalId` já existe para o usuário (`duplicate_external`),
     devolvendo `matchedTransactionId` para o `banking-ms` reconciliar seu rastreio (D2);
  2. ignora `creates` equivalentes a transação existente **sem `external_id`** (manual/fatura) na
     mesma conta/cartão (linhas que já têm `external_id` são outra transação do Pluggy e nunca
     tornam um create equivalente — ex.: duas compras idênticas no mesmo dia): mesmo dia
     UTC, mesmo valor e mesma descrição normalizada (`normalizeDescription`) —
     `duplicate_equivalent` com `matchedTransactionId` (FR-021). Data comparada: conta →
     `due_date` (= data da transação); cartão → `purchase_date`; linhas de cartão com
     `purchase_date` nulo não participam da comparação. A comparação inclui
     `installment_number/installment_count` (N1: parcelas do mesmo parcelamento têm
     mesma descrição/valor e só diferem no número). Creates com parcela
     em cartão **não** passam por este passo: vão direto ao passo 7;
  3. sugere categoria por histórico (FR-019) — generalizar `suggestCategories` para receber o
     `type` (hoje só olha `expense`; receitas precisam de categoria de receita);
  4. aplica fallback "A classificar" (FR-020, R7);
  5. calcula status/vencimento (FR-017): conta → `paid`, `effectiveDate = date`,
     `effectiveAmount = amount`, `dueDate = date`; cartão → `pending`,
     `purchaseDate = date`, `dueDate = invoiceDueDateForPurchase(date, closingDay, dueDay)`;
  6. aplica `updates`/`deletes` só se `user_edited_at IS NULL` (FR-022a); senão devolve
     `skipped_user_edited`. Delete de uma parcela reportada também remove as parcelas futuras
     do mesmo grupo ainda sem `external_id` e sem `user_edited_at`;
  7. parcelas (FR-018), avaliado antes do passo 2 para creates parcelados em cartão (em conta,
     dados de parcela são ignorados e a transação é avulsa). Create com `installmentNumber = N`,
     `installmentCount = T` em cartão:
     a) procura a parcela N existente no cartão sem `external_id` — mesmo `group_id` de um
        parcelamento já conhecido, ou mesma descrição normalizada + mesmo valor + mesmo
        `installment_count` + `installment_number = N`; se achar, **reaproveita** (grava
        `external_id`) → `claimed_installment`;
     b) senão cria a parcela N (novo `group_id`, ou o `group_id` do parcelamento encontrado);
     c) para k = N+1..T, cria a parcela k no mesmo grupo **somente se** ainda não existir
        (mesmo critério de a), com `dueDate` = `addMonthClamped(dueDate da parcela N, k − N)` e `purchaseDate` =
        `addMonthClamped(data da parcela N, k − N)` (o Pluggy reporta cada parcela como cobrança mensal com
        a data do próprio mês — verificado com faturas reais do Inter; a parcela N usa a fatura da sua data, sem deslocar meses), `status = pending`,
        `external_id = null`, mesma categoria. Update na origem altera só descrição/valor da
        parcela reportada; `dueDate` e `purchaseDate` de parcela nunca são recalculados.
     Parcelas futuras geradas voltam no resultado como `projectedInstallments` (ids e
     snapshots) e entram no log como criadas.
  Responde um resultado por operação com snapshot (id, descrição, valor, data, tipo,
  categoria, conta/cartão) para o log.
- **Idempotência**: a API-MS não tem tabela genérica de idempotência (verificado: só a
  idempotência por `externalId` de `importSyncedCreate`). O header
  `Idempotency-Key: pluggy-sync:<runId>:<itemId>` é obrigatório e registrado em log, mas a
  garantia vem dos passos 1, 2, 6 e 7 (reexecutar o mesmo batch não cria nada novo). Não há
  409 por reuso de chave.
- **Rationale**: o HTTP por transação usado na 006 não garante atomicidade por item; regras
  financeiras ficam na API-MS.
- **Alternatives**: reutilizar `POST /transactions/synced-import` 1 a 1 (sem atomicidade);
  escrita direta no schema `transactions` (proibido por ADR-013).

## R7 — Categoria "A classificar"

- **Decision**: categoria **do usuário** (`owner_id = userId`, `is_system = false`), nome
  exato "A classificar", criada sob demanda dentro da transação do batch, uma por tipo
  (`expense` e `income`, pois a categoria precisa casar com o tipo da transação). Busca por
  `(owner_id, type, name)` antes de criar.
- **Rationale**: Clarificação Q1; não altera o fallback "Outros" usado pela 006.
- **Alternatives**: categoria de sistema global (afetaria todos os usuários e a 006).

## R8 — Detecção de "editado pelo usuário" (FR-022a)

- **Decision**: nova coluna `transactions.user_edited_at timestamptz null` na API-MS,
  preenchida pelos caminhos de **usuário** (update, efetivar, desefetivar, recategorizar,
  delete lógico se houver); **não** preenchida pelas rotas `synced-import*`.
  Para transações de conta importadas como `paid`, a efetivação feita pela importação não conta
  como edição.
- **Rationale**: `updated_at` muda também por ações do sistema; flag explícita é testável.
- **Alternatives**: comparar `updated_at` com `created_at` (falso positivo); comparar
  `original_description` (só cobre descrição).

## R9 — Detecção de alteração/remoção na origem

- **Decision**: o `banking-ms` mantém `pluggy_imported_transaction` (um registro por
  transação Pluggy importada) com `fingerprint = sha256(description|amount|date|installment)`.
  Em cada execução, para a janela buscada **completa** (todas as páginas retornadas sem erro):
  - id novo → `create`;
  - id conhecido com fingerprint diferente → `update`;
  - registro conhecido, com data dentro da janela, ausente da resposta → `delete`.
  Se a paginação falhar no meio, nenhuma remoção é inferida para aquela conta.
- **Reconciliação entre serviços (D2)**: a confirmação na API-MS e a gravação do rastreio no
  `banking-ms` não são atômicas entre si. Se o `banking-ms` falhar depois do commit da API-MS,
  a próxima execução recebe `duplicate_external` com `matchedTransactionId` e o runner
  **cria/atualiza** o `pluggy_imported_transaction` correspondente (fingerprint atual), sem
  gerar entrada `created` no log (entra como `duplicate` com `reason = reconciled`). O mesmo
  vale para `claimed_installment`.
- **Rationale**: o Pluggy não informa remoções explicitamente; inferência só é segura com
  janela completa.

## R10 — Janela de busca

- **Decision**: `from = (last_success_at do item ?? now - 90 dias) - 3 dias`, `to = now`
  (FR-015). Datas como `YYYY-MM-DD` (formato aceito pelo `/transactions`).

## R11 — Valores e sentido

- **Decision**: reutilizar `money.ts` e o `synced-transaction.converter.ts` da 006 para
  converter `amount` (number JSON) em string decimal com 2 casas e derivar o tipo:
  conta (`BANK`): `DEBIT` → `expense`, `CREDIT` → `income`; cartão (`CREDIT`): valor positivo →
  `expense`, negativo (estorno/pagamento) → `income` com valor absoluto. Nunca somar floats.
  `currencyCode != 'BRL'` → entrada `error` no log com motivo `unsupported_currency`.

## R12 — Log de importação

- **Decision**: três tabelas no schema `banking`: `pluggy_import_run` (execução),
  `pluggy_import_run_item` (resultado por item) e `pluggy_import_run_entry` (uma linha por
  transação criada/atualizada/removida/duplicada/com erro, com snapshot). Contagens da
  execução são derivadas das entradas no fechamento (SC-005). Paginação `page/pageSize`.
- **Rationale**: o log é histórico (snapshot do momento da importação) e pertence ao serviço
  que executa; a UI resolve nomes de categoria/conta/cartão com as queries já existentes.

## R13 — Aviso de "requer atenção" (FR-029a)

- **Decision**: `GET /pluggy-sync/status` (computado: config/items em `needs_attention` +
  status da última execução). O web exibe banner na seção Pluggy das Configurações e selo no
  item de menu via TanStack Query (`staleTime` 60 s). Sem e-mail/push.

## R14 — Vínculos: validação e convivência com a 006

- **Decision**: ao salvar vínculos, o `banking-ms` valida posse da conta/cartão chamando a
  API-MS com o **token do usuário** (`GET /accounts/:id`, `GET /cards/:id` → 404 se alheio) e
  rejeita (409) conta/cartão já vinculado em outra conta Pluggy, seja nesta feature ou em
  `linked_account.api_account_id`/`linked_credit_card.api_credit_card_id` da 006 ativa.
  "Criar novo" reutiliza `createSyncedAccount`/`createSyncedCard` do `TransactionsImporter`.
- **Rationale**: FR-009; evita que a mesma conta receba transações por dois caminhos.
