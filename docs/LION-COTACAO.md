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
