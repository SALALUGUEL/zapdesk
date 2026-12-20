# Tarefas e setores

O botão **📋 Tarefas** no menu lateral junta as tarefas internas da equipe: o que fazer, de quem é, de qual setor e até quando.

## Como usar
- **➕ Nova tarefa:** título, detalhes, responsável (vem preenchido com você), setor, prazo, prioridade (baixa, normal, alta, urgente) e um vínculo opcional: cliente, placa, contrato, reserva, solicitação do site, licitação ou outro.
- **Situações:** A fazer → Em andamento → Aguardando terceiros → Concluída (ou Cancelada). O botão ✅ Concluir fecha a tarefa.
- **Comentários e histórico:** cada mudança (responsável, prazo, situação, prioridade, setor) fica registrada com nome e horário. Os comentários também.
- **Cartões:** minhas em aberto, minhas para hoje, minhas atrasadas, atrasadas (todas as que vejo), sem responsável. O número vermelho no botão é a soma de "para hoje" e "atrasadas" das suas tarefas.
- **Filtros:** minhas, do meu setor, que eu criei, todas as que posso ver; situação; setor; busca por título, descrição ou referência (ex.: placa).

## Tarefas que se repetem
- No campo **Repetir**: todo dia, toda semana, a cada 15 dias, todo mês ou todo ano. Exige um prazo.
- Ao concluir, o sistema cria a próxima com o mesmo responsável, setor e vínculo, e o prazo seguinte (mês curto: último dia do mês).
- Se a tarefa estava atrasada, a próxima pula para o primeiro prazo futuro.
- Reabrir e concluir de novo não duplica a próxima.

## Checklist
- Itens dentro da tarefa: quem marca fica registrado, com nome e horário, no histórico.
- A lista mostra o progresso (☑ 1/3).
- Numa tarefa que se repete, o checklist é copiado, desmarcado, para a próxima.

## Anexos
- PDF ou imagem, até 10 MB cada, no máximo 20 por tarefa.
- Ficam cifrados no servidor e entram no backup do Dropbox (pasta `tarefas`).
- Só quem pode ver a tarefa consegue abrir o anexo.

## Atalhos e painel
- O botão **📋 Criar tarefa** aparece no veículo (Frota), na ficha do cliente (Clientes) e no contrato (Comercial). Ele abre uma tarefa nova já ligada à placa, ao cliente ou ao contrato.
- O **Painel do gestor** mostra as tarefas em aberto, as atrasadas, as sem responsável e as concluídas no período.

## Quem vê e quem altera
- O **administrador** vê todas.
- Os demais veem as tarefas que criaram, as atribuídas a eles, as dos **seus setores** (Ajustes › Usuários › setores) e as sem setor.
- **Alteram:** quem criou, o responsável, alguém do setor da tarefa ou o administrador. Os outros podem só ver e comentar.
- O Lion (IA) não cria nem altera tarefas.

## Avisos
Avisos no navegador ou celular (é preciso ativar em 🔔 Avisos):
- O responsável é avisado quando recebe uma tarefa.
- Quem criou é avisado quando ela é concluída.
- Os envolvidos são avisados a cada comentário.

Aviso por **WhatsApp** quando a tarefa é atribuída: vale para quem tem cadastro no 👥 RH com WhatsApp e usuário do sistema ligado. Fica **desligado por padrão** e só o administrador liga. Detalhes em docs/RH.md.

## API (`/api/tarefas`)
- `GET /meta`
- `GET /resumo`
- `GET /?scope=minhas|setor|criadas|todas&status=abertas|atrasadas|<situação>|&q=&department_id=&link_type=&link_ref=`
- `POST /`
- `GET /:id`
- `PUT /:id`
- `POST /:id/comentarios`
- `POST /:id/anexos` (campo `file`)
- `GET /:id/anexos/:fileId`
- `POST /:id/checklist` `{text}`
- `PUT /:id/checklist/:itemId` `{done}`
- `DELETE /:id/checklist/:itemId`

Banco: tabelas `tasks`, `task_comments` (migração 039) e `task_files`, mais as colunas `recurrence` e `parent_id` (migração 040) e `task_checklist` (migração 041).

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.
