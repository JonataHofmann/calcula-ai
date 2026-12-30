# Feature Specification: Importação Agendada via Pluggy (credenciais do usuário)

**Feature Branch**: `011-pluggy-scheduled-import`

**Created**: 2026-12-28

**Status**: Draft

**Input**: User description: "Baseado na especificação do Postman da API Pluggy (auth, items, accounts, transactions…), quero que crie a integração com o Pluggy para buscar os dados da conta. Fluxo: usuário cadastra informações do Pluggy (client secret, client id, intervalo de busca e items — coleção); o ItemId necessário para a busca deve ser vinculado aos cartões ou contas já cadastrados, mas o usuário pode criá-los ao cadastrar o item; um cron busca os dados com base no intervalo e nos dados cadastrados. Regras: inserir os dados com base nos items; para descobrir a categoria, buscar na base uma descrição semelhante (mesmo fluxo da importação de fatura); as configurações ficam nas configurações do usuário; inicialmente buscar transações de cartão de crédito e conta, não de investimentos; sempre criar o log de importação e vincular as transações importadas ao log (o usuário pode ver as execuções e, ao clicar numa linha, ver data, hora, quantas transações foram importadas e a lista delas)."

## Contexto

Já existe uma integração com o Pluggy (feature `006-pluggy-bank-integration`) que usa
credenciais da própria plataforma e o fluxo de consentimento (widget). Esta feature
adiciona um **modo complementar**: o usuário traz as **próprias credenciais Pluggy**
(client id / client secret) e os **items** que já possui na conta Pluggy dele, vincula
cada conta/cartão do item às contas e cartões do app e deixa uma rotina agendada importar
as transações periodicamente, sempre registrando um **log de importação** auditável.

## Clarifications

### Session 2026-12-28

- Q: Qual categoria usar quando a descrição não tem correspondência no histórico? → A: Categoria padrão "A classificar", criada automaticamente para o usuário.
- Q: Como definir status e fatura das transações de cartão? → A: Gravadas como pendentes; a fatura (vencimento) é calculada pela data da compra e pelo fechamento/vencimento do cartão no app (faturas do Pluggy não são usadas).
- Q: O que fazer quando uma transação muda ou some na origem após importada? → A: Atualizar valor/data/descrição e remover as canceladas na origem somente se o usuário não editou nem efetivou a transação no app; toda alteração/remoção é registrada no log.
- Q: O sistema deve pedir ao Pluggy a atualização do item antes de buscar? → A: O usuário escolhe nas configurações se as execuções agendadas pedem atualização; o "Importar agora" sempre pede.
- Q: Como avisar o usuário quando algo falhar? → A: Aviso dentro do app (banner/selo nas Configurações e no menu) enquanto houver item ou configuração "requer atenção" ou se a última execução falhou; sem e-mail/push.

### Ajustes pós-análise (2026-12-28)

- Credenciais recusadas: as execuções agendadas continuam no intervalo normal e cada uma gera um log `failed` até as credenciais voltarem a ser aceitas.
- Parcelas de cartão: ao importar uma parcela, as parcelas futuras do mesmo parcelamento são geradas; parcelas já existentes (de importações anteriores, da Importação de Fatura ou lançadas manualmente) são reaproveitadas, nunca duplicadas.
- Execuções agendadas de usuários diferentes rodam em paralelo.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Configurar as credenciais Pluggy e o intervalo (Priority: P1)

O usuário acessa a área de Configurações, abre a seção "Integração Pluggy" e informa o
Client ID, o Client Secret e o intervalo de busca automática. O sistema valida as
credenciais junto ao Pluggy antes de salvar e confirma que a integração está pronta para
receber items.

**Why this priority**: Sem credenciais válidas nenhum dado pode ser buscado. É a porta de
entrada da feature.

**Independent Test**: Informar credenciais válidas e um intervalo, salvar e verificar que a
configuração aparece como "válida/ativa"; repetir com credenciais inválidas e verificar que
nada é salvo e uma mensagem clara é exibida.

**Acceptance Scenarios**:

