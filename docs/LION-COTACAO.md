# 🦁 Lion — cotação automática no WhatsApp

## Como ligar
Comercial › Tabela de preços › **Configurações** › "Lion — cotação automática" (só administrador):
1. A chave da IA precisa estar configurada (Ajustes › IA).
2. Escolha o **setor** do menu em que o Lion atende (normalmente "1 - Comercial").
3. Escolha a **quilometragem padrão** das cotações.
4. Marque **Ligar o Lion** e salve.

Vem **desligado**. Desligando, o atendimento volta a ser exatamente como antes.

## O que o cliente vê
1. Escolhe o setor no menu → o Lion se apresenta e pede as datas de retirada e devolução.
2. O cliente escreve do jeito dele ("quero de sexta até terça", "10/01 às 9h até dia 15") → o Lion pergunta o que faltar.
3. O Lion mostra **uma opção por categoria** (o carro mais barato de cada uma), com o **total da sua tabela**. Só aparecem as categorias com carro livre no período.
4. O cliente responde o número → o Lion mostra o resumo (locação, km, desconto, proteção, total) e pergunta se pode enviar.
   O cliente pode pedir para mudar km (100, 300, 1.000 ou livre), proteção, carro ou datas.
5. Cliente responde **SIM** → o Lion cria o **pedido de reserva** (origem "Lion"), liga ao cliente no CRM e avisa que a equipe vai confirmar. Antes de criar, confere de novo o preço e a disponibilidade. Se o preço mudou, avisa e pede outro SIM; se a categoria ficou sem carro, mostra as opções de novo. Um SIM gera um único pedido, mesmo com mensagens repetidas.
   A conversa volta para a **fila do setor**, com nota interna do pedido criado.

## Regras de segurança
- **Preço vem só da tabela.** A IA apenas entende o que o cliente pediu (datas, opção, km, proteção). Todos os textos com valores são montados pelo sistema.
- O pedido fica **aguardando aprovação** de um funcionário. O Lion **não confirma reserva, não aprova, não altera proposta aprovada e não libera pagamento** (bloqueado também nas permissões). A vaga só é reservada quando um funcionário aprova o pedido.
- **ATENDENTE**, pedido de falar com pessoa, reclamação, assunto fora de cotação, período acima de 90 dias, mais de 14 mensagens, erro da IA ou falta de preço cadastrado → passa para a equipe.
- Atendente **respondeu ou assumiu** a conversa → o Lion para na hora, sem falar nada.
- Áudio/foto → o Lion pede para escrever.
- Enquanto o Lion conversa, a conversa fica fora da Fila (aparece em "Todas") e **não dispara alerta de espera**. Ao passar para a equipe, entra na Fila com o aviso normal.
- Se o envio pelo WhatsApp falhar, a conversa volta para a fila (não fica presa).
- Horário não informado: o Lion considera 10h e avisa o cliente.

## Custo
Cada mensagem do cliente durante a cotação faz uma chamada curta à IA (respostas "1", "2"... e "SIM" não chamam a IA).

## Assunto de outro setor: coleta e encaminhamento (132)
Durante a conversa com o Lion (WhatsApp ou chat do site), se o cliente pedir uma pessoa ou falar de outro assunto
(a IA marca "quer atendente"), o Lion descobre o setor — **financeiro** (boleto, 2ª via, pagamento, cobrança),
**frota/assistência** (pane, pneu, acidente, chave), **jurídico** (notificação, processo) ou **comercial** — e pede só
os dados mínimos que ainda faltam (financeiro: nome, CPF/CNPJ e assunto; frota: placa, onde está e o que aconteceu;
jurídico: nome, CPF/CNPJ e assunto; comercial: nome e assunto). Até 3 perguntas; depois encaminha com o que tiver.

Ao encaminhar:
1. A conversa vai para a **fila do setor que já existe** (Ajustes › Setores e robô), escolhido pelo nome do setor
   ou pelo setor escolhido em **Ajustes › Atendimento e canais › 🦁 Lion** (ajuste `lion_setor_<setor>`, 140).
2. Se o setor tiver **prefixo de protocolo** (Ajustes › Setores e robô), sai um protocolo (ex.: FIN-000001) que o cliente recebe.
3. Uma **nota interna** mostra os dados informados (para conferir), o **resumo da conversa** feito pela IA (140; sem
   resumo se a IA falhar) e lembra que o Lion não resolveu nada.
4. Fica registrado em `lion_routings`, no histórico do Lion (`lion_assist_log`, com o CPF mascarado) e na auditoria
   (`lion.encaminhou`, sem dados pessoais).

O Lion **não** informa saldo, não negocia, não promete estorno, não emite 2ª via e não abre chamado de assistência:
só coleta e encaminha. "ATENDENTE" continua passando na hora, sem IA. Se a classificação falhar, vale o comportamento
antigo (fila do setor do Lion). Detalhes do painel interno: LION-ASSISTENTE.md.

## Perguntas frequentes da empresa (140)
Durante a cotação, uma pergunta geral do cliente ("vocês entregam no aeroporto?", "quais documentos preciso?") pode ser
respondida pela FAQ da empresa: só perguntas **ativas** (revisadas por uma pessoa), com a resposta cadastrada enviada
como está, começando por "ℹ️ Informação da empresa". Nunca para preço (vem da tabela) nem para dados pessoais ou
financeiros do cliente (esses vão para o setor). Detalhes: LION-ASSISTENTE.md, seção 140.

## Foto do modelo (148)
- Em **Comercial › Tabela de preços › Veículos › Editar**, o campo **Foto do modelo** recebe o arquivo (JPG, PNG ou WEBP até
  5 MB; o tipo é conferido pelo conteúdo). A foto vai junto ao salvar, fica **cifrada** em `DATA_DIR/modelos-fotos` (mesmas funções
  da foto do carro da frota, frente 141) e entra no backup dos arquivos. Trocar não apaga o arquivo anterior; "Remover foto
  enviada" só desliga. Só quem tem `precos.gerenciar` (pessoa, nunca o Lion) envia ou remove; quem vê o catálogo vê a foto.
- Modelos que já tinham **endereço de imagem** (https://…) continuam mostrando essa foto até receberem um arquivo — a foto enviada
  tem prioridade. Na lista aparece "· foto por endereço" para esses modelos; o campo do endereço só aparece na edição deles.
  A API aceita endereço novo só se começar com `https://`.
- A cotação (`vehicle.photo`) e o catálogo (`photo_url`) trazem a foto enviada (`/api/lion/models/:id/foto?v=…`) ou, sem ela, o
  endereço antigo. Código: `src/lion/modelo-foto.js` (migração `148_modelo_foto`). CSP do painel: docs/SEGURANCA.md.
