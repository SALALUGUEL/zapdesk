# 🦁 Lion — assistente interno da equipe (132)

O Lion também atende a equipe dentro do ZapDesk/SAL: explica telas e processos, mostra números que a pessoa pode
ver e lista o que precisa de atenção. **Ele só orienta e consulta.** Nunca aprova nem executa operações
financeiras, contratuais, fiscais, contábeis ou jurídicas.

Código: `src/lion/assistente.js` (rotas `/api/lion/assistente/*`), `src/lion/setores.js` (encaminhamento e
migração `132_lion_assistente`), `public/lion-assistente.js`, `public/css/lion.css`. Testes:
`test/lion-assistente.test.js`, `test/lion-encaminhamento.test.js`.

## Como abrir
1. **Barra de cima › 🦁 Lion** — abre na "Visão geral" (ou em "Atendimento", se há conversa aberta). O número no
   botão é a quantidade de avisos urgentes.
2. **Botão 🦁 Lion no cabeçalho de um módulo** (Frota, Financeiro, Comercial…) — o Lion recebe o **módulo** e a
   **aba** abertos (ex.: "Frota › Veículos"; aba Ordens de serviço → módulo Manutenção; aba Contratos → Contratos).

No painel aparecem a **empresa ativa**, a **pessoa** e o **módulo/aba**, com o selo "sem permissão" ou "só pessoas"
quando for o caso. Abas:
- **💬 Conversa** — sugestões rápidas do módulo (somem depois da primeira pergunta), estado "O Lion está
  pensando…" e erros claros com **Tentar de novo**. A conversa fica guardada por módulo enquanto a página estiver aberta.
- **🔔 Avisos** — contas feitas pelo sistema, só leitura (ver abaixo), com botão **Abrir** para o módulo.
- **🕘 Histórico** — as perguntas da própria pessoa. Administrador (ou "Segurança: ver") marca **Toda a atividade do
  Lion na empresa** (painel, WhatsApp, chat do site e encaminhamentos). O administrador também liga/desliga o
  assistente na empresa.

Celular: o painel ocupa a tela inteira; toques com pelo menos 40 px. Modo escuro: usa os tokens do `ds.css`.

## O que o Lion recebe (contexto por módulo)
- Só o que **a pessoa** pode ver: módulo sem permissão → o Lion não recebe nenhum dado dele e diz que é preciso pedir
  a permissão ao administrador. Unidades: o funcionário restrito vê só as contas das suas unidades.
- **Módulos só de pessoas** (permissão de leitura em `HUMAN_ONLY`: Financeiro, Faturamento, Contabilidade, Fiscal,
  Jurídico, RH, Manutenção/OS, Sinistros, Compras/estoque, Orçamento, Licitações, Compliance, Patrimônio, Governança):
  a IA **não recebe dados**, nem para quem tem a permissão; o Lion explica onde a pessoa vê na tela. Isso segue a regra
  já registrada em RESUMO-PARA-IA ("o Lion nunca vê…").
- Nos demais (Comercial, CRM, Contratos, Frota, Solicitações, Tarefas, Qualidade, Marketing) a IA recebe **só
  contagens** (ex.: `revisoes: 4`, `pedidos_aguardando_decisao: 2`), nunca nomes, documentos ou valores de clientes.
- Nada de outra empresa: tudo sai da empresa ativa (`companyOf(req.user)`).

## Avisos operacionais (só leitura)
Calculados pelo servidor com as permissões da pessoa — **não passam pela IA**:

| Aviso | Permissão |
|---|---|
| Carros com revisão vencida / chegando, documento de carro vencido, devolução atrasada, multas com prazo de indicação | frota.ver |
| Pedidos de reserva aguardando decisão, retiradas confirmadas hoje | reservas.ver |
| Documentos de cliente para conferir | docs.ver |
| Contratos vencidos sem renovação / vencendo em 15 dias | contratos.ver |
| Solicitações do site atrasadas / sem resposta | solicitacoes.ver |
| Tarefas da própria pessoa atrasadas | todos |
| Cobranças que vencem hoje / vencidas em aberto | financeiro.ver (só pessoas) |
| OS aguardando aprovação / atrasadas | manutencao.ver (só pessoas) |
| Apólices vencidas / vencendo | sinistros.ver (só pessoas) |
| Itens abaixo do estoque mínimo | estoque.ver (só pessoas) |
| Compras aguardando aprovação | compras.aprovar (só pessoas) |
| Prazos jurídicos vencidos / em 7 dias | juridico.ver (só pessoas) |

## Regra absoluta: só pessoas aprovam e executam
- O Lion **não tem ferramentas**: a IA só devolve texto. Nenhuma rota do assistente altera dados de negócio.
- Pedido para o Lion executar ("aprove", "pague", "dê baixa", "emita", "cancele", "lance", "confira", "transfira",
  "estorne", "feche o mês"…) recebe **recusa na hora, sem chamar a IA**, registrada como `bloqueado`
  (`lion.assistente.recusa` na auditoria). "Como faço para aprovar?" é pergunta e é respondida.
- As rotas exigem uma **pessoa logada**; o ator Lion não tem nenhuma permissão de `HUMAN_ONLY` (testado).

## Rastreabilidade
Cada ação fica em `lion_assist_log`: empresa, quem pediu (`user_id`; vazio no atendimento ao cliente), canal
(`painel`, `whatsapp`, `site`), tipo (`pergunta`, `recusa`, `encaminhamento`), módulo, aba, pergunta (até 500
caracteres), resposta (até 2.000), situação (`ok`, `bloqueado`, `erro`, `sem_ia`) e hora. Perguntas e recusas também
vão para a auditoria (`lion.assistente.pergunta` / `.recusa`, com módulo e situação); encaminhamentos como
`lion.encaminhou` (sem dados pessoais).

