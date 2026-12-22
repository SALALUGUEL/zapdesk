# Painel da diretoria (indicadores consolidados) e visão executiva no celular

Módulo de **Governança**. Painel **só de leitura** que junta, numa tela, os números que cada módulo já calcula, do **grupo todo** ou de um **CNPJ** e de uma **unidade**. Nada é estimado nem inventado: quando o módulo de origem ainda não tem dados, o bloco mostra **"sem dados"**.

- Código: `src/diretoria.js` (API `/api/diretoria`), tela `public/diretoria.js`.
- Testes: `test/diretoria.test.js`.
- Sem tabela nova e sem migração.

## Onde abrir

| Onde | Como |
|---|---|
| Computador | Botão **🏛️ Diretoria** na barra lateral |
| Celular | **☰ Mais › 🏛️ Painel da diretoria** |
| Qualquer aparelho | Endereço **`/#diretoria`** (por exemplo `https://atendimento.aluguenasal.com.br/#diretoria`). Depois do login o painel abre sozinho |

O botão só aparece para quem tem a permissão. No celular a tela ocupa a tela toda: cartões grandes, rolagem vertical e listas em vez de tabelas (conferida a 390 px de largura). O botão **📲 Instalar como app** aparece quando o navegador oferece a instalação (o manifest e o service worker já existiam). No iPhone ele explica o caminho: Compartilhar › Adicionar à Tela de Início. **📤 Enviar resumo** abre o compartilhamento do próprio aparelho (ou copia o texto) para mandar o resumo pelo WhatsApp de quem está usando. O servidor não envia nada.

## Filtros e comparação

- **Período:** mês (padrão: o mês atual), ano ou datas (no máximo 1 ano, sem passar de hoje).
- **Comparação:** com o **período anterior** (o mês anterior; nas datas, o mesmo número de dias logo antes) e com o **mesmo período do ano anterior**. No mês ou no ano corrente, os três intervalos vão até o mesmo dia (ex.: 1 a 17/12 contra 1 a 17/11 e 1 a 17/12 do ano passado). No filtro "Ano" só há comparação com o ano anterior.
- **CNPJ** (empresas do grupo): vale para faturamento (CNPJ emissor da fatura), caixa (contas daquele CNPJ), DRE (lançamentos do CNPJ), inadimplência e projeção (mesma regra do 💰 Contas e caixa) e orçamento (versão aprovada daquele CNPJ). Reservas não têm CNPJ, então o bloco Comercial é sempre do grupo.
- **Unidade:** vale para a **frota** (o carro tem unidade). Cobranças, contas e lançamentos ainda não têm unidade no painel.

## Blocos e de onde vem cada número

| Bloco | Números | Função reaproveitada | Permissão do módulo |
|---|---|---|---|
| Receita faturada | faturado (sem canceladas), nº de faturas, ticket médio por fatura, por CNPJ | relatório `faturamento_cnpj` do hub de BI (`src/orcamento.js`) | Faturamento: ver |
| Caixa realizado | receita recebida (entradas), despesas pagas (saídas), resultado de caixa | relatório `fluxo_caixa` do hub de BI (sem transferências) | Financeiro: ver |
| Resultado gerencial | receitas, custos, despesas, resultado e margem (DRE) | `dreData` (`src/contabilidade.js`) | Contabilidade: ver |
| Caixa e projeção | saldo das contas hoje e saldo projetado em 30/60/90 dias, menor saldo e data negativa | `projection` (`src/caixa.js`) | Financeiro: ver |
| Inadimplência e aging | vencido a receber, % (vencido ÷ vencido + a vencer em 180 dias), faixas 1–30, 31–60, 61–90 e mais de 90 dias, a pagar vencido | `projection` (`src/caixa.js`) | Financeiro: ver |
| Frota | ocupação, dias locados, diária média (receita ÷ dias locados), receita, custos, resultado, margem, por unidade | `profitability` (`src/frota/rentabilidade.js`) | Frota: ver (valores: Financeiro ou Painel executivo) |
| Comercial | receita das reservas pagas, ticket médio, reservas pagas, conversão | `headline` do Painel do gestor (`src/lion/dashboard.js`) | Painel executivo: ver |
| Orçado × realizado | receitas, despesas e resultado no mês e no acumulado do ano, linhas estouradas | `compare` (`src/orcamento.js`), versão APROVADA do ano do fim do período, regime de caixa | Orçamento: ver |
| Pendências críticas | OS, compras, preços e férias aguardando aprovação, fila das alçadas que aguarda **você**, integrações com erro em 24 h, riscos críticos/altos, incidentes, revisões vencidas, prazos jurídicos vencidos/em 7 dias, audiências, treinamentos vencidos, trilhas e NC atrasadas, obrigações fiscais em 7 dias; **Governança** (migração 099): ações 5W2H atrasadas, obrigações societárias vencidas e em 7 dias, atas não aprovadas e relatos do canal de ética em aberto (só contagem, só para quem trata) | `companySummary` de cada módulo e `myQueue` das alçadas (docs/GOVERNANCA.md) | a de cada módulo |
| ✍️ Autoaprovações | Aprovações em que quem pediu também aprovou (administrador, ou regra de alçada que permite), com botão **Conferida**; as não conferidas entram nas pendências | `alc_decisions.autoaprovada` (migração 078, ver docs/ALCADAS.md seção 4-A) | `diretoria.ver` (ou `governanca.alcadas`) |

