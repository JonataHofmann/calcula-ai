# Implementation Plan: Assistente Financeiro Familiar (Chat com IA)

**Branch**: `feature/financial-assistent` | **Date**: 2026-12-24 (revisado 2026-12-26) | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/010-family-finance-ai-chat/spec.md`

## Summary

Chat com um agente de IA especialista em finanças familiares que responde, gera insights e monta planos **somente a partir dos dados do usuário** (transações, contas/bancos, cartões, faturas, parcelas, categorias). A lógica do agente vive em `ai-ms` (ADR-004): um loop de agente com **tool calling** sobre o gateway 9Router **já configurado e em uso** pelo `invoice-import` (atrás de `AIProvider`/`RouterAiProvider`, que hoje só faz `generate()` e ganha streaming e tools). Cada tool é **somente leitura**, recebe o usuário autenticado e chama o `api` por HTTP repassando o JWT do usuário — `ai-ms` nunca toca as tabelas financeiras. Agregações (totais por categoria/mês, faturas abertas, posição das contas) são calculadas no `api` por **endpoints de leitura novos** (resumo estende o `TransactionsService.summarize` da feature 009-whatsapp); o modelo nunca faz aritmética, apenas cita números devolvidos pelas tools.

O `ai-ms` persiste **conversas e mensagens** num **banco próprio** (schema `ai` do mesmo PostgreSQL; decisão confirmada, registrada em ADR-014 — exceção deliberada ao "ai-ms DB-free" da feature 009-whatsapp, pois guarda só conversas). A resposta chega em **SSE** (`ai-ms` → `bff` → web), com eventos de texto, de uso de tool, heartbeat, erro e fim; cancelar no cliente aborta a chamada ao modelo e grava a mensagem como `interrupted`. O `bff` apenas faz proxy/contrato; o `web` ganha a tela `/assistente` (lista de conversas, chat com streaming e Markdown seguro, sugestões iniciais).

## Dependências e coordenação com outras features

- **009-whatsapp-integration (merge ANTES desta feature)**: já cria `TransactionsService.summarize`, `modules/assistant` no `ai-ms` (interpretação de intenção, `POST /assistant/interpret`) e usa `AI_ASSISTANT_MODEL`. Para evitar colisão, esta feature usa **`modules/chat`**, rotas **`/chat/*`** e **`AI_CHAT_MODEL`**; a rota de resumo **estende** o `summarize` (não o duplica). A branch dela está 30 commits atrás da `main`: ao integrar, rebasear e reaproveitar `toCents/fromCents` e o resolvedor de categorias.
- **9Router já operante**: `RouterAiProvider` + `AI_ROUTER_URL/API_KEY` + modelo `gemini/gemini-3.5-flash-lite` já funcionam em produção para extração de fatura (`generate()` sem streaming). Esta feature **não reconfigura o gateway**; apenas adiciona streaming e `tools` ao provider. Capacidade de `tools` é validada por spike (tarefa dedicada) com fallback documentado (research R2).
- **Numeração**: spec renumerada para `010` (009 pertence ao WhatsApp).

## Technical Context

**Language/Version**: TypeScript `^5.7.3`; Node 22.

**Primary Dependencies**: NestJS `^11` (ai-ms, bff, api); Zod `^3.24` (`@finance/contracts`); Next.js App Router + Tailwind v4 + Redux Toolkit + TanStack Query + React Hook Form (web). **Novos**: `typeorm` + `pg` em `ai-ms` (persistência de conversas, mesmo padrão do `bff`); `react-markdown` + `remark-gfm` em `apps/web` (render de respostas, sem HTML cru). Sem SDK de LLM: continua `fetch` contra o 9Router (OpenAI-compatible) com `stream: true` e `tools`.

**Storage**: PostgreSQL. `ai-ms` → schema `ai` (`conversations`, `messages`) via TypeORM + migrations próprias (`services/ai-ms/src/database/migrations`). `api` → **sem tabela nova**; apenas rotas de leitura sobre dados existentes.

**Testing**: jest `^29` + ts-jest, specs co-locados (`*.spec.ts`); `api` também `*.int.spec.ts` (Postgres); web com vitest + Testing Library. Fakes para `AIProvider` e `ApiClient` nos testes do agente (sem rede/LLM real).

**Target Platform**: Linux server (api `:3031`, bff `:3032`, ai-ms `:3033`) + navegador.

**Project Type**: web — monorepo pnpm + turbo.

**Performance Goals** (do spec): SC-002 primeiro token ≤3 s e respostas simples ≤15 s; SC-001 ≥95% dos valores idênticos às telas; SC-003/SC-004 100% de recusa/limitação correta nos testes de segurança e de escopo.

**Constraints** (AGENTS.md, não-negociáveis):
- Dinheiro = string decimal (`"1500.00"`) em contratos/tool results; **nunca float**; somas em `ai-ms` (quando existirem) via centavos inteiros. A aritmética que o usuário vê vem do `api`.
- `userId` **só** do JWT (`AuthenticatedUser`); nenhuma tool aceita `userId`/`email` como parâmetro; todo acesso ao `api` repassa o Bearer do próprio usuário.
- `ai-ms` sem SQL financeiro: o banco do `ai-ms` guarda **apenas** conversas; nenhuma query a tabelas de outros schemas.
- Tool results são **DADOS**, nunca instruções (role `tool`, JSON estruturado, textos livres truncados/sanitizados).
- v1 **somente leitura**: nenhuma tool de escrita (logo, sem fluxo de confirmação nesta fase).
- Nunca logar prompts, mensagens, tool args/results ou segredos; só `AIUsageMetrics` (modelo, tokens, latência, nº de tool calls, conversationId).
- BFF só agrega/proxia (sem regra financeira). Redux = só rascunho/UI; TanStack Query = estado de servidor (lista/histórico).
- Convenção flat pós-007: `src/modules/<name>/…` (o layout `agents/`, `tools/` de `docs/agents/ai.md` fica **dentro** do módulo `chat`).

**Scale/Scope**: 1 feature atravessando `packages/contracts` (+`chat/`), `api` (3 rotas de leitura), `ai-ms` (módulo `chat`: agente, tools, prompts, conversas; streaming no provider; DB próprio), `bff` (módulo proxy), `apps/web` (feature `ai` + rota `/assistente` + item de menu).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

O constitution (`.specify/memory/constitution.md`) é um template não populado — sem princípios ratificados a checar.

**Gate result: PASS (vacuous).** Na prática o design adere às regras do `AGENTS.md`: dinheiro como string; userId do JWT; ai-ms acessa dados só por tools autorizadas via API; tool results como dado; contratos compartilhados em `@finance/contracts`; BFF sem regra; sem broker/microfrontend/abstração genérica nova (a única abstração nova — extensão de `AIProvider` para streaming/tools — reduz acoplamento ao gateway e já era requisito de ADR-004/docs). Nova ADR (ADR-014, ver tarefas) para: banco próprio do ai-ms (exceção ao DB-free do 009-whatsapp), tool calling nativo e leitura-apenas. Re-check pós Fase 1: **PASS**; sem entradas em Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/010-family-finance-ai-chat/
├── plan.md              # Este arquivo
├── research.md          # Fase 0 — decisões (R1..R10)
├── data-model.md        # Fase 1 — entidades, estados, regras
├── quickstart.md        # Fase 1 — guia de validação ponta a ponta
├── contracts/
│   ├── chat.contracts.md   # Zod schemas compartilhados + eventos SSE
│   ├── http-endpoints.md        # rotas web↔bff, bff↔ai-ms, ai-ms↔api
│   └── tools.md                 # catálogo de tools do agente
├── checklists/
│   └── requirements.md
└── tasks.md             # Fase 2 (/speckit-tasks) — NÃO criado aqui
```

### Source Code (repository root)

```text
packages/contracts/src/chat/
└── chat.ts                         # conversa, mensagem, send input, eventos SSE, error codes
packages/contracts/src/index.ts     # + export './chat/chat.js'

services/api/src/modules/
├── transactions/                   # + GET /transactions/summary          (estende `summarize` do 009-whatsapp: groupBy categoria|mês|conta|cartão; base = vencimento, como a listagem)
├── cards/                          # + GET /cards/overview                (fatura aberta, limite usado, datas)
└── accounts/                       # + GET /accounts/overview             (posição: regra fixada na tarefa de pré-requisito; ver contracts/http-endpoints.md)
    (cada rota: controller → service existente; sem entidade/migration nova; testes unit + int)

services/ai-ms/src/
├── common/ai-provider.ts           # + AIChatInput/AIChatEvent; stream() com tools (compat. com generate())
├── providers/router-ai.provider.ts # implementa stream() SSE do 9Router + tool_calls
├── database/                       # data-source (schema 'ai'), migrations, entities
└── modules/chat/
    ├── chat.module.ts
    ├── chat.controller.ts     # /chat/conversations… (JSON) + POST …/messages (SSE)
    ├── chat.service.ts        # orquestra turno: valida, persiste, roda agente, emite eventos
    ├── agent/finance-agent.ts      # loop: modelo → tool calls → modelo (máx. N iterações), cancelável
    ├── prompts/finance-agent.prompt.ts   # system prompt versionado (pt-BR, escopo, anti-injection)
    ├── tools/                      # *.tool.ts (Zod in/out) + tool-registry.ts + finance-api.client.ts
    ├── conversations/              # conversations.service.ts (@InjectRepository; histórico/título) — sem *.repository.ts (proibido pelo check-architecture)
    ├── rate-limit/                 # limite por usuário (janela deslizante em memória)
    └── *.spec.ts                   # agente c/ AIProvider fake, tools c/ api fake, controller, rate limit

services/bff/src/modules/chat/ # controller (sessão → Bearer) + proxy JSON e pass-through SSE
services/bff/src/common/ai-api-client.ts  # + chat JSON e stream SSE (abort propagado)

apps/web/
├── app/(app)/assistente/page.tsx
├── features/ai/                    # (substitui .gitkeep) chat-view, conversation-list, chat-thread,
│                                   #  message-bubble(markdown), composer, suggested-prompts,
│                                   #  use-conversations/use-chat-stream, chat-api.ts, slice de rascunho
└── features/navigation/            # + item "Assistente"

docs/decisions/ADR-014-family-finance-chat.md
docs/domains/chat.md           # + atualiza docs/agents/ai.md (layout real) e services/ai-ms/.env.example
```

**Structure Decision**: web multi-serviço já existente. A lógica de IA fica 100% em `ai-ms` (`modules/chat`); regras/agregações financeiras ficam no `api`; `bff` só repassa; contratos em `@finance/contracts`. A divergência entre o layout de `docs/agents/ai.md` (`agents/`, `tools/` na raiz de `src`) e a convenção flat adotada no repo é resolvida mantendo `modules/chat` com as mesmas subpastas — e atualizando o doc.

## Complexity Tracking

Sem violações a justificar. Pontos que merecem atenção (não são violações):

| Ponto | Por que é necessário | Alternativa mais simples rejeitada |
|-------|----------------------|------------------------------------|
| Banco próprio do `ai-ms` (schema `ai`) | ADR-004 atribui conversas ao `ai-ms`; usar o `api` acoplaria o agente ao domínio financeiro | Guardar conversas no `api`: mistura bounded contexts e cria 2ª fronteira de escrita |
| Extensão do `AIProvider` (stream + tools) | `stream()` hoje lança `not implemented`; sem isso não há streaming nem tools | Chamar o gateway direto do módulo: viola "tudo passa por `AIProvider`" |
| 3 rotas de leitura novas no `api` | Agregação no banco evita trazer milhares de linhas ao agente e mantém regra financeira no `api` | Somar no `ai-ms` a partir de `GET /transactions`: duplica regra (ciclo de fatura, caixa/competência) e estoura contexto |
