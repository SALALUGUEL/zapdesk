# 👥 RH e departamento pessoal

Missão M13. O módulo fica no botão **👥 RH** da barra lateral, que só aparece para quem tem alguma permissão de RH. Código: `src/rh.js` (migração `050_rh`). Tela: `public/rh.js`. Testes: `test/rh.test.js`.

A janela tem quatro abas: **👥 Colaboradores**, **📄 Documentos a vencer**, **🏖️ Férias e afastamentos** e **⏱️ Ponto**. Clicar num colaborador abre o cadastro, com documentos, períodos de férias, afastamentos e histórico.

Nada é apagado:
- um colaborador desligado fica com a situação **inativo**, guardando a data e o motivo;
- um documento sai das listas e dos alertas quando é **arquivado**, mas continua guardado;
- férias e afastamentos lançados por engano são **cancelados**, com motivo;
- quando um documento recebe um arquivo novo, o anterior continua no disco.

**Folha de pagamento não faz parte desta missão.** Fica para uma fase posterior: cálculo de salário, INSS, IRRF, FGTS, eSocial e holerite.

## Permissões

| Permissão | O que libera | Coluna em Ajustes › Usuários |
|---|---|---|
| `rh.ver` | Lista de colaboradores **sem dados sensíveis** (nome, matrícula, cargo, setor, empresa, unidade, vínculo, admissão, WhatsApp, e-mail). Também vê férias e afastamentos, mas sem a observação e o anexo dos atestados. | **RH (ver)** |
| `rh.gerenciar` | **Dados sensíveis** (CPF, PIS, nascimento, salário, dados bancários, motivo do desligamento, observações), documentos, admissão, edição, desligamento e reativação. Também programa férias, registra afastamentos, atestados e faltas, importa o ponto e vê o resumo de horas. | **RH (gerenciar)** |
| `rh.aprovar_ferias` | **Aprovar ou recusar férias** e cancelar férias já aprovadas | **Aprova férias** |

Todas as permissões são **só de pessoas** (`HUMAN_ONLY`): o **Lion (IA) nunca** vê dados de colaboradores nem aprova férias. O administrador tem todas. Quem gerencia o RH programa as férias, mas não as aprova (a menos que também tenha "Aprova férias").

Só o **administrador** liga ou desliga o aviso de tarefa por WhatsApp.

## Colaboradores

**Campos do cadastro:**
- nome, matrícula (opcional e única), CPF (validado e único por empresa), PIS/NIS, nascimento e cargo;
- **setor**: os mesmos setores do atendimento e das tarefas;
- **empresa empregadora** (um CNPJ do grupo, em 🏢 Empresas e unidades) e **unidade**;
- **vínculo** (CLT, PJ, estágio, temporário ou autônomo) e data de **admissão/início**;
- **WhatsApp**, e-mail e **usuário do sistema** (opcional; um usuário só pode estar ligado a um colaborador);
- "aceita aviso de tarefa no WhatsApp";
- **salário**, gravado em centavos;
- **dados bancários**, gravados **cifrados** (AES-256-GCM, mesma chave dos documentos);
- observações.

**Como funciona:**
- **Desligamento:** pede a data e o motivo. O cadastro continua, com a situação "inativo".
- **Reativar** (readmissão ou desligamento lançado por engano): pede o motivo. O desligamento anterior fica no histórico.
- **Auditoria:** registra criação, edição (só os nomes dos campos), desligamento, documentos, férias, afastamentos e ponto, **sem CPF nem salário**.
- **Sem cadastro automático:** o sistema não inventa colaboradores. Cada empresa cadastra os seus.

## Documentos do colaborador

- **Tipos:** ASO, CNH (com categoria), contrato de trabalho ou de prestação de serviço, certificado/curso/treinamento, CTPS, RG/CPF, comprovante de endereço e outro.
- **Validade:** **CNH e ASO exigem a validade**, porque é ela que gera o alerta. O documento aparece como **vencendo** 30 dias antes e como **vencido** depois da data. Os alertas valem só para colaboradores ativos.
- **Arquivos:** PDF, JPG, PNG ou WEBP de até 10 MB, conferidos pelo conteúdo e gravados **cifrados** em `DATA_DIR/rh`. Essa pasta entra no backup de arquivos (docs/BACKUP.md). Cada download fica registrado na auditoria.
- **Renovar:** muda a validade. Para trocar o arquivo, arquive o documento antigo e inclua o novo.
- **Aba "📄 Documentos a vencer":** lista os documentos vencidos e os que vencem em até 15, 30, 60 ou 90 dias.

## Férias

Controladas só para os vínculos **CLT** e **estágio** (no estágio, é o recesso de 30 dias da Lei 11.788). PJ, temporário e autônomo não têm férias no sistema.

