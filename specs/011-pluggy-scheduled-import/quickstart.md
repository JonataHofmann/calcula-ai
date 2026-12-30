# Quickstart: Validar a Importação Agendada via Pluggy

Guia de validação ponta a ponta. Detalhes de payload em `contracts/`; tabelas em
`data-model.md`.

## Pré-requisitos

1. `docker compose up -d` (PostgreSQL + Keycloak) e `pnpm install`.
2. Variáveis no `banking-ms` (além das da 006):
   - `PLUGGY_CREDENTIALS_KEY` = 32 bytes em base64 (`openssl rand -base64 32`).
   - `PLUGGY_API_BASE_URL=https://api.pluggy.ai`.
3. Uma conta Pluggy de teste (dashboard) com **Client ID/Secret** próprios.
4. Um item sandbox criado com essas credenciais (conector `0`, "Pluggy Bank"):
   ```bash
   API_KEY=$(curl -s https://api.pluggy.ai/auth -H 'content-type: application/json' \
     -d "{\"clientId\":\"$PLUGGY_TEST_CLIENT_ID\",\"clientSecret\":\"$PLUGGY_TEST_CLIENT_SECRET\"}" | jq -r .apiKey)
   curl -s https://api.pluggy.ai/items -H "X-API-KEY: $API_KEY" -H 'content-type: application/json' \
     -d '{"connectorId":0,"parameters":{"user":"user-ok","password":"password-ok"}}' | jq -r .id
   ```
   Guarde o Item ID. Não cole Client Secret em issues/logs.
5. Subir os serviços: `pnpm turbo run dev --filter=@finance/api --filter=@finance/banking-ms --filter=@finance/bff --filter=@finance/web`.
   Migrations rodam no boot (`migrationsRun: true`).

## Cenários

| # | Passo | Resultado esperado | Requisitos |
|---|---|---|---|
| 1 | Configurações → "Integração Pluggy": Client Secret inválido → Salvar | Erro "credenciais recusadas"; `GET /pluggy-sync/config` → 404 | FR-002 |
| 2 | Salvar credenciais válidas, intervalo 1h | Status "ativa"; secret mascarado ao reabrir | FR-001, FR-003, FR-004 |
| 3 | `grep -ri "<seu secret>"` nos logs dos serviços e na resposta do passo 2 | Nenhuma ocorrência | SC-006 |
| 4 | Adicionar item com o Item ID → ver contas/cartões; vincular conta a uma conta existente, criar cartão novo | Item listado com 2 vínculos; cartão novo aparece em Cartões | FR-006..FR-009 |
| 5 | Tentar vincular a mesma conta do app a outra conta Pluggy | 409 com mensagem clara | FR-009 |
| 6 | "Importar agora" | 202; log aparece `running` e termina `success`; transações nas contas/cartões vinculados, categoria por histórico ou "A classificar" | FR-013, FR-016..FR-020 |
| 7 | Abrir o log → detalhe | Data, hora, contagens; lista de transações = `imported` | FR-027..FR-029, SC-005 |
| 8 | "Importar agora" de novo | Nova execução com 0 importadas (duplicadas ignoradas) | FR-021, SC-002 |
| 9 | Clicar "Importar agora" duas vezes rápido | Segunda resposta 409 | FR-014 |
| 10 | Editar uma transação importada; forçar mudança na origem (ou simular update no teste de integração) e importar | Transação editada intacta; log com `skipped_user_edited` | FR-022a |
| 11 | Atualizar o item no Pluggy com `password-error` (PATCH /items) e importar | Item "requer atenção"; banner em Configurações e selo no menu; outros items seguem | FR-024, FR-029a |
| 12 | Trocar o secret no dashboard Pluggy e aguardar duas execuções agendadas | Cada execução gera log `failed` por credenciais; configuração "requer atenção"; após salvar o secret correto, a próxima execução volta a `success` | FR-025 |
| 13 | Com outro usuário, `GET /pluggy-sync/runs/<id do usuário A>` | 404 | FR-031, SC-007 |
| 14 | Ajustar `next_run_at` para o passado e aguardar ≤ 5 min | Execução `scheduled` registrada | FR-012, SC-004 |
| 15 | Importar um cartão com compra parcelada (ex.: 2/5); importar de novo após o Pluggy reportar a 3/5 | Parcelas 2..5 existem uma única vez no mesmo grupo, com vencimentos mensais; a 3 é reaproveitada (vinculada ao id do Pluggy), não duplicada | FR-018 |
| 16 | Simular transação pendente que o Pluggy reporta com novo id ao ser lançada (teste de integração do batch) | Transação presente exatamente uma vez | FR-021, SC-002 |

## Gate

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build && scripts/check-architecture.sh
```
Testes de isolamento com dois usuários (banking-ms e API-MS) e testes de dinheiro/dedup do
batch devem existir e passar (Constituição II, VIII).
