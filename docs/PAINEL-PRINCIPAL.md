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

## Regras

- **Só leitura.** O painel não altera nada; não há migração nem tabela nova.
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

`GET /api/painel/resumo` → `{ saudacao, blocos, kpis, pendencias, atalhos, gerado_em }`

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
