# Phase 1 — Data Model: Assistente Financeiro Familiar

Persistência apenas no schema `ai` do `ai-ms`. Dados financeiros **não** são copiados: continuam nas tabelas do `api`, lidos por tools. Dinheiro, quando aparece, é string decimal (`"1500.00"`).

## Entidades persistidas (`ai-ms`, schema `ai`)

### Conversation (`ai.conversations`)
| Campo | Tipo | Regras |
|-------|------|--------|
| `id` | uuid PK | gerado no servidor |
| `user_id` | varchar NOT NULL | `sub` do JWT Keycloak; **toda** query filtra por ele |
| `title` | varchar(80) NOT NULL | derivado da 1ª mensagem do usuário (≤60 chars, sem quebra de linha); `"Nova conversa"` até existir |
| `created_at` | timestamptz | default now() |
| `updated_at` | timestamptz | atualizado a cada mensagem (ordena a lista, mais recente primeiro) |

Índices: `(user_id, updated_at DESC)`.
Regras: pertence a um único usuário (FR-020); exclusão definitiva com cascade (FR-024); acesso a id de outro usuário → `404` (não revela existência), inclusive para tokens com role de administrador (FR-020: não há rota cross-user).

### Message (`ai.messages`)
| Campo | Tipo | Regras |
|-------|------|--------|
| `id` | uuid PK | |
| `conversation_id` | uuid FK → conversations ON DELETE CASCADE | |
| `role` | enum `user` \| `assistant` | `tool`/`system` nunca são persistidos |
| `content` | text NOT NULL | user: 1–4000 chars; assistant: texto final/parcial |
| `status` | enum `complete` \| `interrupted` \| `failed` | user = `complete`; assistant conforme o turno |
| `client_message_id` | uuid NULL | só em `user`; UNIQUE `(conversation_id, client_message_id)` p/ dedup (FR-022) |
| `tools_used` | jsonb NOT NULL default `[]` | `[{name, ok, durationMs}]` — **sem** args/resultados |
| `model` | varchar NULL | só assistant |
| `prompt_tokens`, `completion_tokens` | int NULL | só assistant (métrica; não há conteúdo) |
| `error_code` | varchar NULL | quando `failed` (ver códigos em contratos) |
| `created_at` | timestamptz | ordena a thread |

Índices: `(conversation_id, created_at)`.

#### Transições de estado (mensagem do assistente)
```text
(turno inicia: UUID da msg do assistente PRÉ-GERADO e enviado no `message_start`; linha gravada ao fim do turno) ──► [streaming]
   ├─ fim normal            ──► complete
   ├─ cliente aborta / cai  ──► interrupted  (texto parcial salvo)
   └─ erro (modelo, tool, auth, limite) ──► failed (error_code; texto parcial se houver)
```
A mensagem do usuário é gravada **antes** de chamar o modelo (não se perde em falha — FR-022). **Retry com o mesmo `clientMessageId`**: nunca cria 2ª mensagem do usuário. Resposta existente `complete` → é reenviada como está (`duplicate:true`, sem chamar o modelo); `failed`/`interrupted` → a linha antiga do assistente é removida e a resposta é **regenerada** reutilizando o mesmo `assistantMessageId`; turno em andamento → `409 TURN_IN_PROGRESS`. O servidor grava a resposta mesmo se o cliente desconectar (status `interrupted` com texto parcial).

## Estruturas efêmeras (não persistidas)

### Rate-limit bucket (em memória, por `userId`)
Janela deslizante de envios + flag de turno em andamento. Reiniciar o processo zera (aceito; ver research R10).

### ToolResult (turno corrente)
`{ ok: true, data } | { ok: false, code, message }` — enviado ao modelo como mensagem `tool`; descartado ao fim do turno.

## Conceitos do spec → onde vivem
| Conceito (spec) | Representação |
|-----------------|---------------|
| Conversa / Mensagem | tabelas acima |
| Dados financeiros do usuário | `api` (somente leitura via tools; nada copiado) |
| Insight | texto Markdown do assistente, apoiado em resultados de `get_spending_summary`/`compare_periods`/`get_card_overview` do turno |
| Plano financeiro | texto Markdown do assistente; números de metas vêm de `simulate_plan` (tool pura) |

## Fontes de dados lidas pelas tools (`api`)
Ver `contracts/tools.md`. Entidades existentes: `transactions`, `accounts`, `credit_cards`, `categories` (todas com `user_id`). **Nenhuma migration no `api`.**

## Migrations
- `services/ai-ms/src/database/migrations/<ts>-create-chat-tables.ts`: `CREATE SCHEMA IF NOT EXISTS "ai"`, tabelas/enums/índices acima, `down` remove tudo.
- Ordem: independente das migrations do `api`/`bff` (schemas distintos).
