---
name: web-feature
description: Passo a passo para criar ou alterar tela ou componente em apps/web ou packages/ui. Use ao trabalhar no frontend Next.js.
---

# Feature web

Antes: skill `project-rules` e `docs/agents/frontend.md`. Feature de referência: `apps/web/features/cards/`.

## Fluxo obrigatório

Componente → hook (`use-<domínio>.ts`) → TanStack Query → `<domínio>-api.ts` → `apiFetch` → BFF.

## Ordem

1. Tipos/schemas de `@finance/contracts` (não redeclarar).
2. `features/<domínio>/<domínio>-api.ts`: `apiFetch`, `newIdempotencyKey()` em toda escrita, `withQuery` para query string.
3. `use-<domínio>.ts`: queries e mutations; invalidar também as chaves afetadas (ex.: excluir cartão com cascata invalida transações).
4. Componentes pequenos; formulário em popup/modal com React Hook Form + Zod.
5. Rota em `app/(app)/<rota>/page.tsx` e item no `components/sidebar.tsx` se for tela nova.
6. UI: componentes de `@finance/ui`; só utilitários semânticos (`bg-surface`, `text-text-muted`...), sem hex nem paleta crua; `formatBRL` para dinheiro; mobile-first; conferir claro e escuro. Genérico vai para `packages/ui`.
7. Estados de carregando, vazio e erro.
8. Spec ao lado do componente (Vitest + Testing Library, mockando o `*-api.ts`).
9. Skill `quality-gate`.
