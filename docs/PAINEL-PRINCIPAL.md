# Painel principal (tela inicial) — frente 130

Ao abrir a SAL, a área central (computador) e o diálogo **☰ Módulos** (celular) mostram, acima dos cartões dos
módulos, um painel feito para **quem está logado**:

1. **Saudação** — "Bom dia/Boa tarde/Boa noite, Nome", a data, a **empresa ativa** (a escolhida no seletor de
   empresa), o CNPJ principal dela e as **unidades** da pessoa. Quem é "restrito às suas unidades" vê a etiqueta
   "só as suas" e os números de frota, financeiro, faturamento e RH só dessas unidades.
2. **Indicadores** (faixa `.ds-kpis`; no celular, uma faixa que rola para o lado). Só aparecem os que a pessoa pode ver:

   | Indicador | Quem vê | De onde vem |
   |---|---|---|
   | Conversas na fila / Minhas conversas | equipe da empresa do atendimento | contadores do próprio rail (respeitam os setores) |
   | Retiradas hoje / Devoluções hoje | `reservas.ver` | pedidos aprovados/aguardando pagamento/confirmados com retirada/devolução hoje (Cuiabá) |
   | Carros disponíveis / Locados / Em manutenção | `frota.ver` | `fleetSummary` (Frota), com escopo de unidade |
   | A receber vencido / Recebido no mês | `financeiro.ver` | `summary` do Financeiro, com escopo de unidade |
   | Faturas emitidas no mês | `faturamento.ver` | `companySummary` do Faturamento, com escopo de unidade |
   | Minhas tarefas atrasadas | todos | tarefas atribuídas à pessoa, em aberto, com prazo vencido |
   | Aprovações aguardando você | quem decide algo em algum módulo | fila única da Governança (`minhasDecisoes`, que já inclui a fila das alçadas) |
   | Documentos a vencer | conforme a fonte | empresas (`empresas.gerenciar`), certidões (`licitacoes.ver`), equipe (`rh.ver`), veículos (`frota.ver`) |

3. **Pendências e aprovações** — lista clicável, mais graves primeiro: cada decisão que espera a pessoa (até 6, com
   "mais N" levando à Governança), atas para dar ciência, ações 5W2H atrasadas, obrigações societárias vencidas (quem
   vê a governança), devoluções atrasadas e documentos de veículos, contas a pagar vencidas, faturas vencidas,
   documentos das empresas, certidões e documentos da equipe a vencer. O clique abre o módulo **e a aba certa**.