## Limites e custos
- Até 20 perguntas por pessoa a cada 5 minutos (`LIMITE_PERGUNTAS`); cada pergunta é uma chamada curta à IA
  (modelo escolhido em Ajustes › IA e geral).
- Sem a chave da IA, o painel avisa e os avisos continuam funcionando.

## Atendimento ao cliente: coleta e encaminhamento
Ver LION-COTACAO.md, seção "Assunto de outro setor".

## 140 — Lion r2: gestão do Lion pela empresa
Código: `src/lion/gestao.js` (migração `140_lion_gestao`, rotas `/api/lion/gestao/*`), `public/lion-gestao.js`,
estilos em `public/css/lion.css`. Testes: `test/lion-gestao.test.js`.

### Setor de cada assunto (Ajustes › Atendimento e canais › 🦁 Lion) — só administrador
Para cada assunto que o Lion encaminha (Financeiro, Frota / Assistência, Comercial, Jurídico), o administrador escolhe
o setor que recebe a conversa (setores de Ajustes › Setores e robô) ou deixa **Automático** (primeiro setor ativo com o
nome parecido). A coluna "Vai para agora" mostra para onde a conversa iria hoje; se o setor escolhido for desativado,
vale o automático (aviso na tela). Grava o ajuste `lion_setor_<assunto>` da empresa e a auditoria `lion.setor.config`
(de → para). Rotas: `GET /setores`, `PUT /setores/:assunto` (403 para quem não é administrador).

### Perguntas frequentes da empresa (FAQ) — permissão "Lion: perguntas frequentes" (`lion.faq`, só pessoas)
- Cadastro por empresa: pergunta (como o cliente escreveria) e resposta. Tudo que é cadastrado ou **alterado** fica
  **Aguardando revisão** e o Lion não usa.
- **Quem revisa é o dono** (decisão de 20/12/2026, P-58): cadastrar e alterar é a permissão `lion.faq`; revisar e ativar é a
  permissão própria `lion.faq.revisar`, que só o administrador (dono) tem por padrão. Quem só cadastra vê "Aguardando revisão do dono".
  Desativar uma resposta continua com quem tem `lion.faq` (para tirar do ar rápido uma resposta errada).
- **Revisão humana obrigatória**: "✅ Revisar e ativar" mostra o texto e pede a confirmação "Conferi que a resposta está
  correta, é informação da empresa e não tem dados pessoais nem financeiros de clientes". Grava quem revisou e quando.
  Desativar mantém a pergunta guardada (volta só com nova revisão). Nada é apagado.
- Auditoria por pergunta (🕘 Histórico): `lion.faq.criada`, `.alterada`, `.revisada`, `.desativada`, sempre com a pessoa.
- O cadastro recusa CPF, número longo (cartão/documento) e senha no texto.
- `lion.faq` está em `HUMAN_ONLY`: o ator Lion nunca cadastra, revisa nem ativa.

**Como o Lion usa (WhatsApp e chat do site, durante a cotação):**
1. Só quando a mensagem é uma pergunta geral: **não** é pedido de preço/cotação (preço só pela tabela) e **não** fala dos
   dados pessoais ou financeiros do próprio cliente (CPF/CNPJ, boleto, 2ª via, saldo, estorno, reembolso, "minha
   reserva", "meu pagamento", números longos…). Esses seguem o fluxo normal (cotação ou encaminhamento ao setor).
2. A IA recebe **só as perguntas ativas da empresa** (nunca as respostas) e devolve o número da que serve, ou nenhuma.
   O servidor confere se o número está entre as ativas da empresa.
3. O Lion envia a **resposta cadastrada, como está**, começando por "ℹ️ *Informação da empresa:*", e retoma a cotação
   de onde parou. Registro em `lion_assist_log` (tipo `faq`, canal, id da pergunta) e contador de uso.
4. Se a IA falhar ou nada servir, segue o fluxo de sempre.

### Resumo da conversa no encaminhamento
Ao encaminhar ao setor, o Lion pede à IA um resumo da conversa (`ai.summarize`, limite de 15 s) e o anexa à nota
interna ("📝 Resumo da conversa (feito pela IA, conferir na conversa)") e a `lion_routings.summary`. Se a IA falhar ou
demorar, encaminha sem resumo.

### Feedback 👍/👎 (painel interno)
Cada resposta da IA no painel do Lion tem 👍 e 👎 (clicar de novo tira a avaliação). Só a própria pessoa avalia as suas
respostas; recusas não são avaliadas. Grava `lion_assist_log.feedback` (1/−1) e a auditoria `lion.assistente.feedback`.
A avaliação aparece no 🕘 Histórico e nos indicadores.

### Indicadores do Lion (Orçamento e BI › 🦁 Lion) — "Relatórios: ver" ou administrador
Período (padrão: mês atual). Só contagens da empresa ativa:
- **Cotações e conversão**: conversas que receberam cotação (registro `cotacao` a cada cotação enviada), pedidos
  criados pelo Lion (`reservation_requests.origin = 'lion'`), conversão (pedidos ÷ conversas cotadas), confirmados e
  perdidos; gráfico por dia.
- **Encaminhamentos por setor** (com resumo / para a fila geral), **recusas** por módulo,
  **perguntas internas** (respondidas, erros, sem IA, pessoas, 👍/👎, % de aprovação, por módulo) e
  **FAQ** (respostas enviadas, mais usadas, ativas e aguardando revisão).
Gráficos com `ds-chart` (tabela acessível junto). Rota: `GET /api/lion/gestao/indicadores?de=AAAA-MM-DD&ate=AAAA-MM-DD`.
