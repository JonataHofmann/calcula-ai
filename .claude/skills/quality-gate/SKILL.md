---
name: quality-gate
description: Roda arquitetura, lint, typecheck, testes e build e interpreta o resultado contra as falhas que já existiam. Use antes de declarar uma tarefa pronta, commitar ou abrir PR.
---

# Quality gate

```bash
pnpm install              # se não houver node_modules
pnpm gate:changed         # workspaces alterados desde main (e dependentes)
pnpm gate                 # tudo
```

Integração (opcional): `docker compose up -d postgres` e exporte `TEST_DATABASE_URL` (ver `services/api/.env.example`). Use um banco só de teste: os specs fazem `dropSchema`. Sem a variável eles são pulados; diga isso no relatório.

## Falhas que já existiam em 2026-12-24

- arch: `NO-LOGGER` em `services/bff/src/modules/invoice-import/invoice-import.service.ts`
- lint: `@finance/bff` (1 erro), `@finance/banking-ms` (2), `@finance/ui` (7, prop-types)
- test: 1 falha em `services/api/src/test/cross-cutting-security.spec.ts` (ocultar categoria padrão duas vezes)

Essa lista envelhece. Na dúvida, confirme na base antes de chamar uma falha de "pré-existente". Item corrigido sai da lista.

## Relatório

Informe cada etapa como passou, falhou (com a saída) ou não rodou. Falha nova bloqueia o "pronto". Não desative regra de lint, não pule nem afrouxe teste para ficar verde.
