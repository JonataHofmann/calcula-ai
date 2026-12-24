---
name: ship-feature
description: Orquestra os agentes architect, developer, tester e code-reviewer para entregar uma feature ou correção do início ao fim. Use quando o usuário pedir para desenvolver uma funcionalidade completa.
---

# Entregar uma feature

Rodado pela conversa principal; os subagentes não chamam uns aos outros e não veem a conversa, então passe em cada chamada o pedido, o plano e os arquivos relevantes.

1. **architect**: plano (arquivos, contrato, migration, testes, ADR). Pule em correção pequena e localizada. Se houver decisão que é do usuário, pergunte antes de seguir.
2. **developer**: implementa o plano.
3. **tester**: cobre os critérios de aceite e roda o gate.
4. **code-reviewer**: revisa o diff. Não passe a ele a sua opinião sobre o código.
5. Bloqueantes ou falha de teste voltam ao **developer**, depois repita 3 e 4. Após 2 voltas sem resolver, pare e apresente o impasse.
6. Relate o que foi feito, o resultado do gate e o que ficou pendente. Commit/PR só se o usuário pedir.

Feature grande ou com requisitos vagos: comece por `speckit-specify` → `speckit-plan` → `speckit-tasks` e então siga do passo 2, uma fatia por vez.