1. **Given** o usuário sem integração configurada, **When** informa Client ID e Client Secret válidos e um intervalo e salva, **Then** o sistema valida as credenciais com o Pluggy, salva a configuração e exibe status "ativa".
2. **Given** credenciais inválidas, **When** o usuário tenta salvar, **Then** o sistema informa que as credenciais foram recusadas pelo Pluggy e não salva nada.
3. **Given** uma configuração já salva, **When** o usuário reabre a tela, **Then** vê o Client ID e o intervalo, mas o Client Secret aparece mascarado e nunca é reexibido; para trocá-lo, informa um novo valor.
4. **Given** uma configuração ativa, **When** o usuário desativa a integração, **Then** a busca agendada deixa de rodar para ele, sem apagar items, vínculos, transações nem logs.

---

### User Story 2 - Cadastrar items e vincular a contas/cartões (Priority: P1)

O usuário adiciona um ou mais items (pelo Item ID do Pluggy). Ao adicionar, o sistema
consulta o item no Pluggy e lista as contas e cartões de crédito que ele contém. Para cada
um, o usuário escolhe: vincular a uma conta/cartão já cadastrado no app, **criar** uma nova
conta/cartão naquele momento (pré-preenchida com os dados do Pluggy) ou ignorar.

**Why this priority**: O vínculo item → conta/cartão define onde cada transação será
inserida. Sem ele a importação não tem destino.

**Independent Test**: Cadastrar um Item ID válido, ver suas contas e cartões listados,
vincular um a uma conta existente e criar um cartão novo para outro, salvar e verificar que
os vínculos aparecem na lista de items.

**Acceptance Scenarios**:

1. **Given** credenciais ativas, **When** o usuário informa um Item ID válido, **Then** o sistema mostra o nome da instituição e a lista de contas bancárias e cartões de crédito do item.
2. **Given** a lista de contas/cartões do item, **When** o usuário vincula uma conta Pluggy a uma conta existente do app, **Then** o vínculo é salvo e futuras transações daquela conta Pluggy serão inseridas na conta do app.
3. **Given** a lista de contas/cartões do item, **When** o usuário escolhe "criar novo" para um cartão, **Then** o sistema cria o cartão no app (com nome, bandeira e limite sugeridos a partir do Pluggy, editáveis) e o vincula.
4. **Given** um Item ID inexistente ou que não pertence às credenciais informadas, **When** o usuário tenta cadastrá-lo, **Then** o sistema informa o erro e não cria o item.
5. **Given** um item que expõe investimentos ou empréstimos, **When** o item é listado, **Then** apenas contas bancárias e cartões de crédito são oferecidos para vínculo.
6. **Given** um item já cadastrado, **When** o usuário o remove, **Then** ele deixa de ser buscado; transações já importadas e logs permanecem.
7. **Given** uma conta/cartão do app já vinculado a uma conta Pluggy, **When** o usuário tenta vinculá-lo a outra conta Pluggy, **Then** o sistema impede o vínculo duplo e explica o motivo.

---

### User Story 3 - Importação automática agendada (Priority: P1)

No intervalo configurado, o sistema busca, para cada item ativo do usuário, as transações
das contas e cartões vinculados, insere as novas transações nas contas/cartões do app com a
categoria sugerida pelo histórico, e registra um log de importação com o resultado.

**Why this priority**: É o valor central pedido — os dados entram sozinhos, sem digitação.

**Independent Test**: Com credenciais e um item vinculado, aguardar (ou simular) a passagem
do intervalo e verificar que as transações do Pluggy aparecem nas contas/cartões do app,
categorizadas quando houver histórico, sem duplicatas, e que um log foi criado.

**Acceptance Scenarios**:

1. **Given** um item ativo com contas vinculadas, **When** o intervalo configurado se completa, **Then** o sistema busca as transações desde a última importação bem-sucedida e as insere nas contas/cartões vinculados.
2. **Given** uma transação cuja descrição já existe no histórico do usuário, **When** ela é importada, **Then** recebe a categoria da ocorrência mais recente com a mesma descrição normalizada (mesma regra da Importação de Fatura).
3. **Given** uma transação sem correspondência no histórico, **When** é importada, **Then** recebe a categoria padrão "A classificar" para o usuário revisar depois.
4. **Given** uma transação já importada em execução anterior, **When** a busca a encontra novamente, **Then** ela não é duplicada.
5. **Given** uma transação já cadastrada manualmente com mesma data, mesmo valor e mesma descrição normalizada na mesma conta/cartão, **When** a importação a encontra, **Then** ela é ignorada e contabilizada como "ignorada por duplicidade" no log.
6. **Given** um item cujas credenciais no banco expiraram ou que exige nova autenticação no Pluggy, **When** a busca ocorre, **Then** o item é marcado como "requer atenção", as transações já disponíveis no Pluggy para aquele item são importadas normalmente e o erro fica registrado no log com a orientação de reautenticar.
7. **Given** o usuário quer dados imediatamente, **When** aciona "Importar agora", **Then** o sistema pede ao Pluggy a atualização dos items, aguarda e executa a importação na hora, com o mesmo comportamento e log da execução agendada.

