# Tarefas e setores

O botão **📋 Tarefas** no menu lateral junta as tarefas internas da equipe: o que fazer, de quem é, de qual setor e até quando.

## Como usar
- **➕ Nova tarefa:** título, detalhes, responsável (vem preenchido com você), setor, prazo, prioridade (baixa, normal, alta, urgente) e um vínculo opcional: cliente, placa, contrato, reserva, solicitação do site, licitação ou outro.
- **Situações:** A fazer → Em andamento → Aguardando terceiros → Concluída (ou Cancelada). O botão ✅ Concluir fecha a tarefa.
- **Comentários e histórico:** cada mudança (responsável, prazo, situação, prioridade, setor) fica registrada com nome e horário. Os comentários também.
- **Cartões:** minhas em aberto, minhas para hoje, minhas atrasadas, atrasadas (todas as que vejo), sem responsável. O número vermelho no botão é a soma de "para hoje" e "atrasadas" das suas tarefas.
- **Filtros:** minhas, do meu setor, que eu criei, todas as que posso ver; situação; setor; busca por título, descrição ou referência (ex.: placa).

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

## API (`/api/tarefas`)
- `GET /meta`
- `GET /resumo`
- `GET /?scope=minhas|setor|criadas|todas&status=abertas|atrasadas|<situação>|&q=&department_id=&link_type=&link_ref=`
- `POST /`
- `GET /:id`
- `PUT /:id`
- `POST /:id/comentarios`

Banco: tabelas `tasks` e `task_comments` (migração 039).
