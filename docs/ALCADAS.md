# ✍️ Alçadas de aprovação (Governança: diretoria/controladoria)

Botão **✍️ Alçadas** na barra lateral (computador). Aparece para quem tem "Governança: alçadas" (o administrador sempre) e, quando a empresa já tem regras, para quem aprova ou vê algum dos módulos abaixo. Cadastrar níveis e regras exige **"Governança: alçadas"** (`governanca.alcadas`, só de pessoas). Em **Ajustes › Usuários** há a coluna **Alçadas (gerenciar)**.

Código: `src/alcadas.js` (migrações `067_alcadas` e `078_alcadas_autoaprovacao`), tela `public/alcadas.js`, rotas `/api/alcadas`, testes `test/alcadas.test.js`.

**Sem regra cadastrada nada muda.** Enquanto a empresa não cadastrar uma regra para um tipo e um valor, a aprovação continua como sempre foi: uma pessoa com a permissão de aprovar do módulo aprova, inclusive quem pediu. Nada vem pré-cadastrado.

## 1. Onde vale (tipos de operação)

Só nas operações que já têm passo de aprovação no sistema:

| Tipo | Onde se aprova | Permissão do módulo | Valor usado na faixa |
|---|---|---|---|
| OS de manutenção (orçamento) | Frota › Ordens de serviço | `manutencao.aprovar` | total do orçamento |
| Compra (requisição com cotação escolhida) | 📦 Compras › Requisições | `compras.aprovar` | total da requisição |
| Orçamento anual (versão) | 📊 Orçamento e BI › Versões | `orcamento.aprovar` | receitas + despesas orçadas |
| Alteração de preço (aceite de sugestão) | 🦁 Comercial › 💡 Precificação | `precos.aprovar` | variação da diária, \|nova − atual\| |
| Ajuste de inventário do estoque (contagem) — 094 | 📦 Compras › 📋 Inventário | `estoque.ajustar` | sobras + faltas pelo custo médio |
| Despesa da equipe (adiantamento, reembolso, prestação de contas) — 103 | 🧾 Despesas › Para aprovar | `financeiro.aprovar_despesas` | valor pedido (ou total gasto na prestação de contas) — docs/FIN-GESTAO.md |

**Pagamentos/despesas** do Financeiro e Caixa (fora as despesas da equipe, 103) e **aditivos contratuais** ainda não têm passo de aprovação no sistema: a baixa e a emissão são diretas. Entram nas alçadas quando ganharem esse passo.

## 2. Níveis

Um nível reúne quem pode cumprir uma etapa. Exemplos: "Gestor do setor", "Controladoria", "Diretoria". Cada nível tem:

- as **pessoas** escolhidas (usuários desta empresa);
- e/ou uma **permissão**: quem tiver essa permissão também pertence ao nível. Exemplo: nível "Gestor de manutenção" = quem tem `manutencao.aprovar`.

Um nível precisa de pelo menos uma pessoa ou uma permissão. Ele pode ser desativado, mas nunca é apagado.

## 3. Regras

Cada regra tem:

- **tipo de operação** (seção 1);
- **faixa de valor**: de / até, em reais. "Até" vazio = sem teto. As faixas de regras ativas do mesmo tipo não se sobrepõem, então vale uma regra por valor;
- **1ª aprovação** (nível) e, se quiser, **2ª aprovação** (nível). Com duas, a ordem vale: primeiro a 1ª, depois a 2ª. São sempre duas pessoas diferentes, mesmo que o nível seja o mesmo;
- **autoaprovação**: o padrão é **"Quem pediu NÃO aprova"**. "Quem pediu" é:
  - na OS, quem abriu;
  - na compra, quem abriu a requisição e quem a enviou para aprovação;
  - no orçamento, quem criou a versão;
  - no preço, quem gerou a sugestão;
- observação.

Desativar uma regra devolve aquela faixa ao comportamento sem regra (uma pessoa com a permissão aprova; a segregação da seção 4-A continua valendo).

Exemplo para OS:

- até R$ 1.000: Gestor;
- de R$ 1.000,01 a R$ 10.000: Controladoria → Diretoria;
- acima de R$ 10.000: Diretoria → Diretoria (duas pessoas).

## 4. Como a aprovação funciona com regra

A pessoa continua clicando em **Aprovar** na tela do módulo, como sempre. O servidor chama `checkAlcada(empresa, tipo, valor, quem, { requesterId, refId, versao })`, depois das conferências do próprio módulo (permissão, situação, valor que a pessoa viu) e antes de gravar a aprovação. Então:

