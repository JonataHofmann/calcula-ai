# Contract: Batch Synced Import (banking-ms → API-MS, service-to-service)

Rota interna da API-MS, protegida por `ServiceAccountGuard` (client-credentials do Keycloak do
`banking-ms`). Schemas em `services/api/src/modules/transactions/import-synced-transaction.schemas.ts`
— **não** exportados por `@finance/contracts` (mesma regra das rotas `synced-import*` da 006).

## `POST /transactions/synced-import/batch`

Headers: `Authorization: Bearer <service token>`, `Idempotency-Key: pluggy-sync:<runId>:<itemId>`.

Request (um item por chamada; tudo numa transação de banco — FR-026):

```json
{
  "userId": "uuid",
  "creates": [{
    "externalId": "uuid",
    "description": "PADARIA X",
    "amount": "23.50",
    "date": "2026-12-27",
    "type": "expense",
    "accountId": null,
    "creditCardId": "uuid",
    "billPostDate": "2026-12-04",
    "installmentNumber": null,
    "installmentCount": null
  }],
  "updates": [{
    "externalId": "uuid",
    "description": "PADARIA X LTDA",
    "amount": "25.00",
    "date": "2026-12-27",
    "installmentNumber": null,
    "installmentCount": null
  }],
  "deletes": [{ "externalId": "uuid" }]
}
```

Regras aplicadas pela API-MS (ordem obrigatória **deletes → updates → creates**, tudo numa
transação de banco):
1. Conta/cartão devem pertencer ao `userId`; senão a **chamada inteira** falha com 404
   `reference_not_found` (`{ kind, id }`) e nada é gravado.
2. `deletes`: transação não encontrada → `not_found`; `user_edited_at` preenchido →
   `skipped_user_edited` (a menos que o item traga `force: true`, usado só pela limpeza explícita
   "Limpar dados do Pluggy", que remove também a linha editada); senão remove → `removed`. Se for parcela, remove também as parcelas
   futuras do mesmo `group_id` sem `external_id` e sem `user_edited_at` (devolvidas em
   `removedInstallmentIds`).
3. `updates`: não encontrada → `not_found`; `user_edited_at` preenchido → `skipped_user_edited`;
   senão aplica → `updated`. Em linha de cartão não parcelada recalcula `purchaseDate`/`dueDate`; em
   parcela (`recurrence = installment`) só descrição/valor mudam — `purchaseDate` e `dueDate` são
   fixos (não são recalculados na atualização).
