# 🏅 Qualidade e treinamento (Missão M21)

Botão **🏅 Qualidade** na barra lateral (computador). Todo usuário logado vê o botão: cada pessoa acompanha e conclui as **próprias** trilhas, lê os materiais e aceita os POPs. As abas da equipe (Trilhas, Registros, Não conformidades e Indicadores) exigem "Qualidade: ver"; cadastrar e alterar exige "Qualidade: gerenciar".

**Nada vem pré-cadastrado.** O sistema não traz materiais, cursos, normas (NR etc.), POPs nem perguntas prontas: a equipe cadastra o conteúdo real.

Código: `src/qualidade.js` (migração `061_qualidade_treinamento`), tela `public/qualidade.js`, rotas `/api/qualidade`, testes `test/qualidade.test.js`.

## 1. Materiais de treinamento

- Tipos: **texto** (escrito na tela), **link** (http/https) ou **arquivo** (PDF ou vídeo curto MP4/WebM, até 40 MB).
- Por **setor** (os mesmos setores do atendimento, das tarefas e do RH) e/ou **cargo** (como está no cadastro do colaborador no RH). Vazio = vale para todos.
- **Versão e data de revisão.** Mudar o conteúdo (texto, link, arquivo, questionário ou nota mínima) gera uma **versão nova** com a data de revisão informada; a anterior fica guardada (`qa_material_versions`). Quem já tinha concluído a versão antiga aparece com "🔄 versão nova para rever" e precisa concluir de novo. Mudar só o título, o setor ou o cargo não muda a versão.
- **Questionário opcional:** perguntas de múltipla escolha (2 a 8 alternativas, uma correta) e **nota mínima** em %. Na tela de cadastro, cada pergunta é um bloco: a primeira linha é a pergunta, cada alternativa começa com `-` e a correta com `*`. O gabarito **só vai para quem gerencia**: quem faz o treinamento (e o Lion) recebe as perguntas sem a resposta certa.
- Arquivos ficam **cifrados** em `DATA_DIR/qualidade` (mesma chave dos documentos) e entram no backup dos arquivos no Dropbox.
- Nada se apaga: material que não serve mais é **arquivado** (sai das listas e das trilhas; os registros ficam).

## 2. Trilhas

- Sequência ordenada de materiais, por setor e/ou cargo, **obrigatória** ou **opcional**, com **prazo em dias** (opcional).
- **De onde vem o setor, o cargo e a admissão de cada pessoa:**
  - Se o usuário do sistema está **ligado a um colaborador ativo do RH** (campo "usuário do sistema" no cadastro do colaborador), valem o setor, o cargo e a **data de admissão** do RH. O prazo conta da admissão — ou da criação da trilha, se a trilha for criada depois (quem já trabalhava ganha o prazo a partir da criação).
  - **Sem vínculo com o RH:** o setor vem dos setores do usuário (Ajustes › Usuários), não há cargo (trilhas só por cargo não aparecem para ele) e o prazo conta da **criação da trilha**. O sistema não guarda a data de criação dos usuários, por isso não há outra data de referência.
- Situação por pessoa: não iniciada, em andamento, **atrasada** (passou do prazo sem concluir), concluída. Material arquivado deixa de contar; trilha sem materiais ativos não conta nos indicadores.

## 3. Registro de capacitação

- **Conclusão no sistema** (`qa_completions`): quem concluiu, qual material, **qual versão** e quando. Toda conclusão exige marcar **"Li e entendi"**; com questionário, grava a nota, e só conta como concluída se atingir a mínima. **Tentativas reprovadas também ficam registradas.**
- **Cada pessoa conclui por si mesma:** a rota usa sempre o usuário da sessão (um `user_id` enviado é ignorado). Nem o gestor nem o Lion concluem por ninguém.
- **Treinamentos externos e presenciais** (`qa_external`), lançados por quem tem "Qualidade: gerenciar": pessoa (colaborador do RH e/ou usuário do sistema), nome do treinamento, instituição/instrutor, modalidade (presencial, externo, on-line fora do sistema), carga horária, data de realização, **validade** e **certificado** anexado (PDF ou imagem, cifrado). O nome do treinamento é digitado pela equipe (ex.: o que está no certificado); não há lista de normas pronta.
- **Aviso de vencimento:** válido / **vencendo em até 30 dias** / **vencido**, no selo do botão (para quem vê tudo), nos Indicadores e no cartão do Painel. A própria pessoa vê os seus em "Minhas trilhas".
- Certificado: abre para quem tem "Qualidade: ver" e para a própria pessoa do registro (fica na auditoria).

## 4. Qualidade

### POPs (procedimentos operacionais padrão)

- Código (automático `POP-001` se vazio), título, setor (vazio = todos) e o procedimento em texto e/ou PDF, com vigência e "o que mudou".
- **Versionados:** "Publicar versão nova" guarda a anterior e **zera os aceites**: todas as pessoas do setor do POP (ou todas da empresa, se o POP não tiver setor) precisam **ler e aceitar a versão nova** ("Li e entendi"). Aceitar uma versão que não é a vigente é recusado.
- Quem vê tudo acompanha quem já aceitou e quem falta. Cada pessoa vê em "Minhas trilhas" os POPs que faltam aceitar.
- Arquivar um POP para de pedir aceite (versões e aceites ficam guardados).