---

### User Story 4 - Consultar o histórico de importações (Priority: P2)

O usuário abre a tela de "Execuções de importação" e vê a lista de execuções (data/hora,
origem agendada ou manual, status e quantidade de transações importadas). Ao clicar em uma
linha, vê o detalhe: data, hora, quantas transações foram importadas, ignoradas e com erro,
e a lista das transações importadas naquela execução.

**Why this priority**: Dá transparência e confiança na automação, mas a importação já
entrega valor sem a tela.

**Independent Test**: Após ao menos duas execuções, abrir a lista, clicar numa execução e
verificar que o total exibido bate com a lista de transações vinculadas a ela.

**Acceptance Scenarios**:

1. **Given** execuções anteriores, **When** o usuário abre a tela, **Then** vê as execuções da mais recente para a mais antiga com data, hora, status e total importado.
2. **Given** uma execução selecionada, **When** o usuário clica na linha, **Then** vê data, hora, quantidade de transações importadas, atualizadas, removidas, ignoradas e com erro, e a lista das transações importadas e das alteradas (data, descrição, valor, conta/cartão e categoria).
3. **Given** uma execução sem transações novas, **When** o usuário a abre, **Then** vê o log com zero importadas (a execução continua registrada).
4. **Given** uma execução com falha em algum item, **When** o usuário a abre, **Then** vê qual item falhou e a mensagem de erro compreensível.
5. **Given** outro usuário, **When** tenta acessar um log que não é seu, **Then** o sistema responde como inexistente.

---

### Edge Cases

- **Atualização do item exige MFA**: o app não consegue responder ao MFA; o item fica "requer atenção", a execução usa os dados já disponíveis no Pluggy e o log explica que o usuário precisa reautenticar no Pluggy.
- **Primeira execução**: não há "última importação"; o sistema busca a partir de uma janela inicial padrão (últimos 90 dias) para não trazer histórico excessivo.
- **Sobreposição de janelas**: cada busca recomeça alguns dias antes da última execução bem-sucedida para capturar transações que chegaram com atraso; a deduplicação garante que nada seja inserido duas vezes.
- **Transação pendente que depois é lançada**: quando o Pluggy passa a reportar a mesma transação como lançada (mesmo identificador), ela não gera nova transação.
- **Transação alterada ou removida na origem**: se a transação importada ainda não foi editada nem efetivada pelo usuário, o app atualiza valor/data/descrição (alteração) ou a remove (quando deixa de ser reportada na janela buscada); se o usuário já a editou ou efetivou, ela é mantida como está e a divergência é registrada no log.
- **Parcelas de cartão**: quando o Pluggy informa número da parcela e total, a transação é importada como aquela parcela e as parcelas futuras do parcelamento são geradas; quando o Pluggy reportar uma parcela que já existe no app (gerada antes, importada por fatura ou lançada manualmente), ela é reaproveitada e vinculada, sem criar duplicata.
- **Execuções concorrentes**: se uma execução ainda está rodando quando o próximo intervalo chega (ou o usuário clica "Importar agora"), não se inicia uma segunda execução simultânea para o mesmo usuário.
- **Credenciais Pluggy revogadas**: se o Client Secret deixar de ser aceito, todas as execuções falham com status "credenciais inválidas" e a configuração passa a "requer atenção".
- **Conta/cartão do app excluído**: o vínculo correspondente é desfeito; transações daquela conta Pluggy deixam de ser importadas até novo vínculo.
- **Conta Pluggy sem vínculo (ignorada)**: suas transações nunca são importadas.
- **Moeda diferente de BRL**: transações em outra moeda não são importadas e são contadas como erro no log com motivo explícito.
- **Indisponibilidade do Pluggy**: a execução termina com status de falha, registrada no log; a próxima execução agendada tenta de novo normalmente.
- **Execução parcial**: se um item falha e outro tem sucesso, a execução é registrada como "parcial", com o resultado de cada item.

## Requirements *(mandatory)*

### Functional Requirements