1. **O Lion (IA) nunca aprova**, com ou sem regra.
2. Segregação de funções (seção 4-A): quem pediu e **não é administrador** não aprova (`AUTOAPROVACAO`), salvo se a regra liberar (`allow_self`). Administrador pode, marcado como autoaprovada.
3. A pessoa precisa pertencer ao nível da **etapa da vez**. Se não pertence, a aprovação é recusada (`FORA_DA_ALCADA`). A permissão de aprovar do módulo continua obrigatória.
4. A mesma pessoa não cumpre duas etapas (`JA_APROVOU`).
5. A decisão da etapa fica registrada. Enquanto faltar etapa, o item **continua aguardando aprovação** no módulo: a OS fica "Aguardando aprovação do orçamento", a requisição fica "Aguardando aprovação", a versão do orçamento fica em rascunho e a sugestão de preço fica pendente. A tela mostra "Aprovação registrada (1 de 2). Falta: Diretoria". Na OS e na compra, a etapa também entra no histórico do item.
6. Na última etapa, o módulo conclui a aprovação do jeito de sempre: quem aprovou, quando e o valor.

**O item mudou?** As aprovações valem para o valor e a versão daquele momento. Se o orçamento da OS, a requisição (rev) ou o valor mudar, as aprovações anteriores deixam de contar ("não conta mais (o item mudou)") e a alçada recomeça da 1ª etapa.

**Reprovação** no módulo (OS, compra, rejeitar sugestão de preço) entra no histórico e encerra a rodada. A próxima submissão recomeça da 1ª etapa.

## 4-A. Segregação de funções: quem pediu não aprova o próprio (decisão do dono, dez/2026)

Vale para **todos os tipos** (OS, compras, orçamento, preços, inventário), **com ou sem regra cadastrada**. Migração `078_alcadas_autoaprovacao`.

- **Quem não é administrador** nunca aprova a própria solicitação:
  - **com regra**: recusado (`AUTOAPROVACAO`), a não ser que a regra libere explicitamente ("Quem pediu pode aprovar", `allow_self = 1`; o padrão é 0). A liberação pela regra também fica marcada como autoaprovada ("a regra permite");
  - **sem regra**: o fluxo segue como antes para todo mundo, menos para o próprio solicitante. Se ele tenta aprovar, a mensagem diz quem mais pode: **outra pessoa ativa com a permissão de aprovar do módulo** (lista os nomes). Se **não existe nenhuma outra pessoa ativa com a permissão**, a aprovação **vai para um administrador**: o item aparece em "⏳ Aguardando minha aprovação" dos administradores (nível "Administrador (segregação…)").
- **Administrador pode** aprovar a própria solicitação (o dono é administrador e pode ser o único aprovador). A decisão fica:
  - marcada `autoaprovada` no histórico (`alc_decisions.autoaprovada = 1`, motivo "administrador");
  - na auditoria (`alcadas.autoaprovada`);
  - na lista **✍️ Autoaprovações** do **🏛️ Painel da diretoria**, e como pendência "Autoaprovações para conferir" até alguém marcar **Conferida**.
- **Conferência**: quem tem "Diretoria: ver" ou "Governança: alçadas" marca como conferida (`alcadas.autoaprovacao_conferida`). Quem se autoaprovou não confere a própria, a não ser que seja o único administrador ativo (para não travar o dono).
- **O Lion nunca aprova**, nem sem regra.
- Na regra com 2 etapas, o administrador que pediu pode cumprir uma etapa (marcada); a outra continua sendo de outra pessoa (`JA_APROVOU`).

## 5. Fila e histórico

> A fila **🧭 Governança › ⏳ Minhas decisões** (docs/GOVERNANCA.md, migração 099) junta esta fila com as decisões dos outros módulos (férias, reservas, documentos, fornecedores, autoaprovações e os itens sem regra) e mostra o SLA de cada pedido. Ela só lista: a aprovação continua no módulo.

- **⏳ Aguardando minha aprovação**: itens com regra cuja etapa da vez é de um nível seu e que você pode aprovar, ou seja:
  - você tem a permissão do módulo;
  - ainda não aprovou outra etapa do item;
  - você não é quem pediu, se a regra proíbe autoaprovação (administrador vê mesmo assim);
  - e, sem regra, os itens em que só quem pediu tem a permissão (para os administradores, seção 4-A).

  Mostra o tipo, o item, o valor, a sua etapa, quem já aprovou e onde abrir. O número no botão ✍️ é o tamanho dessa fila.
