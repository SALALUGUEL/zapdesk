# 🤖 LION FLOW — editor do robô de atendimento

Abrir: **Ajustes › Robô › "Abrir o editor LION FLOW"** (no celular: ☰ Mais › Robô). Só administradores.

## Como funciona
- O editor mostra o robô como **blocos ligados por setas**. Arraste os blocos para organizar; clique em um bloco para editar no painel da direita.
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
- **Salvar rascunho** confere o fluxo: **erros** (opção sem destino, número repetido, laço sem fim, setor apagado...) impedem publicar; **avisos** só alertam.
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
- 3 respostas inválidas num menu → fila geral.
- Canais: hoje só WhatsApp; a estrutura já separa um fluxo por canal para os próximos conectores.