4. `creates` (nesta ordem de regras):
   - `externalId` já existente para o usuário → `duplicate_external` com `matchedTransactionId`
     (o `banking-ms` usa para reconciliar o rastreio).
   - **parcela** (`installmentNumber = N`, `installmentCount = T`) **em cartão** — avaliada
     **antes** da equivalência e sem passar por ela: procura a parcela N existente no cartão sem
     `external_id` (mesmo `group_id` de parcelamento conhecido, ou mesma descrição normalizada +
     mesmo valor + mesmo `installment_count` + `installment_number = N`); se achar → grava
     `external_id` nela → `claimed_installment`. Senão cria a parcela N. Em seguida garante as
     parcelas N+1..T no mesmo `group_id`, criando só as que não existirem (mesmo critério), com
     `purchaseDate` = a da parcela N deslocada `k − N` meses, `dueDate` = `addMonthClamped(dueDate da parcela N, k − N)`,
     `status = pending`, `external_id = null`, mesma categoria. Criadas voltam em
     `projectedInstallments`.
   - dados de parcela em **conta** bancária são ignorados (gravada como avulsa).
   - equivalente existente **sem `external_id`** (manual/fatura; linhas que já têm `external_id`
     são outra transação do Pluggy e nunca tornam um create equivalente) na mesma conta/cartão (mesmo dia, mesmo valor, mesma descrição
     normalizada **e mesmo `installment_number/installment_count`**, ambos nulos para avulsas) →
     `duplicate_equivalent` com `matchedTransactionId`. Dia comparado: conta → data da transação
     (`due_date`); cartão → `purchase_date` (linhas com `purchase_date` nulo não participam).
   - categoria = histórico do usuário para `(type, descrição normalizada)`, mais recente;
     senão "A classificar" do tipo (criada se faltar).
   - conta → `status = paid`, `dueDate = effectiveDate = date`, `effectiveAmount = amount`.
   - `billPostDate` (opcional, `YYYY-MM-DD`; também em `updates`): data de emissão da fatura da linha.
     Se vier, `dueDate` = primeiro `dueDay` a partir dela e a fatura é fechada quando `billPostDate <= hoje`;
     senão vale o ciclo do cartão (`closingDay`/`dueDay`). O casamento/agrupamento de parcelas ignora um
     sufixo "N/T" na descrição e as parcelas projetadas renumeram esse sufixo.
   - cartão, fatura **já fechada** (data de fechamento < hoje) → `status = paid`, efetivada em
     `min(dueDate, hoje)` com o valor da transação; só na criação (linhas já existentes não mudam).
   - cartão (fatura aberta) → `status = pending`, `purchaseDate = date`,
     `dueDate = invoiceDueDateForPurchase(date, card.closingDay, card.dueDay)`. Parcela N em
     cartão: `dueDate = invoiceDueDateForPurchase(date, …)` sem deslocar meses — o Pluggy
     reporta cada parcela como cobrança mensal com a data do próprio mês (verificado com faturas
     reais do Inter); a data é a da fatura própria da parcela.
   - `source = 'synced'`, `recurrence = 'single'` (ou `installment` com `group_id` quando
     parcelada), `user_edited_at = null`.

Response 200:

```json
{
  "results": [
    { "op": "delete", "externalId": "uuid", "outcome": "removed", "transaction": { "id": "uuid", "…": "snapshot" },
      "removedInstallmentIds": [] },
    { "op": "create", "externalId": "uuid", "outcome": "created",
      "transaction": { "id": "uuid", "description": "LOJA Y", "amount": "100.00", "date": "2026-12-27",
        "type": "expense", "categoryId": "uuid", "accountId": null, "creditCardId": "uuid",
        "installmentNumber": 2, "installmentCount": 5 },
      "projectedInstallments": [{ "id": "uuid", "installmentNumber": 3, "dueDate": "2027-02-05", "…": "snapshot" }] },
    { "op": "create", "externalId": "uuid", "outcome": "claimed_installment", "matchedTransactionId": "uuid", "transaction": { "…": "snapshot" } },
    { "op": "create", "externalId": "uuid", "outcome": "duplicate_external", "transaction": null, "matchedTransactionId": "uuid" },
    { "op": "create", "externalId": "uuid", "outcome": "duplicate_equivalent", "transaction": null, "matchedTransactionId": "uuid" },
    { "op": "update", "externalId": "uuid", "outcome": "skipped_user_edited", "transaction": null }
  ]
}
```

`outcome`: `created` | `claimed_installment` | `duplicate_external` | `duplicate_equivalent` |
`updated` | `removed` | `not_found` | `skipped_user_edited`.

Idempotência: `Idempotency-Key` obrigatório (400 se ausente) e registrado em log; não há
tabela de idempotência — reenviar o mesmo batch é seguro porque `externalId`, equivalência e
reaproveitamento de parcelas impedem novas gravações. Não existe 409 por reuso de chave.

Erros: 400 validação Zod ou header ausente; 403 sem service account; 404 referência. Qualquer
erro → rollback total do item.

## Alteração em rotas de usuário existentes

`PATCH /transactions/:id`, efetivar, desefetivar e recategorizar passam a gravar
`user_edited_at = now()`. Contrato HTTP inalterado.

## `suggestCategories` (interno)

Assinatura generalizada para `(userId, type, descriptions[])`. O uso atual da Importação de
Fatura passa `type = 'expense'` (comportamento inalterado).