**Configuração**

- **FR-001**: O sistema MUST permitir que o usuário autenticado cadastre, nas suas Configurações, Client ID e Client Secret do Pluggy e um intervalo de busca automática.
- **FR-002**: O sistema MUST validar as credenciais junto ao Pluggy antes de salvá-las e MUST recusar o salvamento quando forem inválidas.
- **FR-003**: O sistema MUST armazenar o Client Secret de forma protegida (cifrado em repouso), MUST NOT reexibi-lo em telas ou respostas após salvo e MUST NOT registrá-lo em logs.
- **FR-004**: O intervalo de busca MUST ser escolhido entre opções pré-definidas (a cada 1, 6, 12 ou 24 horas); o padrão é a cada 24 horas.
- **FR-004a**: O usuário MUST poder escolher, nas configurações, se as execuções agendadas pedem ao Pluggy a atualização dos items antes de ler os dados (padrão: desligado, apenas leitura dos dados já disponíveis no Pluggy).
- **FR-005**: O usuário MUST poder ativar/desativar a integração; desativada, nenhuma execução agendada ocorre, mas items, vínculos, transações e logs são preservados.

**Items e vínculos**

- **FR-006**: O usuário MUST poder cadastrar uma coleção de items, informando o Item ID do Pluggy; o sistema MUST confirmar a existência do item com as credenciais do usuário antes de salvá-lo.
- **FR-007**: Ao cadastrar um item, o sistema MUST listar as contas bancárias e cartões de crédito do item, desconsiderando investimentos, empréstimos e demais produtos.
- **FR-008**: Para cada conta/cartão do item, o usuário MUST poder: vincular a uma conta/cartão existente do app do tipo compatível (conta bancária → conta; cartão de crédito → cartão), criar uma nova conta/cartão no app (pré-preenchida com os dados do Pluggy e editável antes de salvar) e vinculá-la, ou ignorar.
- **FR-009**: Cada conta/cartão do app MUST estar vinculado a no máximo uma conta Pluggy, e cada conta Pluggy a no máximo uma conta/cartão do app.
- **FR-010**: O usuário MUST poder editar vínculos e remover items; a remoção interrompe buscas futuras daquele item e MUST preservar transações importadas e logs.
- **FR-011**: Cada item listado MUST exibir status (ativo ou requer atenção) e a data da última importação bem-sucedida.

**Importação**

