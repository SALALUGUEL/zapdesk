# ✍️ Alçadas de aprovação (Governança: diretoria/controladoria)

Botão **✍️ Alçadas** na barra lateral (computador). Aparece para quem tem "Governança: alçadas" (o administrador sempre) e, quando a empresa já tem regras, para quem aprova ou vê algum dos módulos abaixo. Cadastrar níveis e regras exige **"Governança: alçadas"** (`governanca.alcadas`, só de pessoas). Em **Ajustes › Usuários** há a coluna **Alçadas (gerenciar)**.

Código: `src/alcadas.js` (migração `067_alcadas`), tela `public/alcadas.js`, rotas `/api/alcadas`, testes `test/alcadas.test.js`.

**Sem regra cadastrada nada muda.** Enquanto a empresa não cadastrar uma regra para um tipo e um valor, a aprovação continua como sempre foi: uma pessoa com a permissão de aprovar do módulo aprova, inclusive quem pediu. Nada vem pré-cadastrado.

## 1. Onde vale (tipos de operação)

Só nas operações que já têm passo de aprovação no sistema:

| Tipo | Onde se aprova | Permissão do módulo | Valor usado na faixa |
|---|---|---|---|
| OS de manutenção (orçamento) | Frota › Ordens de serviço | `manutencao.aprovar` | total do orçamento |
| Compra (requisição com cotação escolhida) | 📦 Compras › Requisições | `compras.aprovar` | total da requisição |
| Orçamento anual (versão) | 📊 Orçamento e BI › Versões | `orcamento.aprovar` | receitas + despesas orçadas |
| Alteração de preço (aceite de sugestão) | 🦁 Comercial › 💡 Precificação | `precos.aprovar` | variação da diária, \|nova − atual\| |

**Pagamentos/despesas** (Financeiro e Caixa) e **aditivos contratuais** ainda não têm passo de aprovação no sistema: a baixa e a emissão são diretas. Entram nas alçadas quando ganharem esse passo.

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

Desativar uma regra devolve aquela faixa ao comportamento antigo.

Exemplo para OS:

- até R$ 1.000: Gestor;
- de R$ 1.000,01 a R$ 10.000: Controladoria → Diretoria;
- acima de R$ 10.000: Diretoria → Diretoria (duas pessoas).

## 4. Como a aprovação funciona com regra

A pessoa continua clicando em **Aprovar** na tela do módulo, como sempre. O servidor chama `checkAlcada(empresa, tipo, valor, quem, { requesterId, refId, versao })`, depois das conferências do próprio módulo (permissão, situação, valor que a pessoa viu) e antes de gravar a aprovação. Então:

1. **O Lion (IA) nunca aprova**, com ou sem regra.
2. Se a regra proíbe autoaprovação e a pessoa é quem pediu, a aprovação é recusada (`AUTOAPROVACAO`).
3. A pessoa precisa pertencer ao nível da **etapa da vez**. Se não pertence, a aprovação é recusada (`FORA_DA_ALCADA`). A permissão de aprovar do módulo continua obrigatória.
4. A mesma pessoa não cumpre duas etapas (`JA_APROVOU`).
5. A decisão da etapa fica registrada. Enquanto faltar etapa, o item **continua aguardando aprovação** no módulo: a OS fica "Aguardando aprovação do orçamento", a requisição fica "Aguardando aprovação", a versão do orçamento fica em rascunho e a sugestão de preço fica pendente. A tela mostra "Aprovação registrada (1 de 2). Falta: Diretoria". Na OS e na compra, a etapa também entra no histórico do item.
6. Na última etapa, o módulo conclui a aprovação do jeito de sempre: quem aprovou, quando e o valor.

**O item mudou?** As aprovações valem para o valor e a versão daquele momento. Se o orçamento da OS, a requisição (rev) ou o valor mudar, as aprovações anteriores deixam de contar ("não conta mais (o item mudou)") e a alçada recomeça da 1ª etapa.

**Reprovação** no módulo (OS, compra, rejeitar sugestão de preço) entra no histórico e encerra a rodada. A próxima submissão recomeça da 1ª etapa.

## 5. Fila e histórico

- **⏳ Aguardando minha aprovação**: itens com regra cuja etapa da vez é de um nível seu e que você pode aprovar, ou seja:
  - você tem a permissão do módulo;
  - ainda não aprovou outra etapa do item;
  - você não é quem pediu, se a regra proíbe autoaprovação.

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
  - Sem regra, devolve `{ regra: null, concluida: true }` e não grava nada.
  - Com regra, devolve `{ concluida, etapa, etapas, faltam, aprovacoes, mensagem }`. O módulo só conclui quando `concluida` é verdadeiro e, até lá, devolve o detalhe com `alcada`.
- `registrarReprovacao(companyId, tipo, refId, actor, { valorCents, comentario })`, na reprovação do módulo.
- Pontos de chamada:
  - `src/frota/ordens.js`: `approve` e `reject`;
  - `src/compras.js`: `approve` e `reject`;
  - `src/orcamento.js`: `approveBudget`;
  - `src/precificacao.js`: `acceptSuggestion` e `rejectSuggestion`.
- Um tipo novo entra em `TIPOS` e em `PENDENTES` (para a fila) no `src/alcadas.js`, com a chamada no ponto de aprovação do módulo.

## 8. Pendente de decisão do dono

A **autoaprovação** (OS, compras, orçamento, preços) continua como **decisão pendente do dono**. Sem regra cadastrada, quem pede pode aprovar, como hoje. O padrão "quem pediu NÃO aprova" só vale quando a empresa cadastrar uma regra, e pode ser trocado regra a regra.
