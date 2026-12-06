# 🤖 LION FLOW — editor do robô de atendimento

Abrir: **Ajustes › Setores e robô › "🤖 Abrir o editor LION FLOW"**, ou no celular **☰ Mais › 🤖 Robô (LION FLOW)**. Só administradores.

## Como usar o editor
O robô aparece como uma lista de cima para baixo. Cada bloco vem seguido das suas opções, e cada opção mostra para qual bloco leva. Não há tela de desenho para arrastar.

- **Partes:** no computador, a lista de blocos fica à esquerda, o formulário do bloco à direita e a conversa de teste embaixo. No celular são três abas: **📋 Blocos**, **✏️ Editar** e **▶ Testar**.
- **Lista:** o primeiro bloco do robô tem o selo **início**. Cada linha mostra o tipo (ou o número de opções) e **👣**, as visitas dos últimos 30 dias. Um **!** vermelho (erro) ou amarelo (aviso) marca o bloco com problema. Ligação sem destino aparece como "sem destino: escolha para onde continua". Blocos que nenhum caminho alcança ficam no grupo "Blocos que o robô não alcança".
- **Editar:** toque no bloco na lista. O formulário mostra o nome (só para você ver), o tipo, os textos e, conforme o tipo, as opções, os destinos, o setor e a lista **Chegam aqui** (quais blocos levam até ele). Cada mudança aparece na lista na hora.
- **Destinos:** cada opção de menu, o "depois" de uma pergunta ou mensagem e o SIM/NÃO de uma condição escolhem o bloco numa lista. "— fila geral (sem próximo bloco)" encerra a conversa no setor geral.
- **Opções do menu:** número, texto e destino. **➕ Adicionar opção** usa o próximo número livre.
- **Apagar bloco:** avisa quantas ligações apontam para ele. Essas ligações ficam sem destino até você escolher outro.
- **Primeiro bloco:** **⭐ Usar como primeiro bloco** define por onde a conversa começa.
- **Salvar:** **💾 Salvar** (ou Ctrl+S, com o editor aberto) grava o rascunho. Salvar não coloca nada no ar.
- **Conferência ao vivo:** a faixa "⚠ N aviso(s) — toque para ver" lista erros e avisos enquanto você edita, com as mesmas regras da publicação. Tocando num item, o editor abre o bloco.
- **Modelos:** **📄 Modelo pronto…** (Menu atual (setores) ou Modelo LION (7 áreas)) substitui o **rascunho**, depois de confirmar. Nada muda no ar até você publicar.
- **Versões:** **🕘 Versões** lista as versões publicadas e copia uma delas para o rascunho.
- **Publicar:** **🚀 Publicar** salva o que estiver pendente, pede uma nota (opcional; Cancelar desiste) e coloca o rascunho no ar. Com erros, a publicação é recusada, o motivo aparece e a lista de problemas abre.
- **Voltar ao menu clássico:** o botão aparece quando há fluxo no ar. O menu de setores volta a valer, e nada é apagado.
- **Alterações não salvas:** o topo mostra "● Alterações não salvas". Ao sair com alterações pendentes, o editor avisa. Uma cópia fica neste aparelho e, ao abrir o editor de novo, ele oferece recuperá-la.
- **Não há desfazer.** Para voltar ao que já estava no ar, copie a versão em 🕘 Versões para o rascunho e publique de novo.
- **▶ Testar a conversa:** mostra o que o robô responde no WhatsApp, com o mesmo motor. Marque **Fora do horário** ou **Horário de almoço** para simular esses casos. **↻ Começar de novo** recomeça a conversa. Em perguntas, mostra o que seria guardado na ficha. Nada é enviado.

## Como funciona
- Tipos de bloco:
  | Bloco | O que faz |
  |---|---|
  | ☰ **Menu** | Mensagem com opções numeradas; cada opção leva a outro bloco (submenus) |
  | ❓ **Pergunta** | Pergunta e guarda a resposta na ficha (nome, e-mail, CPF/CNPJ, empresa ou observações). CPF/CNPJ e e-mail são conferidos |
  | 💬 **Resposta automática** | Envia um texto e segue para o próximo bloco (sem próximo = fila geral) |
  | 📥 **Setor** | Encaminha para a fila do setor (ou fila geral), com mensagem própria ou a padrão |
  | 🦁 **Lion** | Chama o Lion para a cotação; se o Lion estiver desligado, vai para a fila do setor |
  | 🔀 **Condição** | Ramifica por **horário de atendimento** ou **almoço** (usa os horários de Ajustes › Setores e robô) |
- **Modelos:** "Menu atual (setores)" (igual ao menu de setores de hoje) e "Modelo LION (7 áreas)" (7 departamentos com subdivisões; sem agendamento; "Solicitar cotação" vai para o Lion). Departamentos que não existem como setor ficam ligados à fila geral, com aviso.
- **Salvar** grava e confere o fluxo: **erros** (opção sem destino, número repetido, laço sem fim, setor apagado...) impedem publicar; **avisos** só alertam.
- **▶ Testar:** conversa simulada com o **mesmo motor** do WhatsApp (pode simular fora do horário e almoço). Nada é enviado.
- **🚀 Publicar:** o robô passa a usar o fluxo para quem começar uma conversa. Cada publicação vira uma **versão** (🕘 Versões › Copiar para o rascunho).
- **Voltar ao menu clássico:** desliga o fluxo; o menu de setores de antes volta a valer. Nada é apagado.
- **Estatísticas:** cada bloco mostra 👣 quantas vezes foi visitado nos últimos 30 dias.
- O caminho escolhido pelo cliente aparece como nota interna na conversa ("Robô: Financeiro › Segunda via de boleto").

## Regras mantidas
- Nada muda até o administrador **publicar**. O menu clássico continua sendo o padrão.
- A chave "Menu de setores" em Ajustes › Setores e robô continua valendo: desligada, nem o menu clássico nem o fluxo aparecem.
- Mensagens de fora do horário, almoço, encerramento e pesquisa de satisfação continuam como estão.
- Se um atendente responder, o robô para.
- O robô segue sempre a **versão publicada**: se uma nova versão for publicada enquanto um cliente está no meio do menu, a próxima mensagem dele recomeça pela versão nova (nunca mistura versões). Se o fluxo for publicado com um cliente aguardando no menu clássico, ele passa a ser atendido pelo fluxo.
- 3 respostas inválidas num menu → fila geral.
- Canais: hoje só WhatsApp; a estrutura já separa um fluxo por canal para os próximos conectores.
- Os campos `x`, `y` e `collapsed` de fluxos antigos (posição e submenus recolhidos do editor de tela, que saiu) são mantidos ao salvar, mas nenhum deles afeta o robô.