- **FR-012**: O sistema MUST executar automaticamente, para cada usuário com integração ativa, uma importação a cada intervalo configurado, sem ação do usuário.
- **FR-013**: O usuário MUST poder disparar uma importação imediata ("Importar agora"), com o mesmo comportamento e registro de log da agendada.
- **FR-013a**: Quando a execução pede atualização do item (sempre no "Importar agora"; nas agendadas, conforme FR-004a), o sistema MUST aguardar a conclusão da atualização por até 5 minutos antes de ler; se a atualização falhar, exigir MFA/nova autenticação ou estourar o tempo, o sistema MUST ler os dados já disponíveis, marcar o item como "requer atenção" quando for caso de autenticação, e registrar o ocorrido no log.
- **FR-014**: O sistema MUST NOT executar duas importações simultâneas para o mesmo usuário.
- **FR-015**: Cada importação MUST buscar, para cada item não removido (ativo ou requer atenção), as transações das contas bancárias e cartões de crédito vinculados, na janela entre a última importação bem-sucedida do item (menos uma margem de 3 dias) e o momento atual; na primeira execução, os últimos 90 dias.
- **FR-016**: O sistema MUST inserir cada transação nova na conta/cartão do app vinculado, como receita ou despesa conforme o sentido informado pelo Pluggy, com data, descrição e valor originais; valores MUST ser preservados com precisão decimal exata, sem arredondamento.
- **FR-017**: Transações de conta bancária MUST ser gravadas como efetivadas na data da transação; transações de cartão de crédito MUST ser gravadas como despesas/estornos pendentes do cartão, com vencimento calculado pela data da compra e pelo fechamento/vencimento do cartão no app (regra de fatura já existente); as faturas (bills) do Pluggy não são usadas. Transações ainda não lançadas no Pluggy também são importadas.
- **FR-018**: Quando o Pluggy informar parcelamento (parcela atual N de total T) num cartão, o sistema MUST gravar a transação como a parcela N e MUST garantir que as parcelas N+1..T existam no mesmo grupo de parcelamento, com vencimento em cada fatura seguinte. Antes de criar qualquer parcela, MUST verificar se ela já existe no cartão (mesmo grupo, ou mesma descrição normalizada + mesmo valor de parcela + mesmo total + mesmo número de parcela) e, existindo, reaproveitá-la (vinculando-a ao identificador do Pluggy quando for a parcela reportada) em vez de criar outra. Parcelas anteriores a N não são geradas. As parcelas futuras geradas mantêm a mesma data da compra da parcela N. Informações de parcelamento recebidas em transações de conta bancária são ignoradas (a transação é gravada como avulsa).
- **FR-019**: O sistema MUST sugerir a categoria de cada transação importada buscando, nas transações do próprio usuário, a mesma descrição normalizada (ignorando caixa e espaços extras), usando a categoria da ocorrência mais recente — mesma regra da Importação de Fatura.
- **FR-020**: Quando não houver correspondência no histórico, a transação MUST receber a categoria padrão "A classificar" do usuário (criada automaticamente se ainda não existir).
- **FR-021**: O sistema MUST NOT duplicar transações: uma transação do Pluggy já importada (mesmo identificador de origem) é ignorada; uma transação equivalente já existente na mesma conta/cartão (mesma data, mesmo valor e mesma descrição normalizada) também é ignorada e contabilizada como duplicada. "Data" é a data da transação para contas e a data da compra para cartões; transações de cartão sem data da compra registrada não entram na comparação por equivalência. Parcelas são comparadas também pelo número e total da parcela (parcelas de números diferentes nunca são equivalentes) e passam primeiro pela regra de reaproveitamento da FR-018.
- **FR-022**: Transações importadas MUST ser identificadas como de origem sincronizada (Pluggy), distinguíveis das lançadas manualmente e das importadas por fatura.
- **FR-022a**: Para transações já importadas e ainda **não editadas nem efetivadas/desefetivadas pelo usuário** (a efetivação feita pela própria importação não conta), o sistema MUST atualizar valor, data e descrição quando a origem os alterar, e MUST removê-las quando deixarem de ser reportadas pelo Pluggy dentro da janela buscada; transações editadas, efetivadas ou desefetivadas pelo usuário MUST NOT ser alteradas nem removidas automaticamente, e a divergência MUST ser registrada no log.
- **FR-023**: Esta feature MUST importar apenas transações de contas bancárias e cartões de crédito; investimentos, empréstimos e demais produtos ficam fora do escopo.
- **FR-024**: Quando um item retornar erro de autenticação/reautenticação, o sistema MUST marcar o item como "requer atenção", registrar o motivo no log e seguir processando os demais items.
- **FR-025**: Quando as credenciais Pluggy do usuário forem recusadas, o sistema MUST marcar a configuração como "requer atenção" e registrar a execução como falha por credenciais inválidas; as execuções agendadas MUST continuar ocorrendo no intervalo configurado, cada uma gerando um log com status de falha, até as credenciais voltarem a ser aceitas (quando a configuração volta a "ativa").
- **FR-026**: A gravação das transações de um mesmo item numa execução MUST ser atômica: ou todas as transações novas daquele item são gravadas, ou nenhuma (o item fica com erro no log e é reprocessado na próxima execução).

**Log de importação**

- **FR-027**: Toda execução (agendada ou manual), com ou sem transações novas e com ou sem erro, MUST gerar um log de importação contendo: data/hora de início e fim, origem (agendada/manual), status (sucesso, parcial, falha), contagem de importadas, atualizadas, removidas, ignoradas por duplicidade e com erro, e o resultado por item.
- **FR-028**: Cada transação inserida MUST ficar vinculada ao log da execução que a importou.
- **FR-029**: O usuário MUST poder listar seus logs de importação (mais recentes primeiro, paginados) e abrir o detalhe de um log, vendo data, hora, contagens e a lista das transações importadas (data, descrição, valor, conta/cartão, categoria).
- **FR-029a**: Enquanto houver configuração ou item em "requer atenção", ou se a última execução terminou em falha, o sistema MUST exibir um aviso dentro do app (banner/selo na seção de Configurações do Pluggy e no menu) com o motivo e um atalho para o item ou log correspondente; o aviso some automaticamente quando a situação é resolvida ou uma execução seguinte tem sucesso. Não há envio de e-mail ou push nesta feature.
- **FR-030**: Mensagens de erro no log MUST ser compreensíveis ao usuário e MUST NOT conter credenciais, tokens ou dados sensíveis.