- **📜 Histórico**: cada decisão, com quando, item, decisão (aprovado ou reprovado), etapa e nível, quem, valor, comentário e o destino da rodada (alçada cumprida, reprovada, não conta mais, em andamento). Cada pessoa vê os tipos dos módulos que pode ver; quem tem "Governança: alçadas" vê todos.
- **📐 Regras** e **🏷️ Níveis**: cadastro, edição, desativar e reativar (só com "Governança: alçadas"; os outros veem as regras dos seus módulos, sem editar).

## 6. Permissões, auditoria e isolamento

- `governanca.alcadas`: cadastrar níveis e regras e ver todo o histórico. É HUMAN_ONLY: o Lion nunca recebe.
- Tudo é separado por empresa (`company_id`). Regras, níveis, fila e histórico de uma empresa não aparecem nem valem na outra. Um nível só aceita usuários da própria empresa.
- `audit()` registra:
  - nível criado e alterado;
  - regra criada e alterada (antes e depois);
  - etapa aprovada;
  - alçada cumprida;
  - reprovação.
- Nada é apagado: regras e níveis são desativados, e as decisões ficam para sempre (`alc_decisions`).

## 7. Para quem programa

- Helper único: `checkAlcada(companyId, tipo, valorCents, actor, { requesterId, refId, versao, comentario })` em `src/alcadas.js`.
  - Sem regra, devolve `{ regra: null, concluida: true }` e não grava nada — exceto a segregação (4-A): solicitante não administrador → erro `AUTOAPROVACAO`; administrador → grava a decisão marcada e devolve `autoaprovada: true`.
- Rotas novas: `GET /api/alcadas/autoaprovacoes[?pendentes=1]` e `POST /api/alcadas/autoaprovacoes/:id/conferir`.
  - Com regra, devolve `{ concluida, etapa, etapas, faltam, aprovacoes, mensagem }`. O módulo só conclui quando `concluida` é verdadeiro e, até lá, devolve o detalhe com `alcada`.
- `registrarReprovacao(companyId, tipo, refId, actor, { valorCents, comentario })`, na reprovação do módulo.
- Pontos de chamada:
  - `src/frota/ordens.js`: `approve` e `reject`;
  - `src/compras.js`: `approve` e `reject`;
  - `src/orcamento.js`: `approveBudget`;
  - `src/precificacao.js`: `acceptSuggestion` e `rejectSuggestion`.
- Um tipo novo entra em `TIPOS` e em `PENDENTES` (para a fila) no `src/alcadas.js`, com a chamada no ponto de aprovação do módulo.

## 8. Decisão do dono (dez/2026)

O dono delegou a regra de autoaprovação. Implementado: segregação de funções da seção 4-A (não administrador nunca aprova o próprio, com ou sem regra; administrador pode, marcado e conferido pela Diretoria; `allow_self` continua liberando por regra).

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.

## Desconto comercial: faixas por perfil (frente 178, decisão delegada de 22/12/2026)

O tipo `desconto_comercial` (`src/desconto-alcada.js`) trabalha com o **percentual** do desconto, e as regras de
Governança › Alçadas trabalham com **faixa de valor em R$**. Por isso as faixas decididas em 22/12/2026 foram
gravadas como **limite por perfil** (a mesma tabela `rac_discount_limits` da tela "Desconto máximo por grupo" do
RAC), e não como regra de valor:

| Faixa | Quem concede | Onde fica |
|---|---|---|
| até 10% | quem atende (qualquer pessoa com a permissão da operação) | base da empresa `desconto_alcada_base_bp` |
| acima de 10% até 15% | perfis **Gerente comercial** e **Gerente financeiro** | `rac_discount_limits` |
| acima de 15% até 20% | perfil **Diretoria** | `rac_discount_limits` |
| acima de 20% | só o **administrador** (fica auditado em `descontos.acima_alcada`) | `desconto_alcada_superior = admin` |

- "Gerente" e "diretoria" não são papéis do sistema (papel é só administrador × funcionário): foram usados os
  **perfis-modelo de Segurança** com esses nomes. O limite vale para quem teve o perfil aplicado (`users.perm_profile`).
- Com `desconto_alcada_superior = admin`, a "alçada superior do módulo" (ex.: `fleet.aprovar` no Fleet master) deixa
  de conceder desconto acima do limite do perfil. Sem a chave, tudo segue como antes.
- Uma **regra** do tipo cadastrada em Governança › Alçadas continua valendo por cima das faixas.
- O padrão só é gravado na empresa que não tem regra do tipo, nem limite por perfil, nem a chave — e nunca em
  empresa de licenciado (`src/decisoes-178.js`). O administrador muda os limites na tela do RAC ("Desconto máximo
  por grupo") e a base na Configuração do Fleet master ou nos Parâmetros do Faturamento.
- O Lion nunca concede desconto.

