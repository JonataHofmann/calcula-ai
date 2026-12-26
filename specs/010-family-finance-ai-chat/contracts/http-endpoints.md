# Contratos HTTP

Auth em todas as rotas: `web → bff` por cookie de sessão; `bff → ai-ms` e `ai-ms → api` por `Authorization: Bearer <JWT do usuário>`. Erros no formato `{ code, message }` já usado no projeto.

## 1. web → BFF (`/bff/chat/…`, via rewrite do Next)

| Método | Rota | Corpo | Resposta |
|--------|------|-------|----------|
| GET | `/chat/conversations` | — | `ConversationSummary[]` (updatedAt desc) |
| POST | `/chat/conversations` | — | `ConversationSummary` (201; título "Nova conversa") |
| GET | `/chat/conversations/:id` | — | `ConversationDetail` (404 se não for do usuário) |
| DELETE | `/chat/conversations/:id` | — | 204 |
| POST | `/chat/conversations/:id/messages` | `SendMessageInput` | `text/event-stream` (`ChatStreamEvent`) |

Erros pré-stream: `400 VALIDATION`, `401`, `404` (inclusive conversa de outro usuário, mesmo com role admin), `409 TURN_IN_PROGRESS`, `429 RATE_LIMITED` (+`Retry-After`). Após o head 200, falhas viram evento `error`.
Cabeçalhos SSE: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`.

O BFF: resolve o token da sessão, repassa ao `ai-ms` **sem alterar o corpo do stream** e propaga `AbortSignal` (cliente desconecta ⇒ aborta fetch ao `ai-ms`). Nenhuma regra financeira.

## 2. BFF → ai-ms (`AI_MS_URL`, JWT validado por `JwtAuthGuard`)

Mesmas rotas e formatos, prefixo `/chat/…` (sem `/bff`). `ai-ms` deriva `userId` **apenas** do JWT; todas as queries de conversa filtram por ele.

`POST …/messages` — fluxo do turno:
1. valida corpo (Zod) e limites (rate limit, turno concorrente);
2. confirma que a conversa é do usuário (senão 404);
3. dedup por `clientMessageId`;
4. grava mensagem do usuário; emite `message_start`;
5. roda o agente (modelo ⇄ tools, máx. 5 iterações / 8 tool calls), emitindo `tool_status`/`text_delta`;
6. grava mensagem do assistente (`complete`/`interrupted`/`failed`) e atualiza título se for a 1ª troca; emite `message_end`.

## 3. ai-ms → api (novas rotas de leitura; escopo = usuário do JWT)

Todas respondem somente com dados do usuário autenticado e dinheiro como **string decimal**. Sem efeitos colaterais.

### `GET /transactions/summary`
Estende o `TransactionsService.summarize` da feature 009-whatsapp (que devolve `income/expense/net/byCategory` para uma janela). Query: `from` (YYYY-MM), `to` (YYYY-MM; ≤ 24 meses de intervalo), `groupBy` ∈ `category | month | account | card` (default `category`), `type` ∈ `expense | income` (opcional), `categoryId?`, `accountId?`, `creditCardId?`, `limit` (≤ 50). A janela é por **data de vencimento** (mesmas linhas da listagem mensal).
Resposta:
```json
{
  "period": { "from": "2026-10", "to": "2026-12" },
  "totals": { "income": "8200.00", "expense": "6310.45", "net": "1889.55" },
  "groups": [
    { "key": "uuid|2026-11|…", "label": "Mercado", "total": "1820.10", "share": "28.8", "count": 34 }
  ],
  "truncated": false
}
```
`share` = percentual (string, 1 casa) sobre o total do tipo filtrado. Reusa `find` + `toCents/fromCents` (mesmos números da listagem por vencimento). Implementado: `type` omitido agrupa despesas; `totals` cobrem receita e despesa sob os filtros de categoria/conta/cartão; linhas sem a dimensão (ex.: cartão em `groupBy=account`) ficam fora dos grupos mas dentro dos totais e do denominador de `share`; a resposta inclui `groupBy`. Como `list`, materializa ocorrências fixas da janela. A reconciliar com `summarize` da 009 no merge.

### `GET /cards/overview`
Query: `month` (YYYY-MM, default mês corrente) = mês de vencimento da fatura. `openInvoice.total` = todas as linhas do cartão vencendo no mês (pagas e pendentes; estornos subtraem); `limitUsed` = soma das linhas pendentes do cartão em qualquer mês; `limitAvailable` = `limit − limitUsed` (pode ser negativo); `upcomingInstallments` = parcelas pendentes do mês e dos 6 meses seguintes (zeros incluídos). Resposta: `{ cards: [...] }`.
Resposta por cartão: `{ id, name, lastDigits, limit, openInvoice: { month, total, dueDate, closingDate }, limitUsed, limitAvailable, upcomingInstallments: { monthTotal, nextMonthsTotal[] } }` — ciclo via `billing-cycle.ts`.

### `GET /accounts/overview`
Query: `asOf` (ISO date, default hoje).
Resposta: `{ accounts: [{ id, name, bankId, position, pendingIncomeThisMonth, pendingExpenseThisMonth }] }` (ordem de criação).

**Definição de `position` (fixada, T040):** caixa efetivamente movimentado até `asOf` = soma, em centavos inteiros, dos valores com sinal (receita +, despesa −) das transações **pagas** da conta (`accountId`) cuja data efetiva (`effectiveDate`, fallback `dueDate`) é ≤ `asOf`, usando `effectiveAmount ?? amount`. Não há saldo inicial: `accounts` não possui coluna de saldo/abertura (o dashboard atual também não — `apps/web/features/dashboard` é dado mockado e o único "balanço" real é `sum(income) − sum(expense)` de `amount` por período em `dashboard-view.tsx`). `position` é a forma acumulada dessa regra restrita a linhas liquidadas; coincide numericamente com ela quando todas as linhas estão pagas (coberto em `accounts-overview.service.spec.ts`). Linhas de cartão (sem `accountId`) e transações pendentes **não** entram. O saldo sincronizado do Pluggy (`bank-connections`) é outro conceito e não é usado.
`pendingIncomeThisMonth` / `pendingExpenseThisMonth` = soma das transações **pendentes** da conta com vencimento no mês UTC de `asOf` (por tipo). Dinheiro como string decimal.

### Rotas existentes reutilizadas
- `GET /transactions` (filtros `dueFrom/dueTo/search/type/categoryId/accountId/creditCardId/sort/order`) — tool `list_transactions` aplica teto de 50 linhas.
- `GET /transactions/forecast` (`from`, `months`) — tool `get_forecast` (parcelas/fixas futuras).
- `GET /categories` — tool `list_categories` (árvore).

Testes de contrato no `api`: cada rota retorna 401 sem token e **nunca** linhas de outro usuário (teste de isolamento com 2 usuários — SC-007).
