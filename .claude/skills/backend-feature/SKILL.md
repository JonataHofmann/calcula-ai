---
name: backend-feature
description: Passo a passo para criar ou alterar um módulo NestJS em services/api, bff, banking-ms ou ai-ms seguindo a convenção do projeto. Use ao adicionar endpoint, regra de negócio ou módulo de backend.
---

# Feature de backend

Antes: skill `project-rules`, `docs/backend-architecture.md`, `docs/domains/<domínio>.md` e a spec em `specs/` se existir.
Módulo de referência: `services/api/src/modules/accounts/`.

## Ordem

1. **Contrato** em `packages/contracts/src/<domínio>/` (schema Zod + tipo), exportado no `index.ts`, se o front ou outro serviço consome. `pnpm turbo run build --filter=@finance/contracts` para os consumidores enxergarem.
2. **Módulo novo**: `scripts/new-module.sh <serviço> <nome>` e registrar em `src/app.module.ts`.
3. **Entidade** em `entities/` + migration (skill `db-migration`).
4. **Service**: toda a regra. `@InjectRepository`, filtro por `userId`, retorna DTO, `private readonly logger = new Logger(X.name)`.
5. **Erros** em `<nome>.types.ts`. O nome da classe (`this.name`) define o HTTP no `DomainExceptionFilter`: `*NotFoundError` 404, `Invalid*`/`*ValidationError` 400, `*ConflictError` 409.
6. **Controller**: `@CurrentUser()`, `new ZodValidationPipe(schema)`, `ParseUUIDPipe` em ids, logger. Sem regra, sem entidade, sem repositório.
7. **BFF**: módulo proxy em `services/bff/src/modules/<nome>/` usando `ApiClient`, repassando o token da sessão e o `Idempotency-Key`. Sem `entities/`; `dto/` só se montar um formato novo.
8. **Testes** co-localizados (`*.spec.ts`; `*.int.spec.ts` para Postgres): ver agente `tester`.
9. **Docs**: atualizar `docs/domains/<domínio>.md`.
10. Skill `quality-gate`.

Comunicação entre módulos da API: siga o que os módulos vizinhos já fazem (ex.: `accounts` injeta o repositório de `TransactionEntity`), sempre filtrando por `userId`.
