# 🤖 LION FLOW — editor do robô de atendimento

Abrir: **Ajustes › Robô › "Abrir o editor LION FLOW"** (no celular: ☰ Mais › Robô). Só administradores.

## Como usar o editor
- **Tela:** arraste o fundo para mover; zoom com a pinça (celular), Ctrl + roda do mouse ou os botões − / + (canto da tela). ⊡ ajusta o fluxo inteiro à tela, ◎ centraliza, ☰ mostra a lista de blocos (com busca) e ⤢ deixa a tela cheia.
- **Blocos:** cada saída aparece numa linha própria do bloco (no menu, uma linha por opção), com um ponto ● à direita. Arraste o bloco pelo título para mover.
- **Ligar:** arraste o ponto ● de uma saída até o bloco de destino — ou toque no ponto e depois no bloco (bom para o celular). Soltando no vazio, o editor oferece criar um bloco novo já ligado. Ligações que travariam o robô (resposta ligada nela mesma, laço sem menu/pergunta) são recusadas na hora.
- **Ligações para trás** (ex.: "0 · Voltar ao menu principal") aparecem como uma etiqueta "↩ Menu principal" em vez de uma linha atravessando o fluxo; tocando nela a linha completa aparece.
- **Selecionar uma ligação:** toque/clique na linha ou etiqueta → o painel mostra de onde vem, para onde vai, permite trocar o destino ou **✂ Remover ligação**.
- **Painel de propriedades:** no computador fica à direita; no celular é uma **gaveta** que sobe de baixo (toque no bloco → resumo; ✏️ Editar → abre). Mostra tipo, nome, mensagem, opções, destinos, setor, problemas do bloco, ligações que saem e que chegam e a identificação do bloco.
- **Desfazer/refazer:** ↶ ↷ (Ctrl+Z / Ctrl+Y). Ctrl+S salva; Delete exclui o bloco ou a ligação selecionada; Ctrl+D duplica.
- **Indicador de salvamento:** "● Não salvo" / "✓ Salvo hh:mm". Fechar ou recarregar com alterações pendentes pede confirmação, e uma cópia de segurança fica no aparelho: ao abrir o editor de novo, ele oferece **recuperar** as alterações.
- **Conferência ao vivo:** a faixa abaixo da barra mostra erros e avisos enquanto você edita (mesmas regras da publicação); tocando num item, o editor vai até o bloco. Blocos com problema ficam com um "!" vermelho (erro) ou amarelo (aviso).
- **🧹 Organizar** (no menu ⋯) reposiciona todos os blocos em colunas (↶ desfaz).
- **Linhas que contornam os blocos:** as ligações seguem em ângulo reto e dão a volta nos blocos; nenhuma linha passa por dentro de um bloco. Quando não existe caminho livre, a ligação aparece tracejada em vermelho (ela continua existindo e o robô a usa).
- **Submenus recolhíveis:** um bloco que leva a outros blocos exclusivos (um submenu) tem o botão **▾ Recolher** acima do canto direito. Recolhido, ele mostra "▸ N blocos escondidos" e esconde só os blocos que apenas ele leva; blocos que outros caminhos também usam continuam visíveis. Toque em **▸ Expandir** (ou na linha de resumo) para abrir. Selecionar um bloco escondido, pela lista ou por uma ligação, abre o submenu dele. No menu ⋯: **Recolher submenus** e **Expandir tudo**. Ao abrir um submenu, os blocos de baixo na mesma coluna descem para dar lugar.
- **Mapa do fluxo:** miniatura no canto da tela, com todos os blocos e a parte que você está vendo. Toque ou arraste no mapa para ir até lá. No celular ele começa oculto; ⋯ › **Mostrar mapa** / **Ocultar mapa** muda, e a escolha fica salva neste aparelho.

## Como funciona
- Tipos de bloco:
  | Bloco | O que faz |
  |---|---|
  | ☰ **Menu** | Mensagem com opções numeradas; cada opção leva a outro bloco (submenus) |
  | ❓ **Pergunta** | Pergunta e guarda a resposta na ficha (nome, e-mail, CPF/CNPJ, empresa ou observações). CPF/CNPJ e e-mail são conferidos |
  | 💬 **Resposta automática** | Envia um texto e segue para o próximo bloco (sem próximo = fila geral) |
  | 📥 **Setor** | Encaminha para a fila do setor (ou fila geral), com mensagem própria ou a padrão |
  | 🦁 **Lion** | Chama o Lion para a cotação; se o Lion estiver desligado, vai para a fila do setor |
  | 🔀 **Condição** | Ramifica por **horário de atendimento** ou **almoço** (usa os horários de Ajustes › Robô) |
- **Modelos:** "Menu atual" (igual ao menu de setores de hoje) e "Menu padrão LION" (7 departamentos com subdivisões; sem agendamento; "Solicitar cotação" vai para o Lion). Departamentos que não existem como setor ficam ligados à fila geral, com aviso.
- **Salvar rascunho** grava e confere o fluxo: **erros** (opção sem destino, número repetido, laço sem fim, setor apagado...) impedem publicar; **avisos** só alertam.
- **▶ Testar:** conversa simulada com o **mesmo motor** do WhatsApp (pode simular fora do horário e almoço). Nada é enviado.
- **🚀 Publicar:** o robô passa a usar o fluxo para quem começar uma conversa. Cada publicação vira uma **versão** (🕘 Versões › Restaurar no rascunho).
- **Voltar ao menu clássico:** desliga o fluxo; o menu de setores de antes volta a valer. Nada é apagado.
- **Estatísticas:** cada bloco mostra 👣 quantas vezes foi visitado nos últimos 30 dias.
- O caminho escolhido pelo cliente aparece como nota interna na conversa ("Robô: Financeiro › Segunda via de boleto").

## Regras mantidas
- Nada muda até o administrador **publicar**. O menu clássico continua sendo o padrão.
- A chave "Menu de setores" em Ajustes › Robô continua valendo: desligada, nem o menu clássico nem o fluxo aparecem.
- Mensagens de fora do horário, almoço, encerramento e pesquisa de satisfação continuam como estão.
- Se um atendente responder, o robô para.
- O robô segue sempre a **versão publicada**: se uma nova versão for publicada enquanto um cliente está no meio do menu, a próxima mensagem dele recomeça pela versão nova (nunca mistura versões). Se o fluxo for publicado com um cliente aguardando no menu clássico, ele passa a ser atendido pelo fluxo.
- 3 respostas inválidas num menu → fila geral.
- Canais: hoje só WhatsApp; a estrutura já separa um fluxo por canal para os próximos conectores.
- Recolher um submenu é só visual: nenhum bloco ou ligação é apagado, e o robô continua usando todos eles.