4. **Atalhos frequentes** — Nova conversa, Nova cotação/reserva, Novo cliente, Novo lançamento, Nova fatura, Nova
   tarefa, Cadastrar veículo, Solicitações do site — cada um só com a permissão de fazer aquilo (ex.: "Novo
   lançamento" exige `financeiro.editar`) e escondido se o botão do módulo estiver escondido. O atalho abre o módulo,
   a aba e já clica no botão "Novo…" quando existe.

Depois vêm os cartões dos módulos, por grupo (Atendimento, Comercial, Operação, Financeiro, Pessoas, Gestão), como antes.

## Rodada 2 (frente 142)

1. **⚙️ Personalizar** (botão no topo do painel): cada pessoa escolhe **quais indicadores e atalhos** vê e **em que ordem**
   (caixinhas e botões ↑ ↓, toque de 40 px no celular). Vale só para a pessoa, **na empresa ativa** (outra empresa começa no
   padrão). **↺ Restaurar padrão** volta tudo como o sistema mostra. Só aparecem na lista o que as permissões já liberam:
   esconder/ordenar nunca dá acesso a nada. Gravado na tabela `painel_prefs` (migração `142_painel_preferencias`); salvar e
   restaurar ficam na auditoria (`painel.preferencias_salvas` / `painel.preferencias_restauradas`).
2. **Comparação com o período anterior** — só nos indicadores que têm histórico gravado (nada é estimado):

   | Indicador | Série (gráfico) | Comparação |
   |---|---|---|
   | Retiradas hoje / Devoluções hoje | últimos 7 dias | mesmo dia da semana passada |
   | Recebido no mês | últimos 6 meses (mesma regra do resumo do Financeiro: pago no mês, clientes, escopo de unidade) | mês passado **até o mesmo dia** |
   | Faturas emitidas no mês | últimos 6 meses (não canceladas, pela data de emissão, escopo de unidade) | mês passado até o mesmo dia |

   O indicador mostra "▲ 12% vs. mês passado" (verde/vermelho só onde subir é bom; nas reservas, neutro). O cartão
   **Tendência** desenha a série com `dsChart` (public/ds-chart.js), com a tabela dos números para leitores de tela.
   Frota, tarefas e aprovações não têm foto diária gravada: ficam sem comparação.
3. **Agenda do dia** (quem tem `reservas.ver`): retiradas e devoluções de hoje com **hora, cliente, pedido, placa e
   unidade** e a situação (a retirar, retirado, com o cliente, devolvido). A placa vem do que está gravado — a saída da Frota
   ligada ao pedido ou a entrega/retirada da Logística; sem carro ligado aparece "carro a definir". "🚚 no endereço" quando
   a entrega/retirada é no endereço do cliente. O clique abre Comercial › Pedidos já procurando o código. Até 30 por lista.
4. **Filtro por unidade** (aparece para quem tem mais de uma unidade para escolher): frota, financeiro, faturamento, RH,
   reservas e agenda passam a ser só daquela unidade; tarefas, aprovações e documentos não dependem de unidade. A escolha
   fica salva para a pessoa. Restrito escolhe só entre as suas; unidade de outra empresa ou fora do escopo → 404.
   Pedidos de reserva seguem a regra da 138: a unidade do pedido é a informada ou, sem ela, a de retirada; o restrito sem
   filtro vê as suas unidades e os pedidos ainda sem unidade (como na lista de pedidos).
5. **Documentos a vencer** passou a incluir o **SAL DOCS** (`ged.ver`/`ged.gerenciar`): a mesma lista da aba ⏰ Vencimentos
   (alerta de cada documento, confidencialidade respeitada), com a pendência "Documentos da empresa a vencer".
6. **Tempo real**: depois que uma rota de módulo que mexe nos números (reservas, locações, contratos, frota, financeiro,
   caixa, cobrança, faturamento, tarefas, governança, alçadas, SAL DOCS, empresas, RH, licitações, solicitações, logística)
   responde com sucesso, o servidor avisa pelo Socket.io as telas **da mesma empresa** (evento `painel`, sem nenhum dado,
   no máximo a cada 3 s) e a tela à vista busca o resumo de novo — as permissões são aplicadas na busca. Tela escondida
   atualiza ao voltar. Sem socket (licenciado, que não conecta o tempo real do atendimento, ou conexão caída) vale o
   intervalo de 2 minutos; com socket, uma busca de garantia a cada 10 minutos.
7. **Tela da conferência de integridade** — ver docs/SEGURANCA.md §10 (aba 🧪 Integridade no Compliance).

## Frente 166 — busca / ajuda e atalho do e-mail

No topo do painel, o campo de **busca global** (módulos, clientes, fornecedores, placas, contratos, faturas, conversas e
ajuda; também por Ctrl+K / ⌘K) e o atalho **✉️ E-mail** (só com a permissão de E-mail, com os não lidos). Os dois são
blocos do ⚙️ Personalizar (seção "Topo da tela"), visíveis por padrão. Detalhes em docs/BUSCA-GLOBAL.md.

## Regras

- **Só leitura.** O painel não altera nada nos módulos; a única tabela (142) guarda as preferências da pessoa.
- **Sem regra duplicada.** Cada número vem da função de resumo do próprio módulo. As únicas consultas próprias são
  contagens sem regra (reservas com retirada/devolução hoje; tarefas atribuídas a mim).
- **Permissão por bloco.** O que a pessoa não pode ver não vem na resposta (nem a chave). Atendente não recebe
  financeiro nem faturamento.
- **Empresa ativa** (`companyOf(req.user)`, src/core/empresa-ativa.js) e **escopo de unidade** (src/core/escopo.js).
- **Licenciado** com a opção "bloquear módulos fora do plano" ligada: o bloco e os atalhos do módulo fora do plano não
  vêm (mesmo portão das rotas, `guardaLicenciado`).
- **Só pessoas.** O Lion (IA) e automações recebem 403.
- Atualiza ao entrar, ao abrir o diálogo de módulos, ao fechar a janela de um módulo, pelo botão ↻ e a cada 2 minutos
  enquanto a tela inicial está à vista.

## API

`GET /api/painel/resumo[?unidade=ID|todas]` → `{ saudacao, blocos, kpis, pendencias, atalhos, gerado_em, tela, personalizacao, unidades }` (`tela`, 166: `['busca', 'email']` conforme permissão e preferência)

- `personalizacao`: `{ kpis: [{ id, rotulo, icone, visivel }], atalhos: [...], personalizado }` — o catálogo (só o permitido).
- `unidades`: `{ opcoes: [{ id, name, code }] (vazio com uma unidade só), atual }`.
- `kpis[].tendencia` (142): `{ rotulos, serie, anterior, rotulo_anterior, rotulo_curto, formato, periodo, sentido }`.
- `blocos.reservas.agenda` (142): `{ retiradas: [...], retiradas_total, devolucoes: [...], devolucoes_total }`, cada item
  `{ tipo, reserva_id, codigo, status, cliente, placa, hora, no_endereco, unidade: { id, nome, codigo }, situacao }`.
- `GET /api/painel/preferencias` · `PUT /api/painel/preferencias` `{ kpis?: { ordem, ocultos }, atalhos?: { ordem, ocultos }, unidade?: id|null }`
  (ids desconhecidos → 400) · `DELETE /api/painel/preferencias` (restaurar padrão; o filtro de unidade fica).
- `POST /api/painel/integridade-rotulos` `{ itens: [{ key, ids }] }` (`seguranca.ver`) → rótulo legível de cada caso da
  conferência (só da empresa ativa) e onde abrir.

- `blocos`: só as chaves permitidas entre `atendimento`, `reservas`, `frota`, `financeiro`, `faturamento`, `tarefas`,
  `aprovacoes`, `documentos`.
- `kpis[]` / `pendencias[]` / `atalhos[]`: `{ id, rotulo|titulo, valor|n, tipo, nivel, btn, aba, acao }` — `btn` é o
  botão original do módulo no rail; `aba` e `acao`, seletores da aba e do botão "Novo…".

## Arquivos

- `src/painel-exec.js` — `resumoPainel(cid, actor)` e a rota.
- `public/painel-exec.js` — a tela (gancho mínimo em `public/menu-modulos.js`: o espaço `.pe-slot`).
- `public/css/painel.css` — estilo próprio (sobre as classes `.ds-*` de docs/UX-PADRAO.md).
- `test/frente130-painel.test.js` — permissões, isolamento entre empresas, escopo de unidade, aprovações, plano do
  licenciado e Lion.
- 142: `public/painel-integridade.js` (aba 🧪 Integridade), `test/frente142-painel.test.js` (preferências por pessoa e
  empresa, ids inválidos, comparação = mesma regra do número de hoje, agenda e escopo, filtro de unidade e 404,
  SAL DOCS, rótulos só com `seguranca.ver` e só da empresa, tempo real só para a mesma empresa e sem dados, Lion 403).
  Ganchos: uma linha em `src/lion/index.js` (migração), três em `src/server.js` (middleware, socket, cache-busting);
  `INVOICE_UNIT_SQL` exportado em `src/faturamento.js`.