**Segurança e isolamento**

- **FR-031**: Configurações, items, vínculos, transações importadas e logs MUST pertencer exclusivamente ao usuário autenticado; um usuário nunca vê, altera ou dispara importações de outro, e acesso a recurso alheio responde como inexistente.
- **FR-032**: A execução agendada MUST usar exclusivamente as credenciais do usuário dono dos items processados.

### Key Entities *(include if feature involves data)*

- **Configuração Pluggy do Usuário**: credenciais do usuário (Client ID, Client Secret protegido), intervalo de busca, se as execuções agendadas pedem atualização do item, ativa/inativa, status (ativa, requer atenção), data da próxima execução prevista. Uma por usuário.
- **Item Pluggy**: Item ID do Pluggy, instituição, status (ativo, requer atenção, removido), data da última importação bem-sucedida. Pertence à configuração do usuário.
- **Vínculo de Conta Pluggy**: associação entre uma conta Pluggy (conta bancária ou cartão de crédito) de um item e uma conta ou cartão do app; inclui tipo e nome/número mascarado da conta Pluggy. Pode estar "ignorada".
- **Log de Importação (Execução)**: início, fim, origem (agendada/manual), status, contagens (importadas, atualizadas, removidas, duplicadas, erro), resultado e mensagem por item.
- **Transação Importada**: transação existente do domínio (conta/cartão, categoria, valor, data, descrição, tipo), acrescida da origem "Pluggy", do identificador da transação no Pluggy (para deduplicação) e da referência ao Log de Importação que a criou.
- **Conta / Cartão / Categoria**: entidades já existentes, reutilizadas como destino e classificação.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Um usuário com credenciais e Item ID em mãos consegue configurar a integração e vincular as contas/cartões do item em menos de 5 minutos.
- **SC-002**: Após cada execução, 100% das transações de contas/cartões vinculados reportadas pelo Pluggy na janela buscada estão presentes no app exatamente uma vez (zero duplicadas, zero faltantes).
- **SC-003**: Pelo menos 70% das transações importadas cuja descrição já existia no histórico recebem automaticamente a categoria correta.
- **SC-004**: As execuções agendadas ocorrem em até 15 minutos após o horário previsto pelo intervalo configurado.
- **SC-005**: 100% das execuções geram log, e a contagem de importadas no log sempre bate com a lista de transações vinculadas a ele.
- **SC-006**: O Client Secret nunca aparece em telas, respostas ou logs após o salvamento (verificável por inspeção).
- **SC-007**: Nenhum usuário consegue visualizar ou disparar dados/execuções de outro usuário (verificável com teste de dois usuários).

## Assumptions

- Esta feature **complementa** a integração `006` (credenciais da plataforma + widget de consentimento); ambas coexistem. Items cadastrados aqui são criados previamente pelo usuário na conta Pluggy dele — a criação de item/consentimento bancário não faz parte deste escopo.
- O "Item ID" informado já existe na conta Pluggy correspondente às credenciais do usuário.
- Alterações/remoções na origem só se refletem em transações importadas que o usuário ainda não editou nem efetivou (ver FR-022a).
- Transações importadas entram direto, sem tela de revisão prévia (diferente da Importação de Fatura); o usuário pode editar/recategorizar depois.
- A busca de categoria por histórico reaproveita a mesma regra e fonte já usadas pela Importação de Fatura.
- O Pluggy reporta cada parcela como uma cobrança mensal com a data do próprio mês (verificado com faturas reais do Inter, não a data original da compra); a parcela reportada vai para a fatura da sua data e as futuras avançam um mês por parcela.
- Moeda suportada: BRL. Transações em outra moeda são reportadas como erro no log.
- Alteração de valor/descrição na origem atualiza apenas a parcela reportada; as parcelas futuras geradas pelo app se ajustam quando o Pluggy as reportar.
- Execução interrompida (ex.: reinício do serviço) é encerrada como falha ("interrompida") quando a próxima execução daquele usuário assume o controle.
- Janela inicial de 90 dias e margem de sobreposição de 3 dias são padrões ajustáveis futuramente.
- A retenção dos logs segue a das transações (não há expurgo automático nesta feature).
- Webhooks do Pluggy e recursos de pagamento (Payment Initiation, PIX automático, boletos) estão fora do escopo.