- **Período aquisitivo:** 12 meses contados da admissão. Quem foi admitido em 29/02 tem o aniversário em 28/02 nos anos que não são bissextos.
- **Direito (art. 130 da CLT):** depende das **faltas não justificadas** registradas no período:

  | Faltas no período | Dias de férias |
  |---|---|
  | até 5 | 30 dias |
  | de 6 a 14 | 24 dias |
  | de 15 a 23 | 18 dias |
  | de 24 a 32 | 12 dias |
  | mais de 32 | 0 |

  No estágio, o direito é sempre de 30 dias.
- **Período concessivo:** os 12 meses depois do aquisitivo. O "limite para gozar" é o último dia desse prazo.
- **Situação de cada período:**
  - **Em aquisição**;
  - **Disponível**;
  - **Vencendo**: faltam até 60 dias para o limite e ainda há saldo;
  - **Vencida**: passou do limite com saldo (CLT art. 137, pagamento em dobro);
  - **Gozada**;
  - **Interrompido**: desligamento antes de completar o período.
- **Saldo** = direito − férias aprovadas − férias programadas (aguardando aprovação).
- **Programar** (`rh.gerenciar`):
  - escolher o período e informar o início e os dias, ou o fim;
  - mínimo de **5 dias corridos** por período (art. 134);
  - não pode passar do saldo nem coincidir com outras férias;
  - se começar depois do limite, o sistema avisa (pagamento em dobro).
- **Aprovar ou recusar:** só quem tem `rh.aprovar_ferias`. O sistema guarda quem aprovou e quando, e confere o saldo de novo. Se o pedido mudou depois de aberto na tela, a aprovação é recusada. Recusar exige motivo. Férias aprovadas só são canceladas por quem aprova.
- **Fora do cálculo:** abono pecuniário, férias coletivas, a regra de um período de 14 dias ou mais quando as férias são divididas, a perda do direito por afastamento acima de 6 meses (art. 133) e o início vedado nos 2 dias antes de feriado ou DSR (art. 134 §3). Essas regras ficam na conferência do RH.

## Afastamentos, atestados, licenças e faltas

**Tipos:** atestado médico, afastamento (INSS, acidente), licença (maternidade, paternidade, outras), falta não justificada e falta justificada.

- Cada registro tem período (início e fim) e anexo opcional cifrado. Não precisa de aprovação.
- **Não registre CID nem diagnóstico** (dado de saúde, sensível na LGPD).
- A observação e o anexo só aparecem para quem tem `rh.gerenciar`.
- A **falta não justificada** reduz o direito de férias, como na tabela acima.

## Ponto (importação)

**Formato do arquivo:** CSV (com `;`, `,` ou tabulação) ou XLSX. A primeira linha é a de títulos:
- **CPF** ou **Matrícula**;
- **Data**: DD/MM/AAAA, AAAA-MM-DD ou data do Excel;
- os horários: **Entrada 1, Saída 1, Entrada 2, Saída 2…** ou uma coluna **Marcações** com "08:00 12:00 13:00 17:00". Também aceita hora do Excel.

Exemplo:

```
CPF;Data;Entrada 1;Saída 1;Entrada 2;Saída 2
52998224725;02/12/2026;08:00;12:00;13:00;17:30
```

**Como funciona a importação:**
- **Não duplica:** as marcações de cada colaborador e dia são **unidas** às que já estavam gravadas. Importar o mesmo arquivo de novo dá "sem mudança". Um arquivo complementar (por exemplo, com uma saída que faltou) completa o dia. O sistema avisa quando o mesmo arquivo já foi importado.
- **Horas trabalhadas:** soma dos pares entrada→saída. Um número ímpar de marcações deixa o dia como **incompleto**.
- **Linhas recusadas** (o motivo aparece no resultado): colaborador não encontrado, data inválida ou linha sem horários. O CPF aparece mascarado na mensagem.
- **Resumo do mês, por colaborador:** dias com marcação, horas, dias incompletos, faltas, atestados, afastamentos, licenças e férias. Clicar num colaborador mostra as marcações de cada dia.

⚠️ **Não é REP nem arquivo AFD certificado** (Portaria MTP 671/2021). É um controle interno. O módulo **não calcula** hora extra, adicional noturno, banco de horas nem DSR, e não trata turno que vira a meia-noite.

## Aviso de tarefa por WhatsApp (desligado por padrão)

Quando uma tarefa (📋 Tarefas) é atribuída a um usuário ligado a um colaborador **ativo** com WhatsApp, o sistema pode mandar um aviso curto pelo WhatsApp conectado ao ZapDesk, o mesmo dos avisos automáticos. O aviso tem o título da tarefa, o prazo e quem passou a tarefa. A descrição não vai, porque pode ter dado de cliente.

