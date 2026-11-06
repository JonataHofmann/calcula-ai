# Finance Platform

Personal finance control platform with an AI financial assistant.

Modular monolith (API-MS) + BFF + AI-MS + Next.js, built as a pnpm/Turborepo
monorepo with Clean Architecture and clear bounded contexts, prepared for
future microservice and microfrontend extraction — without premature complexity.

## Architecture

```
                    ┌──────────────┐
                    │   Keycloak   │
                    └──────┬───────┘
                           │
             ┌─────────────┴─────────────┐
             │                           │
          Next.js                     Mobile
             │                           │
             └─────────────┬─────────────┘
                           │
                          BFF
                    ┌──────┴──────┐
                    ▼             ▼
                 API-MS         AI-MS
                    │             │
                    │          9Router
                    │             │
                    │      Claude / OpenAI
                    ▼
                PostgreSQL
```

## Stack

- **Backend**: Node.js, NestJS, TypeScript, TypeORM, PostgreSQL
- **Frontend**: Next.js (App Router), React, Tailwind CSS, Redux Toolkit (client state), TanStack Query (server state)
- **AI**: AI-MS with provider abstraction, 9Router model routing, tool-based data access
- **Auth**: Keycloak (OAuth2 / OIDC / JWT)
- **Monorepo**: pnpm + Turborepo

## Getting started

### Subir tudo com Docker (do zero)

```bash
# 1. Uma vez por máquina: o Keycloak precisa ter o mesmo nome dentro e fora dos containers
echo "127.0.0.1 keycloak" | sudo tee -a /etc/hosts

# 2. Configuração (segredos incluídos; ajuste se quiser)
cp .env.example .env

# 3. Sobe PostgreSQL, Keycloak (com o realm importado), API, BFF, AI-MS, banking-ms e web
docker compose up -d --build
```

- Web: http://localhost:3030 — login `test@calcula-ai.local` / `test1234`
- Keycloak admin: http://keycloak:8080/admin — usuário/senha em `KEYCLOAK_ADMIN` / `KEYCLOAK_ADMIN_PASSWORD`
- Migrations rodam sozinhas no boot de api, bff e banking-ms.
- O 9Router precisa estar no host na porta 20128 (`AI_ROUTER_URL`), senão só a IA falha.

Mudou o `.env`? `docker compose up -d` aplica. Mudou `NEXT_PUBLIC_*` ou `BFF_INTERNAL_URL`?
Rode `docker compose build web`. O realm só é reimportado em volume novo:
`docker compose down -v` apaga os dados e reimporta tudo do zero.

Só a infra (para rodar os apps com `pnpm dev` no host):

```bash
docker compose up -d postgres keycloak
pnpm install && pnpm dev
```

### Desenvolvimento no host

```bash
pnpm install
docker compose up -d postgres keycloak   # ver docker/postgres/init.sql
pnpm build
pnpm dev                                 # all apps/services in watch mode
```

| App/Service | Port |
| ----------- | ---- |
| web         | 3030 |
| api         | 3031 |
| bff         | 3032 |
| ai-ms       | 3033 |
| banking-ms  | 3034 |
| admin       | 3040 |
| Keycloak    | 8080 |
| PostgreSQL  | 5432 |

## Quality gates

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Documentation

- [AGENTS.md](./AGENTS.md) — guide for AI coding agents (start here)
- [docs/architecture](./docs/architecture) — system overview
- [docs/decisions](./docs/decisions) — ADRs
- [docs/agents](./docs/agents) — per-area development guides
