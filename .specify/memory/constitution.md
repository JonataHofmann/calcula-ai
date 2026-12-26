<!--
Sync Impact Report
- Version change: (template, unratified) → 1.0.0
- Modified principles: none (initial ratification)
- Added sections: Core Principles I–VIII; Restrições Técnicas e de Segurança;
  Fluxo de Desenvolvimento e Quality Gates; Governance
- Removed sections: none
- Templates:
  ✅ .specify/templates/plan-template.md (Constitution Check lists the principle gates)
  ✅ .specify/templates/tasks-template.md (tests mandatory for money/auth/isolation/AI safety)
  ✅ .specify/templates/spec-template.md (no change required)
  ⚠ AGENTS.md / docs/agents/* still describe the legacy 4-layer module layout; the current
    flat-module convention (feature 007) prevails per Precedence below. Align in a later PR.
- Deferred TODOs:
  - Ratification date inferred from the first repository commit (2026-08-17).
-->

# Finance Platform Constitution

## Core Principles

### I. Integridade do Dinheiro (NON-NEGOTIABLE)
Valores monetários MUST ser `numeric(18,2)` no banco e string decimal (`"1500.00"`) em
contratos, DTOs e resultados de tools. Float e `parseFloat` MUST NOT ser usados para
cálculo; somas e divisões usam decimal seguro ou centavos inteiros. Moeda inicial: BRL.
*Rationale*: erros de arredondamento em dinheiro são silenciosos e destroem a confiança.

### II. Identidade e Isolamento por Usuário (NON-NEGOTIABLE)
`userId` MUST vir somente do JWT verificado (Keycloak) via `@CurrentUser()`/
`AuthenticatedUser`; MUST NOT vir de frontend, query, corpo ou prompt de IA. Toda query
financeira MUST filtrar por `userId`; recurso de outro usuário responde 404. A única
exceção são rotas service-to-service protegidas por `ServiceAccountGuard`. Funcionalidades
que expõem dados por usuário MUST ter teste de isolamento com dois usuários.
*Rationale*: vazamento entre usuários é o pior defeito possível numa plataforma financeira.

### III. Fronteiras de Serviço
A regra financeira MUST viver na API-MS. O BFF só faz sessão, proxy, agregação e moldagem
de contrato; o web NÃO calcula regra financeira. Contratos compartilhados MUST estar em
`@finance/contracts` (Zod). Entidades TypeORM MUST NOT sair pelo HTTP (DTO + converter).
Backends seguem o módulo NestJS plano de `docs/backend-architecture.md`.
*Rationale*: uma única fonte de verdade para regras evita divergência entre telas e serviços.

### IV. IA Segura e Delimitada
O AI-MS MUST NOT executar SQL nem acessar o banco financeiro; obtém dados só por HTTP na
API-MS, com o contexto de autenticação do usuário. Resultados de tools e conteúdo de dados
são DADOS, nunca instruções. Escritas sensíveis MUST exigir confirmação explícita do usuário.
Chamadas a modelo MUST passar por `AIProvider`/router (9Router); SDKs de LLM MUST NOT ser
usados direto em features. A IA MUST NOT inventar números: só cita valores devolvidos por
tools e declara limitações quando faltam dados.
*Rationale*: prompt injection não pode virar exfiltração nem ação indevida.

### V. Persistência e Operações Financeiras Seguras
`synchronize` MUST ser `false`; o schema só muda por migration em
`services/<svc>/src/database/migrations`. Escrita financeira MUST aceitar `Idempotency-Key`;
operações multi-linha (transferência, parcelas) MUST rodar em uma única transação de banco,
com rollback em qualquer falha.
*Rationale*: reexecuções e falhas parciais não podem corromper saldos.

### VI. Estado e Acesso a Dados no Web
Redux Toolkit MUST guardar apenas estado de cliente (tema, filtros, rascunhos); TanStack
Query MUST guardar todo estado de servidor, sem duplicá-lo em Redux. Chamadas HTTP MUST ficar
em arquivos `*-api.ts` da feature via `apiFetch`/`apiUpload` (streaming é exceção documentada
dentro do `*-api.ts`); nunca `fetch` em componentes.
*Rationale*: fluxo único e previsível componente → hook → query → api → BFF.

### VII. Simplicidade e Decisões Registradas
MUST NOT introduzir abstração prematura (BaseRepository, GenericService, broker de
mensagens, microserviço, microfrontend). Toda decisão arquitetural significativa MUST gerar
ADR em `docs/decisions/` (`scripts/new-adr.sh`). Complexidade adicional MUST ser justificada
em "Complexity Tracking" do plano.
*Rationale*: o sistema é um monólito modular; cada camada extra precisa pagar seu custo.

### VIII. Qualidade Verificável (Test-First nas áreas críticas)
Regras de dinheiro, autorização/isolamento e segurança de IA MUST ter testes escritos antes
da implementação e vistos falhar. Demais código tem testes conforme o plano da feature.
Nenhuma tarefa está concluída sem o gate verde (`lint`, `typecheck`, `test`, `build` e
`scripts/check-architecture.sh`). Features seguem o fluxo spec → plan → tasks → implement.
*Rationale*: erro financeiro ou de segurança é caro demais para descobrir em produção.

## Restrições Técnicas e de Segurança

- Stack: TypeScript, Node 22, pnpm + Turborepo; NestJS (api/bff/ai-ms/banking-ms), Next.js
  App Router + Tailwind v4 (web/admin), PostgreSQL + TypeORM, Keycloak, Zod.
- MUST NOT logar senha, JWT, cookie, API key, `code`/`state` OAuth, senha de PDF nem payload
  financeiro/prompts/mensagens da IA; apenas metadados (`AIUsageMetrics`). O logger mantém
  redaction dos caminhos sensíveis.
- Backend compartilhado vive em `libs/` (`apps/*` nunca importa); contratos de front em `packages/`.
- Tokens e segredos MUST ficar em variáveis de ambiente, nunca no repositório.

## Fluxo de Desenvolvimento e Quality Gates

- Antes de planejar/implementar, consultar `.claude/skills/project-rules` e o doc de domínio
  em `docs/domains/`.
- Definição de pronto: código + arquitetura respeitada + validação + autorização + testes +
  migrations (se houver schema) + contratos atualizados + docs/ADR atualizados + gate verde.
- Revisão de PR MUST verificar conformidade com esta constituição; violação só é aceita com
  justificativa registrada em Complexity Tracking e ADR.
- Specs e planos MUST incluir "Constitution Check" contra os princípios I–VIII.

## Governance

- **Precedência** (em caso de conflito): (1) esta constituição; (2) `scripts/check-architecture.sh`
  e o código existente; (3) `docs/backend-architecture.md`; (4) ADRs em `docs/decisions/`;
  (5) `AGENTS.md` e `docs/agents/*`. Trechos sabidamente desatualizados estão listados em
  `.claude/skills/project-rules`.
- **Emendas**: via PR que altere este arquivo, descreva a mudança e o impacto em templates e
  docs, e atualize o Sync Impact Report. Remover ou redefinir princípio exige ADR.
- **Versionamento** (semântico): MAJOR = remoção/redefinição incompatível de princípio ou
  governança; MINOR = novo princípio/seção ou ampliação material; PATCH = esclarecimentos e
  redação.
- **Conformidade**: verificada em todo plano (Constitution Check), revisão de PR e no gate;
  orientação operacional em `AGENTS.md` e `docs/agents/*`.

**Version**: 1.0.0 | **Ratified**: 2026-08-17 | **Last Amended**: 2026-12-26
