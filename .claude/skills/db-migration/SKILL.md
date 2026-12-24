---
name: db-migration
description: Como criar migrations TypeORM neste projeto sem quebrar a ordem de execução. Use sempre que uma entidade ou o schema mudar.
---

# Migration

1. `scripts/new-migration.sh <api|banking-ms|bff> <nome-em-kebab>`. Não nomeie à mão com `Date.now()`: os timestamps existentes são artificiais (até 9100000000000+) e um valor real rodaria ANTES deles em um banco vazio.
2. SQL explícito em `up` e o inverso em `down`.
3. Convenções: tabela snake_case plural; `user_id uuid NOT NULL` + índice; `timestamptz` para created/updated; `date` para vencimento; dinheiro `numeric(18,2)`.
4. Schemas: api = `public`, banking-ms = `banking`, bff = `bff`.
5. A api roda migrations pendentes no boot (`migrationsRun: true`): migration aplicada nunca é editada, crie outra. Mudança destrutiva ou coluna NOT NULL sem default em tabela com dados precisa de backfill e do aval do usuário.
6. Verificar (Postgres no ar, `DATABASE_URL`): `pnpm --filter @finance/<svc> migration:run`, depois `migration:revert`, depois `run` de novo. `./db-setup.sh` roda todas + seed; o seed apaga e recria os dados do usuário de seed.