- **Ajuste da empresa:** **desligado por padrão**. Só o administrador liga, em 👥 RH › Colaboradores, no fim da página. O valor fica em `company_settings` com a chave `rh_aviso_tarefa_whatsapp`.
- **Ritmo contra bloqueio do número:** no máximo 1 mensagem a cada 20 s e 30 por hora por empresa. O que passar disso espera na fila, que é conferida a cada 5 minutos e logo depois de cada atribuição.
- **Quando o aviso não sai:**
  - **Uma vez por tarefa e pessoa:** se a mesma tarefa voltar para a mesma pessoa, o aviso não é repetido.
  - **Tarefa atribuída a si mesmo:** quem cria a tarefa para si não recebe aviso.
  - **Aviso marcado como "pulado":** quando o colaborador não aceita o aviso, quando não tem WhatsApp cadastrado, quando o número não tem WhatsApp, quando o ajuste foi desligado depois de o aviso entrar na fila, ou quando o aviso passou de 24 h na fila.
  - **Usuário sem cadastro no RH:** recebe só a notificação de sempre, no navegador ou no celular.
  - **WhatsApp desconectado:** o aviso fica na fila.
- **Registro:** cada aviso fica em `hr_task_notices`, com a situação (pendente, enviado, falhou ou pulado), o motivo e a hora do envio. O administrador vê os últimos avisos, com o telefone mascarado. A mensagem também aparece na conversa do WhatsApp, quando ela existe, com o autor "Aviso de tarefa (RH)".
- **Testes:** usam um envio falso (`setWhatsappSender`). Nenhum teste manda mensagem de verdade.

## LGPD e guarda dos dados

- **Dados sensíveis:** só quem tem `rh.gerenciar` vê os campos sensíveis. Os dados bancários, os documentos e os anexos são gravados cifrados. O CPF fica sem cifra no banco, porque é usado para achar o colaborador na importação do ponto, mas não sai na API para quem não gerencia o RH.
- **Guarda:** os dados de RH **não** são anonimizados pela ferramenta de LGPD dos clientes e **não** são apagados. A legislação trabalhista e previdenciária exige guardar esses dados por muitos anos depois do desligamento, por exemplo:
  - FGTS: 5 anos;
  - processos trabalhistas: até 2 anos depois do desligamento, cobrando até 5 anos para trás;
  - ASO e prontuário médico do PCMSO: pelo menos 20 anos (NR-7).

  O prazo de guarda de cada tipo de dado e a política de descarte precisam ser definidos pelo dono com o contador e o jurídico. Essa decisão está em `sal/PENDENCIAS.md`, P-17.

## Painel do gestor

O cartão **RH** mostra:
- colaboradores ativos;
- documentos vencendo ou vencidos (e quantos são CNH/ASO);
- férias vencendo, vencidas e aguardando aprovação.

O cartão só aparece depois do primeiro colaborador cadastrado.

## Unidade (funcionário restrito às suas unidades)
- A unidade é a do **colaborador** (campo que já existia). O funcionário marcado em Empresas como **"só as suas unidades"** vê só os colaboradores das unidades dele (colaborador sem unidade não aparece) e, com eles, documentos, férias, afastamentos, aprovações, ponto do mês, documentos vencendo, alertas de férias e o resumo. No cadastro ele só escolhe as unidades dele (com uma só, ela vem marcada); de fora responde 404 / 403 `FORA_DA_UNIDADE`. A importação do ponto e o histórico de importações ficam só para quem não é restrito (o arquivo traz todos). Os cartões do Painel do gestor continuam da empresa toda. Detalhes em [EMPRESAS.md](EMPRESAS.md).

## Rotas (`/api/rh`)

- `GET /meta` e `GET /resumo`
- Colaboradores:
  - `GET /colaboradores` e `POST /colaboradores`
  - `GET /colaboradores/:id` e `PUT /colaboradores/:id`
  - `POST /colaboradores/:id/desligar` e `POST /colaboradores/:id/reativar`
- Documentos:
  - `POST /colaboradores/:id/documentos` (multipart)
  - `PUT /documentos/:docId`
  - `POST /documentos/:docId/arquivar`
  - `GET /documentos/:docId/arquivo`
  - `GET /documentos/vencendo?dias=`
- Férias e afastamentos:
  - `GET /ferias` (lista e alertas)
  - `POST /colaboradores/:id/ferias`
  - `POST /afastamentos/:id/aprovar`, `POST /afastamentos/:id/recusar` e `POST /afastamentos/:id/cancelar`
  - `POST /colaboradores/:id/afastamentos` (multipart)
  - `GET /afastamentos/:id/arquivo`
- Ponto:
  - `POST /ponto/importar` (multipart)
  - `GET /ponto/resumo?mes=AAAA-MM`
  - `GET /ponto/colaboradores/:id?mes=`
  - `GET /ponto/importacoes`
- Aviso de tarefa por WhatsApp: `GET /avisos-tarefas` e `PUT /avisos-tarefas`