### Não conformidades

- Título, descrição, setor, **origem** (reclamação de cliente, auditoria, interna), **gravidade** (baixa, média, alta, crítica), **responsável**, **ação corretiva**, **prazo**, situação (aberta, em tratamento, aguardando verificação de eficácia) e histórico de cada mudança.
- **Tarefa:** ao registrar (ou depois, no botão "Abrir tarefa") cria uma tarefa em 📋 Tarefas para o responsável, com prazo, setor, prioridade conforme a gravidade e vínculo "NC-0001". Não abre segunda tarefa enquanto a anterior estiver em aberto.
- **Verificação de eficácia** (com evidência obrigatória): **eficaz** encerra (exige ação corretiva registrada); **ineficaz** volta para "em tratamento", com novo prazo opcional.
- Não se apaga: registro duplicado ou indevido é **cancelado** com motivo.

### Indicadores

- **% de trilhas obrigatórias concluídas por setor** (cada par pessoa × trilha que vale para ela; pessoa sem setor entra em "Sem setor").
- **Treinamentos vencendo em 30 dias** e vencidos.
- **Não conformidades abertas e atrasadas** (prazo passado e ainda abertas).

## 5. Permissões

| Quem | O quê |
|---|---|
| Todo usuário logado | Ver os materiais ativos e os POPs, ver e concluir as próprias trilhas, aceitar os POPs, ver o próprio histórico e os próprios treinamentos externos |
| Qualidade: ver (`qualidade.ver`) | Trilhas e progresso de todos, registros de capacitação, treinamentos externos e certificados, aceites dos POPs, não conformidades e indicadores |
| Qualidade: gerenciar (`qualidade.gerenciar`, só pessoas) | Cadastrar e alterar materiais, trilhas e POPs (versões novas), registrar treinamentos externos e tratar não conformidades |
| Administrador | Tudo (sempre) |
| Lion (IA) | Só consulta: lista de materiais ativos (sem gabarito) e contadores. Nunca conclui treinamento, nunca aceita POP, nunca altera nada |

As duas permissões são marcadas em Ajustes › Usuários (colunas "Qualidade (ver)" e "Qualidade (gerenciar)"). Toda mudança vai para o registro de auditoria (`audit_log`, ações `qualidade.*`). Cada empresa só vê os próprios dados (`company_id` em todas as tabelas e consultas).

## 6. Painel e selo do botão

- **Selo do botão:** pendências da própria pessoa (trilhas obrigatórias não concluídas e POPs a aceitar); para quem vê tudo, soma também as não conformidades atrasadas e os treinamentos vencidos.
- **Cartão no Painel** (só depois do primeiro cadastro na Qualidade): treinamentos vencendo em 30 dias e vencidos, não conformidades atrasadas e abertas, e o % de trilhas obrigatórias concluídas.

## 7. API (`/api/qualidade`)

| Método e rota | Para quê |
|---|---|
| `GET /meta`, `GET /selo`, `GET /minhas` | Listas da tela, selo e "Minhas trilhas" |
| `GET/POST /materiais`, `GET/PUT /materiais/:id`, `POST /materiais/:id/arquivar` e `/reativar` | Materiais (POST/PUT aceitam formulário com `file`) |
| `POST /materiais/:id/concluir` | Concluir (`ack`, `answers`, `track_id`) — sempre para o usuário da sessão |
| `GET /materiais/:id/arquivo` | PDF ou vídeo (`?view=1` abre na tela) |
| `GET/POST /trilhas`, `PUT /trilhas/:id`, `POST /trilhas/:id/arquivar` | Trilhas |
| `GET /registros` | Conclusões (filtros `user_id`, `material_id`, `from`, `to`) |
| `GET/POST /externos`, `PUT /externos/:id`, `POST /externos/:id/arquivar`, `GET /externos/:id/certificado` | Treinamentos externos/presenciais |
| `GET/POST /pops`, `GET/PUT /pops/:id`, `POST /pops/:id/versoes`, `POST /pops/:id/aceitar`, `POST /pops/:id/arquivar`, `GET /pops/:id/arquivo?versao=` | POPs |
| `GET/POST /ncs`, `GET/PUT /ncs/:id`, `POST /ncs/:id/tarefa`, `/eficacia`, `/cancelar` | Não conformidades |
| `GET /indicadores` | Indicadores |

## 8. O que ficou de fora

- Aviso ativo (WhatsApp/e-mail/notificação) de treinamento vencendo ou trilha atrasada: hoje o aviso é o selo do botão, a tela e o cartão do Painel.
- Certificado gerado pelo sistema para os treinamentos internos concluídos.
- Questionário com outros tipos de pergunta (só múltipla escolha com uma resposta certa) e banco de perguntas sorteadas.
- Vídeos longos ou streaming (o arquivo é entregue inteiro; limite de 40 MB).
- Atribuição de trilha a uma pessoa específica (hoje é por setor/cargo).