"Caixa e projeção" e "Inadimplência" mostram a **situação de hoje**: não dependem do período escolhido.

## Permissões e isolamento

- **`diretoria.ver`** abre o painel e a exportação. Só o administrador tem por padrão. Para dar a outra pessoa: **Ajustes › Usuários**, coluna **Diretoria (painel)**. É `HUMAN_ONLY`: o **Lion não vê** o painel (o Painel do gestor também não é consultado pelo Lion).
- Cada bloco exige **também** a permissão do módulo de origem. Sem ela o bloco aparece com 🔒 e o motivo, **sem números**. Na exportação ele sai como "sem permissão". Nas pendências, os módulos sem permissão aparecem só pelo nome ("Sem permissão para ver as pendências de: …").
- **Funcionário restrito às suas unidades** (M07): vê só a frota das suas unidades. Os blocos consolidados do grupo e as pendências não aparecem, e escolher uma unidade que não é dele é recusado.
- **Isolamento:** tudo pela empresa do login (`company_id`). CNPJ ou unidade de outra empresa responde 404.

## Exportação

**⬇️ Excel** (`/api/diretoria/exportar.xlsx`) e **⬇️ CSV** (`/api/diretoria/exportar.csv`), com os mesmos filtros da tela. Colunas: Bloco, Indicador, Atual, Período anterior, Mesmo período do ano anterior e Unidade. Valores em reais (no CSV com vírgula). Só entram os blocos que a pessoa pode ver. Cada exportação fica no `audit_log` (`diretoria.exportado`).

## API

| Rota | O que faz |
|---|---|
| `GET /api/diretoria/meta` | CNPJs, unidades (só as do escopo), quais blocos a pessoa pode ver |
| `GET /api/diretoria/painel?periodo=mes&mes=AAAA-MM` | painel (também `periodo=ano&ano=AAAA` ou `periodo=custom&from=&to=`; `entity_id`, `unit_id`) |
| `GET /api/diretoria/exportar.csv` / `.xlsx` | exportação com os mesmos parâmetros |

Cada bloco devolve `permitido`, `motivo` (quando não pode), `sem_dados` e `nota`, e, quando há números, `atual`, `anterior` e `ano_anterior`.

## Limites conhecidos

- O resumo diário automático no WhatsApp continua sendo o da fiscalização do atendimento (`src/supervisor.js`). O painel só oferece o **📤 Enviar resumo** manual, pelo aparelho de quem está usando.
- A unidade filtra só a frota. Quando cobranças, contas e faturas tiverem unidade no painel, o filtro pode passar a valer para elas também.

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.

## Frota: adiantamento de clientes por unidade (frente 203)

O bloco Frota passa à rentabilidade as unidades de quem pede (restrição, unidade ou regional escolhida) e mostra, na linha de fonte, o adiantamento de clientes dessas unidades (só para quem vê valores). Antes vinha zerado para o restrito. Detalhes: `docs/FRENTE-203.md`, seção 4.
