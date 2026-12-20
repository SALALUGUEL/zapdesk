# 👥 RH e departamento pessoal

Missão M13. O módulo fica no botão **👥 RH** da barra lateral, que só aparece para quem tem alguma permissão de RH. Código: `src/rh.js` (migrações `050_rh` e `075_rh_banco_horas`). Tela: `public/rh.js`. Testes: `test/rh.test.js` e `test/rh-banco-horas.test.js`.

A janela tem quatro abas: **👥 Colaboradores**, **📄 Documentos a vencer**, **🏖️ Férias e afastamentos** e **⏱️ Ponto**. Clicar num colaborador abre o cadastro, com documentos, períodos de férias, afastamentos e histórico.

Nada é apagado:
- um colaborador desligado fica com a situação **inativo**, guardando a data e o motivo;
- um documento sai das listas e dos alertas quando é **arquivado**, mas continua guardado;
- férias e afastamentos lançados por engano são **cancelados**, com motivo;
- quando um documento recebe um arquivo novo, o anterior continua no disco.

Departamento pessoal (089): checklists de admissão/desligamento, itens entregues, solicitações do colaborador, cargos e salários e exportação dos eventos do mês para a contabilidade — seção [Departamento pessoal](#departamento-pessoal-migração-089--sal-people).

**Folha de pagamento não faz parte desta missão.** Fica para uma fase posterior: cálculo de salário, INSS, IRRF, FGTS, eSocial e holerite.

## Permissões

| Permissão | O que libera | Coluna em Ajustes › Usuários |
|---|---|---|
| `rh.ver` | Lista de colaboradores **sem dados sensíveis** (nome, matrícula, cargo, setor, empresa, unidade, vínculo, admissão, WhatsApp, e-mail). Também vê férias e afastamentos, mas sem a observação e o anexo dos atestados. | **RH (ver)** |
| `rh.gerenciar` | **Dados sensíveis** (CPF, PIS, nascimento, salário, dados bancários, motivo do desligamento, observações), documentos, admissão, edição, desligamento e reativação. Também programa férias, registra afastamentos, atestados e faltas, importa o ponto, vê o resumo de horas, o espelho de ponto e o banco de horas, lança e ajusta o banco e (se não for restrito às suas unidades) altera as regras de jornada da empresa. | **RH (gerenciar)** |
| `rh.aprovar_ferias` | **Aprovar ou recusar férias** e cancelar férias já aprovadas; **confirmar e cancelar férias coletivas** (104) | **Aprova férias** |
| `rh.escalas` (104) | **Montar escalas de trabalho** (turnos, folgas e revezamento) das suas unidades. Inclui ver o RH sem dados sensíveis (como `rh.ver`). | **Montar escalas** |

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
- observações;
- **jornada contratual** (075): horas por dia, horas por semana (opcional) e dias de trabalho (padrão: segunda a sexta). É a base do espelho de ponto, das horas extras e do banco de horas.

**Como funciona:**
- **Desligamento:** pede a data e o motivo. O cadastro continua, com a situação "inativo".
- **Reativar** (readmissão ou desligamento lançado por engano): pede o motivo. O desligamento anterior fica no histórico.
- **Auditoria:** registra criação, edição (só os nomes dos campos), desligamento, documentos, férias, afastamentos e ponto, **sem CPF nem salário**.
- **Sem cadastro automático:** o sistema não inventa colaboradores. Cada empresa cadastra os seus.

**Ficha do colaborador (frente 136):** cabeçalho com iniciais, nome, cargo, setor, vínculo, data de admissão e selos
(Ativo/Desligado, documentos a vencer), botões ✏️ Editar e 🚪 Desligar/↩️ Reativar à direita, e abas:
🪪 **Dados** (vínculo e lotação, contato e acesso, dados pessoais e pagamento — só para quem gerencia o RH —,
observações e trocas de cargo), 📄 **Documentos** (lista + inclusão), 🏖️ **Férias**, 🩺 **Afastamentos**,
📋 **Admissão, desligamento e itens** (checklists e itens entregues) e 🕑 **Histórico**. Depois de incluir um documento
ou registrar algo, a ficha volta na mesma aba. Datas e motivos (desligamento, reativação, recusa, cancelamento) são
pedidos na janela padrão do sistema (com a data de hoje já preenchida no desligamento); nada muda se a pessoa cancelar.

## Documentos do colaborador

- **Tipos:** ASO, CNH (com categoria), contrato de trabalho ou de prestação de serviço, certificado/curso/treinamento, CTPS, RG/CPF, comprovante de endereço e outro.
- **Validade:** **CNH e ASO exigem a validade**, porque é ela que gera o alerta. O documento aparece como **vencendo** 30 dias antes e como **vencido** depois da data. Os alertas valem só para colaboradores ativos.
- **Arquivos:** PDF, JPG, PNG ou WEBP de até 10 MB, conferidos pelo conteúdo e gravados **cifrados** em `DATA_DIR/rh`. Essa pasta entra no backup de arquivos (docs/BACKUP.md). Cada download fica registrado na auditoria.
- **Renovar:** muda a validade. Para trocar o arquivo, arquive o documento antigo e inclua o novo.
- **Aba "📄 Documentos a vencer":** lista os documentos vencidos e os que vencem em até 15, 30, 60 ou 90 dias.

## Férias

Conforme a legislação vigente (migração 079; texto conferido no planalto.gov.br). O que depende de convenção coletiva ou da contabilidade está em [RH-FERIAS.md](RH-FERIAS.md) ("Pontos a confirmar com a contabilidade").

**Por vínculo:**

- **CLT:** férias da CLT (arts. 129 a 145), abaixo.
- **Estágio:** recesso da Lei 11.788/2008, art. 13 (abaixo).
- **PJ e autônomo:** não têm férias pela CLT. A tela mostra esse aviso e não calcula nada.
- **Temporário:** férias proporcionais, pagas no fim do contrato (Lei 6.019/1974, art. 12, alínea c). A tela mostra esse aviso; o cálculo é da contabilidade.

### CLT

- **Período aquisitivo:** 12 meses contados da admissão. Quem foi admitido em 29/02 tem o aniversário em 28/02 nos anos que não são bissextos.
- **Direito (art. 130):** depende das **faltas não justificadas** no período:

  | Faltas no período | Dias de férias |
  |---|---|
  | até 5 | 30 dias |
  | de 6 a 14 | 24 dias |
  | de 15 a 23 | 18 dias |
  | de 24 a 32 | 12 dias |
  | mais de 32 | sem direito |

  O sistema conta as faltas lançadas como "falta não justificada". Se as faltas não estão lançadas, quem gerencia o RH informa o número do período (botão 📝 na linha do período). O número informado substitui o contado.
- **Perda do direito (art. 133):** o sistema só **avisa**, não aplica. O aviso aparece quando há mais de 180 dias de afastamento no período (inciso IV) ou mais de 30 dias de licença (inciso II). Quem decide é o RH com a contabilidade.
- **Período concessivo (art. 134):** os 12 meses depois do aquisitivo. O "limite para gozar" é o último dia desse prazo.
- **Dias depois do limite:** pagamento em dobro (art. 137; Súmula 81 do TST). O sistema conta quantos dias passam do limite e avisa ao programar.
- **Situação de cada período:**
  - **Em aquisição**;
  - **Disponível**;
  - **Vencendo**: faltam até 60 dias para o limite e ainda há saldo;
  - **Vencida**: passou do limite com saldo (pagamento em dobro);
  - **Gozada**;
  - **Sem direito**: mais de 32 faltas;
  - **Interrompido**: desligamento antes de completar o período.
- **Saldo** = direito − (férias + abono) aprovados − (férias + abono) aguardando aprovação.
- **Programar** (`rh.gerenciar`):
  - **🔎 Conferir** mostra os impedimentos, os avisos, a data-limite do pagamento e a estimativa, sem gravar.
  - **🏖️ Programar** grava, se não houver impedimento.
- **O que o sistema confere ao programar:**
  - **Fracionamento (art. 134 §1º):**
    - no máximo **3 partes**;
    - uma parte com **14 dias corridos ou mais**, e as outras com **5 ou mais**;
    - o sistema recusa uma parte que deixe uma sobra impossível (menos de 5 dias, ou sem espaço para a parte de 14);
    - dividir exige marcar que **o empregado concordou**.
  - **Início vedado (art. 134 §3º):** as férias não começam nos **2 dias antes de um feriado ou do repouso semanal remunerado**.
    - Feriados: os nacionais e os estaduais/municipais cadastrados nas regras de jornada (aba Ponto → ⚙️ Regras).
    - Repouso: domingo por padrão; dá para mudar nas mesmas regras.
  - **Aviso de 30 dias (art. 135):** informe a data do aviso por escrito ao empregado (padrão: hoje).
    - Com menos de 30 dias, o sistema pede uma justificativa (ex.: pedido do próprio empregado).
    - Com a justificativa, segue: fica registrada no pedido e no histórico.
  - **Abono pecuniário (art. 143):**
    - converte até **1/3 dos dias de direito** (30 → 10; 24 → 8; 18 → 6; 12 → 4);
    - o abono entra no saldo do período;
    - o empregado requer até **15 dias antes do fim do aquisitivo** (§1º). Registre a data do requerimento.
    - Requerimento fora do prazo ou sem data registrada: só um aviso, porque a conversão depende de a empresa concordar.
  - **Pagamento (art. 145; CF art. 7º XVII):**
    - data-limite = **2 dias antes do início**;
    - **ESTIMATIVA** = salário ÷ 30 × dias + 1/3, mais abono ÷ 30 × dias + 1/3 do abono;
    - valor bruto, sem médias de variáveis e sem descontos;
    - só quem vê o salário vê a estimativa;
    - **o cálculo oficial é da contabilidade**.
  - **Outras conferências:** saldo e conflito com outras férias. Os avisos ficam gravados no pedido.
- **Aprovar ou recusar:**
  - só quem tem `rh.aprovar_ferias` (`HUMAN_ONLY`: o Lion nunca aprova);
  - **ninguém aprova as próprias férias** (120): o colaborador ligado ao usuário recebe 403 `PROPRIAS_FERIAS` (o administrador pode); na fila 🧭 Governança as próprias férias não aparecem como decisão da pessoa;
  - o sistema guarda quem aprovou e quando, e confere o saldo de novo (férias + abono);
  - se o pedido mudou depois de aberto na tela, a aprovação é recusada;
  - recusar exige motivo;
  - férias aprovadas só são canceladas por quem aprova.
- **Férias coletivas (arts. 139 e 140; o 141 foi revogado pela Lei 13.874/2019):** aba 🏝️ Férias coletivas (migração 104) — veja a seção "Férias coletivas" abaixo.

### Estágio (Lei 11.788/2008, art. 13)

- **Recesso:** 30 dias a cada 1 ano de estágio.
- **Estágio de menos de 1 ano:** recesso **proporcional** (§2º).
  - A conta é 2,5 dias por mês completo, arredondada.
  - Vale quando o **término previsto** (campo novo do cadastro, o do TCE) ou o desligamento cai antes de completar o ano.
  - Com término previsto, o recesso pode ser programado durante o estágio e precisa acabar até o término.
- **Remuneração:** remunerado quando houver bolsa (§1º). Sem 1/3 e sem abono.
- **Quando gozar:** preferencialmente nas férias escolares.
- **Regras da CLT que não valem para o estágio:** fracionamento, aviso de 30 dias, início vedado e dobra.
- **Recesso não gozado até o fim do estágio:** o período fica como **"Recesso não gozado"**, com um aviso para acertar com a contabilidade.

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

⚠️ **Não é REP nem arquivo AFD certificado** (Portaria MTP 671/2021). É um controle interno. O cálculo de horas extras e o banco de horas estão na seção seguinte. DSR e reflexos não são calculados, e turno que vira a meia-noite não é tratado (as marcações de cada dia são ordenadas).

## Horas extras e banco de horas (migração 075)

Fica na aba **⏱️ Ponto** (quem tem `rh.gerenciar`). Usa as marcações já importadas e a **jornada contratual** do cadastro do colaborador. **Nada vai para a folha de pagamento** (que continua fora do sistema): é uma apuração para conferência do RH. **Não é ponto eletrônico certificado** (REP, AFD, Portaria MTP 671/2021): isso continua fora.

### Regras da empresa (⚙️ Regras de jornada e banco de horas)

Começam **vazias e desligadas**. Quem gerencia o RH preenche conforme a convenção ou o acordo coletivo da categoria. O sistema mostra a referência legal ao lado de cada campo, mas **não impõe** nenhum número. Campo vazio = regra não aplicada.

| Regra | Referência mostrada na tela |
|---|---|
| Percentual de hora extra em dia útil | CF art. 7º XVI: no mínimo 50% — conferir convenção coletiva |
| Percentual de hora extra em domingo/feriado | CF art. 7º XVI: no mínimo 50% — conferir convenção coletiva |
| Limite de horas extras por dia (só alerta) | CLT art. 59: em regra, até 2 horas por dia — conferir convenção |
| Tolerância por marcação e por dia (minutos) | CLT art. 58 §1º: 5 min por marcação, no máximo 10 min por dia |
| Adicional noturno (%) (só referência) | CLT art. 73: no mínimo 20% (urbano) — conferir convenção |
| Hora noturna reduzida (sim/não) | CLT art. 73 §1º: hora de 52min30s, das 22h às 5h |
| Usar banco de horas (sim/não), prazo de compensação (meses) e se as extras de domingo/feriado vão para o banco | CLT art. 59 §§2º e 5º: até 1 ano por acordo/convenção coletiva ou 6 meses por acordo individual escrito — conferir o acordo |
| Feriados estaduais e municipais | Os nacionais já entram (Lei 662/1949, 6.802/1980, 10.607/2002, 14.759/2023 e a Sexta-feira Santa). Carnaval e Corpus Christi só se a empresa cadastrar |

As regras ficam em `company_settings` (chave `rh_regras_jornada`), valem para a empresa toda e só quem **não** é restrito às suas unidades altera. Cada alteração vai para a auditoria (só os nomes dos campos).

### Espelho de ponto do mês (por colaborador, imprimível)

Clicar num colaborador no resumo do mês abre o espelho. Para cada dia:
- **Previsto:** a jornada diária nos dias de trabalho; 0 em folga e feriado. Com jornada semanal menor que a soma dos dias (ex.: 44 h com 8 h de segunda a sábado), o sábado fica com o que sobra (4 h).
- **Trabalhado:** soma dos pares entrada→saída. Com hora noturna reduzida, os minutos entre 22h e 5h valem 60/52,5.
- **Horas extras:** o que passa do previsto, separadas em **dia útil** e **domingo/feriado** (domingo fora dos dias de trabalho ou feriado). Acima do limite diário, aparece ⚠️.
- **Atraso/saída antecipada:** o que falta para o previsto.
- **Falta:** dia de trabalho sem marcação (ou falta não justificada registrada) conta a jornada inteira.
- **Tolerância:** se a diferença do dia couber na tolerância (por marcação × número de marcações, limitada à do dia), ela é ignorada; se passar, conta inteira. Sem horário contratual de entrada e saída, a tolerância vale para a diferença do dia.
- **Noturnas:** minutos entre 22h e 5h do mesmo dia (e as reduzidas, se a regra estiver ligada).
- **Situações que não entram na conta:** **abonado** (atestado, afastamento, licença, férias ou falta justificada), **marcação incompleta** (número ímpar: conferir), **sem importação** (dias depois do último dia importado na empresa ou no futuro: não viram falta) e **fora do contrato** (antes da admissão ou depois do desligamento).
- Sem jornada no cadastro, o espelho mostra só horas e noturnas.

Totais do mês: previsto, trabalhado, extras em dia útil e em domingo/feriado (com o percentual configurado, só como referência), atrasos, faltas, noturnas e **saldo do mês** (extras − atrasos − faltas). O resumo do mês da aba Ponto mostra os mesmos números por colaborador. **🖨️ Imprimir** gera o espelho em A4 com espaço para a assinatura do colaborador e do RH.

### Banco de horas

Só funciona com **"Usar banco de horas"** ligado. Saldo por colaborador, com lançamentos:
- **Crédito (horas extras)** e **débito (faltas e atrasos)**: botão **🏦 Lançar este mês no banco de horas** no espelho. As extras de domingo/feriado só entram se a regra mandar. Lançar de novo o mesmo mês **cancela** a apuração anterior (não apaga) e lança a nova. Dias sem importação ou incompletos ficam fora e o sistema avisa.
- **Folga compensada** (débito): horas e data (não pode ser no futuro).
- **Ajuste manual** (crédito ou débito): **motivo obrigatório**, só por quem gerencia o RH.
- **Cancelar** um lançamento pede motivo. Nada é apagado; tudo fica no histórico do colaborador e na auditoria.

**Vencimento:** cada crédito vence no fim do prazo configurado (crédito da apuração: contado do 1º dia do mês das horas; manual: da data do lançamento). Os débitos compensam primeiro o crédito que vence antes. Débito sem crédito fica como **saldo devedor**, coberto pelo próximo crédito. Crédito não compensado até o vencimento **sai do saldo** e aparece como **vencido** (conferir o acordo: em regra, pagar como hora extra; o sistema não paga nada). Mudar o prazo depois não altera o vencimento dos créditos já lançados.

**Alerta:** créditos que vencem em até 30 dias aparecem como "a vencer" no banco do colaborador, na lista do banco e no cartão **"Banco de horas com saldo a vencer"** do RH (campo `banco_horas_a_vencer` do resumo).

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
- A unidade é a do **colaborador** (campo que já existia). O funcionário marcado em Empresas como **"só as suas unidades"** vê só os colaboradores das unidades dele (colaborador sem unidade não aparece) e, com eles, documentos, férias, afastamentos, aprovações, ponto do mês, documentos vencendo, alertas de férias, o resumo, o espelho de ponto e o banco de horas (075). No cadastro ele só escolhe as unidades dele (com uma só, ela vem marcada); de fora responde 404 / 403 `FORA_DA_UNIDADE`. A importação do ponto, o histórico de importações e as regras de jornada da empresa ficam só para quem não é restrito (o arquivo e as regras valem para todos). Os cartões do Painel do gestor também contam só as unidades dele. Detalhes em [EMPRESAS.md](EMPRESAS.md).

## Departamento pessoal (migração 089 — SAL PEOPLE)

Código: `src/rh-pessoal.js` (migração `089_rh_pessoal`). Tela: `public/rh-pessoal.js` (abas novas no mesmo diálogo do RH e blocos novos na ficha do colaborador). Testes: `test/people-pessoal.test.js`. Nada é apagado: item, solicitação e modelo trocado ficam no histórico.

### 📋 Checklists de admissão e de desligamento
- Cada empresa tem um **modelo** por tipo (aba **📋 Admissão e desligamento**, um item por linha). Começa com **sugestões de processo** (documentos recebidos, contrato, ASO, CNH, dados bancários, envio à contabilidade, usuário do ZapDesk, uniforme/EPI, integração, trilha de treinamento; no desligamento: devolução de itens, acesso revogado, outros acessos, ASO demissional, envio à contabilidade, entrevista). **Não são exigência legal**: ajuste ao processo da empresa. Trocar o modelo vale para os próximos checklists.
- Na ficha do colaborador, quem gerencia o RH **inicia** o checklist e marca cada item como **feito** ou **não se aplica** (com motivo); fica quem marcou e quando. Item pode ser reaberto.
- Dois itens do desligamento são **conferidos pelo sistema**: *devolução* só fecha sem itens pendentes de devolução; *acesso ao ZapDesk revogado* só fecha com o usuário ligado desativado.
- **🔒 Revogar acesso** (só o **administrador**, pessoa): desativa o usuário ligado ao colaborador, encerra as sessões abertas e fecha o item. Colaborador ativo sem checklist de desligamento pede confirmação. Ninguém revoga o próprio acesso. Fica na auditoria (`rh.acesso_revogado`).

### 🎒 Itens entregues (EPI, uniforme, chaves, equipamentos, crachá)
- Entrega com tipo, descrição, quantidade, tamanho, **nº do CA** (EPI), data e **ficha/termo assinado** (PDF/imagem, cifrado). "Devolve no desligamento" vem marcado (desmarque para o que fica com o colaborador, como uniforme de uso pessoal).
- **Devolução** com data e estado; lançamento errado é **cancelado** com motivo. O painel avisa itens ainda com colaboradores desligados.

### 📨 Solicitações do colaborador (autoatendimento)
- Quem tem **usuário ligado a um colaborador ativo** vê a aba **🙋 Minha área**, mesmo **sem nenhuma permissão de RH** (o botão 👥 RH aparece só com essa aba). Pede **atestado** (início, dias e anexo obrigatório — sem CID), **declaração**, **ajuste de ponto** (dia, marcações corretas e motivo) ou **outro assunto**; acompanha a resposta, baixa a declaração e pode cancelar enquanto aguarda. Também vê os itens que estão com ele.
- O RH (`rh.gerenciar`) decide na aba **📨 Solicitações**: aprovar **atestado** lança o afastamento "Atestado médico" com o mesmo anexo; aprovar **ajuste de ponto** troca as marcações do dia (as anteriores ficam guardadas na solicitação e no histórico); **declaração** é atendida com resposta e arquivo opcional; recusar exige motivo (o colaborador vê). **Ninguém decide a própria solicitação.** O RH também registra uma solicitação em nome do colaborador.
- O texto e o anexo de atestado só aparecem para o próprio colaborador e para quem gerencia o RH.

### 🏷️ Cargos e salários
- Tabela de cargos da empresa: nome, **CBO** (6 dígitos), setor, descrição/atribuições e **faixa salarial mínima/máxima informada pela empresa** (o sistema não sugere valores; use o piso da convenção coletiva e a política interna). Cargo desativado sai da escolha, mas fica guardado.
- No cadastro do colaborador, **Cargo da tabela** liga o colaborador ao cargo (sem cargo digitado, usa o nome do cargo). Quem gerencia o RH vê quem está **abaixo ou acima da faixa** e quem está sem salário; `rh.ver` vê só nome, CBO, setor e quantos colaboradores.

### 📤 Exportação para a contabilidade
- Aba **📤 Contabilidade**: escolha o mês (e, se quiser, a empresa empregadora), confira na tela e **baixe o CSV** (separado por `;`, UTF-8 com BOM, abre no Excel). Uma linha por colaborador ativo no mês: CNPJ, empresa, matrícula, nome, CPF, PIS, cargo, CBO, vínculo, admissão, desligamento, faltas não justificadas e justificadas, atestado, afastamento, licença, férias no mês, férias que começam no mês, abono pecuniário, horas extras (dia útil e domingo/feriado), noturnas, atrasos, faltas pelo ponto, saldo do banco de horas (se ligado) e observações (sem jornada, marcação ímpar, dias sem ponto, admitido/desligado no mês).
- **Não é a folha de pagamento**: não calcula salário, INSS, IRRF, FGTS nem eSocial; os percentuais de horas extras e o adicional noturno ficam com a contabilidade. Texto que começa com `=`, `+`, `-` ou `@` ganha apóstrofo (evita fórmula no Excel). Cada exportação fica registrada (quem, quando, mês, linhas e hash do arquivo) e na auditoria (`rh.exportacao_contabil`).

### Permissões e escopo
- Tudo usa as permissões que já existiam: `rh.ver` vê checklists e a tabela de cargos (sem faixa); `rh.gerenciar` faz o resto; revogar acesso é só do administrador. Todas são `HUMAN_ONLY`: o **Lion nunca** executa nada disto.
- Restrito às suas unidades: só vê checklists, itens, solicitações e linhas da exportação dos colaboradores das suas unidades. Outra empresa: 404.

### Ainda não tem (lacunas)
Folha de pagamento e eSocial (com a contabilidade), ponto certificado REP/AFD. Avaliação de desempenho, escalas, férias coletivas, fechamento mensal e ASO com tipo e periodicidade entraram na rodada 2 (abaixo).

## SAL PEOPLE — rodada 2 (migração 104)

Arquivos: `src/rh-gestao.js` (avaliação, escalas, férias coletivas, alertas de ASO e rotas), `src/rh-fechamento.js` (fechar/reabrir o mês), trava em `src/rh.js` (`assertMonthOpen`) e `src/rh-pessoal.js`; tela `public/rh-gestao.js` (abas ⭐ Avaliações, 🗓️ Escalas, 🏝️ Férias coletivas, 🩺 ASO e 🔒 Fechamento, mais "Minhas avaliações" e "Minha escala" na 🙋 Minha área). Testes: `test/people-gestao.test.js`.

### ⭐ Avaliação de desempenho
- **Formulários:** um padrão e, se a empresa quiser, um por cargo (🏷️ Cargos). Critérios editáveis (um por linha, `nome|descrição`) e escala de 1 a 3–10. Começa com sugestões (qualidade, atendimento, processos, equipe, iniciativa) — são exemplos, não regra.
- **Ciclo:** nome, período avaliado e prazo; colaboradores por unidade/setor/cargo ou escolhidos; avaliador indicado pelo RH (nunca o próprio avaliado). Cada avaliação guarda uma cópia do formulário (mudar o formulário depois não altera as já abertas).
- **Fluxo:** autoavaliação (o colaborador, pelo usuário ligado, na Minha área) → avaliação do gestor com feedback escrito obrigatório (o gestor vê a autoavaliação só depois de enviada) → o gestor ou o RH **compartilha** o feedback → o colaborador registra **"ciente"** e pode comentar. O plano de desenvolvimento (ações com apoio e prazo) é do avaliador ou do RH.
- **Quem vê o quê:** `rh.ver` vê só a situação; `rh.gerenciar` vê tudo (no escopo de unidade); o colaborador vê as notas do gestor só depois do compartilhamento.
- **O resultado nunca decide salário sozinho:** a média é só apoio para a conversa; nada aqui altera salário, cargo, promoção ou desligamento (o teste confere).
- Encerrar o ciclo (RH, não restrito) impede novos envios.

### 🗓️ Escalas de trabalho
- **Turnos:** nome, código curto (M, T, N...), início, fim (pode virar a noite), intervalo; da empresa toda ou de uma unidade.
- **Grade semanal ou mensal por unidade:** clique no dia para trocar (código do turno, F = folga, vazio = limpar). Trocar um dia cancela a linha anterior (histórico guardado).
- **Revezamento:** padrão repetido (ex.: `M M M M M M F` para 6x1, `N F` para turnos alternados) de uma data a outra, com deslocamento por colaborador (ex.: a dupla do 12x36 começando em dias diferentes).
- **Conflitos:** escalado com férias/afastamento/atestado/licença lançados (ou férias aguardando aprovação), antes da admissão ou depois do desligamento.
- **Alertas só com parâmetro:** descanso mínimo entre turnos (horas) e máximo de dias seguidos de trabalho. **Vazio = sem alerta** — o sistema não presume regra (vale a CLT, a convenção coletiva e os acordos da empresa, que o RH confere).
- Quem monta: `rh.escalas` ou `rh.gerenciar`; restrito às suas unidades só monta as das suas unidades. Quem vê: `rh.ver`, `rh.gerenciar` ou `rh.escalas`; o colaborador vê os próximos 31 dias na Minha área.

### 🏝️ Férias coletivas (CLT arts. 139 e 140)
Texto conferido no planalto.gov.br (CLT compilada e LC 123/2006) em 19/12/2026:
- art. 139: para todos os empregados da empresa ou de estabelecimentos/setores; §1º até **2 períodos anuais**, nenhum com **menos de 10 dias corridos**; §2º comunicação ao órgão local do Ministério do Trabalho com **15 dias** de antecedência (datas e estabelecimentos/setores); §3º no mesmo prazo, cópia aos sindicatos e **aviso afixado**. ME e EPP são dispensadas da comunicação ao MTE (LC 123/2006 art. 51, V).
- art. 140: quem tem **menos de 12 meses** de contrato goza **férias proporcionais** e começa **novo período aquisitivo**. O art. 141 foi revogado (Lei 13.874/2019).

Como funciona:
1. **Simular / rascunho** (`rh.gerenciar`, não restrito): início, dias (10 a 30), empresa empregadora, unidades e setores; tira pessoas da lista se precisar. Entram os CLT ativos admitidos antes do início; estágio, PJ, autônomo e temporário ficam fora (com o motivo); quem já tem férias/afastamento no período fica fora até o RH resolver.
2. **Integral** (12 meses ou mais): desconta dos períodos com saldo (o mais antigo primeiro; período vencido avisa a dobra do art. 137); o que faltar sai, com aviso, do período em aquisição.
3. **Proporcional** (menos de 12 meses): **estimativa** de 30 ÷ 12 por mês completo (2,5 dias/mês, arredondado), sem descontar faltas; os dias além do proporcional ficam como **licença** ligada às férias coletivas — tratamento e números finais com a contabilidade. Na confirmação, o período aquisitivo do colaborador passa a contar do início das coletivas (`hr_employees.vacation_anchor_date`).
4. **Confirmar** só com `rh.aprovar_ferias` (pessoa): lança as férias de cada um como aprovadas em `hr_leaves`. **Cancelar** (motivo) cancela as férias geradas e devolve o período aquisitivo anterior.
5. Avisos: início vedado nos 2 dias antes de feriado/DSR (art. 134 §3º) e antecedência menor que 15 dias. Datas de comunicação ao MTE, aos sindicatos e do aviso afixado ficam registradas; 🖨️ "Aviso para afixar" gera o texto para a empresa conferir e assinar.

### 🔒 Fechamento mensal com trava
- Fechar o mês (`rh.gerenciar`, não restrito): pela aba 🔒 Fechamento ou por **"Baixar e fechar o mês"** na 📤 Contabilidade (fecha e liga à exportação). Pode ser da empresa toda ou de uma empresa empregadora (vale para os colaboradores dela).
- Com o mês fechado, **não mudam**: importação do ponto (as linhas do mês fechado são puladas e listadas nos erros), afastamentos/atestados/faltas, férias (programar, aprovar, recusar, cancelar, inclusive coletivas), banco de horas (apuração, lançamento e cancelamento) e solicitações do colaborador (criar atestado/ajuste daquele mês, cancelar, aprovar e recusar). Resposta 409 `MES_FECHADO`.
- **Reabrir** só quem gerencia o RH, com justificativa (mínimo 10 caracteres); fica registrado quem, quando e por quê (auditoria `rh.mes_reaberto`). Fechar de novo cria outro fechamento (o histórico não se apaga).

### 🩺 ASO com tipo e periodicidade
- O documento ASO tem tipo: admissional, periódico, retorno ao trabalho, mudança de função ou demissional.
- A periodicidade do periódico vem do **cargo** ("ASO a cada N meses", conforme o **PCMSO** da empresa; vazio = sem alerta de periódico). Sem validade digitada, ela é calculada (emissão + N meses − 1 dia). O demissional não tem validade.
- Alertas (aba 🩺 ASO e cartão no painel do RH): sem ASO, ASO vencido/vencendo (30 dias), ASO sem validade e cargo sem periodicidade e — **só se a empresa informar a partir de quantos dias de afastamento** — ASO de retorno pendente depois de atestado/afastamento longo. O sistema não presume prazos do PCMSO/NR-7.

### 🔁 ASO de mudança de função (migração 112, `src/rh-mudanca-funcao.js`)
- Ao mudar o **Cargo** ou o **Cargo da tabela** na ficha, a troca fica registrada com a **data** (campo "Data da troca"; vazio = hoje; pode ser futura), o cargo de antes e o novo. Aparece na ficha em "🔁 Trocas de cargo" (corrigir data ou cancelar o registro, com motivo; tudo auditado).
- **Quem decide se a troca muda o risco ocupacional é o RH com o PCMSO** ("Muda o risco ocupacional?": a definir, sim, não). A NR-7 pede o exame de mudança de **risco**, não de qualquer troca de cargo; o sistema não presume.
- Alerta automático na aba 🩺 ASO (e no contador do painel do RH): **a definir** → "definir com o PCMSO"; **sim** sem ASO do tipo "Mudança de função" emitido depois da troca anterior (ou da admissão) → alerta alto com a data da troca como prazo. Botões "Muda o risco" / "Não muda" no próprio alerta.
- Fonte: NR-7 (texto consolidado no gov.br), item 7.5.6 d) (exame de mudança de riscos ocupacionais) e item 7.5.10: "O exame de mudança de risco ocupacional deve, obrigatoriamente, ser realizado antes da data da mudança, adequando-se o controle médico aos novos riscos."
- Rotas: `GET /colaboradores/:id/trocas-cargo`, `PUT /trocas-cargo/:id/risco` `{ risk_change: sim|nao, note }`, `PUT /trocas-cargo/:id/data` `{ change_date }`, `POST /trocas-cargo/:id/cancelar` `{ reason }` — todas `rh.gerenciar`, com o escopo de unidade. `PUT /colaboradores/:id` aceita `role_change_date`, `risk_change` e `role_change_note`.

### Permissões e Lion (rodada 2)
Tudo é só de pessoas (`rh.*` e `rh.escalas` são `HUMAN_ONLY`; as funções exigem usuário). Restrito às suas unidades: vê e mexe só nos colaboradores das suas unidades; não cria férias coletivas, não fecha/reabre o mês e não muda as regras da empresa. Outra empresa: 404.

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
  - `POST /colaboradores/:id/ferias/conferir` (079: confere sem gravar; devolve impedimentos, avisos, data-limite do pagamento e estimativa)
  - `PUT /colaboradores/:id/ferias/periodo` (079: faltas não justificadas informadas e data do requerimento do abono do período)
  - `POST /afastamentos/:id/aprovar`, `POST /afastamentos/:id/recusar` e `POST /afastamentos/:id/cancelar`
  - `POST /colaboradores/:id/afastamentos` (multipart)
  - `GET /afastamentos/:id/arquivo`
- Ponto:
  - `POST /ponto/importar` (multipart)
  - `GET /ponto/resumo?mes=AAAA-MM`
  - `GET /ponto/colaboradores/:id?mes=`
  - `GET /ponto/importacoes`
  - `GET /ponto/regras` e `PUT /ponto/regras` (075)
  - `GET /ponto/espelho/:id?mes=AAAA-MM` (075)
- Banco de horas (075):
  - `GET /banco-horas` (saldo de cada colaborador) e `GET /banco-horas/:id`
  - `POST /banco-horas/:id/apurar` (`{ mes }`)
  - `POST /banco-horas/:id/lancamentos` (`{ kind: folga|ajuste, direction: credito|debito, date, hours, reason }`)
  - `POST /banco-horas/lancamentos/:entryId/cancelar` (`{ reason }`)
- Aviso de tarefa por WhatsApp: `GET /avisos-tarefas` e `PUT /avisos-tarefas`
- Departamento pessoal (089, `src/rh-pessoal.js`):
  - `GET /pessoal/resumo`
  - `GET /checklists/modelos`, `PUT /checklists/modelos/:kind` (`{ items: [{ label, item_key }] }`), `GET /checklists/abertos`
  - `GET /colaboradores/:id/checklists`, `POST /colaboradores/:id/checklists/:kind` (admissao | desligamento), `POST /checklists/itens/:itemId` (`{ status: feito|nao_se_aplica|pendente, note }`)
  - `POST /colaboradores/:id/revogar-acesso` (administrador)
  - `GET /colaboradores/:id/itens`, `POST /colaboradores/:id/itens` (multipart), `POST /itens/:itemId/devolver`, `POST /itens/:itemId/cancelar`, `GET /itens/:itemId/arquivo`
  - `GET /eu`, `POST /eu/solicitacoes` (multipart), `POST /eu/solicitacoes/:id/cancelar`
  - `GET /solicitacoes?status=&kind=`, `POST /colaboradores/:id/solicitacoes` (multipart), `POST /solicitacoes/:id/aprovar` (multipart: `reply`, `file` da declaração), `POST /solicitacoes/:id/recusar` (`{ reply }`), `GET /solicitacoes/:id/arquivo?qual=resposta`
  - `GET /cargos`, `POST /cargos`, `PUT /cargos/:id`
  - `GET /contabilidade/eventos?mes=AAAA-MM&entity_id=`, `GET /contabilidade/eventos.csv?mes=&entity_id=` (104: `&fechar=1` fecha o mês junto), `GET /contabilidade/exportacoes`
- Rodada 2 (104, `src/rh-gestao.js`):
  - `GET /gestao/resumo`
  - Avaliação: `GET|POST /avaliacoes/formularios`, `PUT /avaliacoes/formularios/:id`, `GET|POST /avaliacoes/ciclos`, `GET /avaliacoes/ciclos/:id`, `POST /avaliacoes/ciclos/:id/colaboradores`, `POST /avaliacoes/ciclos/:id/encerrar`, `GET /avaliacoes/minhas`, `GET /avaliacoes/:id`, `POST /avaliacoes/:id/autoavaliacao`, `POST /avaliacoes/:id/gestor`, `POST /avaliacoes/:id/compartilhar`, `POST /avaliacoes/:id/ciente`, `PUT /avaliacoes/:id/avaliador`, `POST /avaliacoes/:id/acoes`, `POST /avaliacoes/acoes/:id`
  - Escalas: `GET /escalas?unit_id=&from=&to=`, `POST /escalas` (`{ entries: [{ employee_id, date, kind: turno|folga|limpar, shift_id }] }`), `POST /escalas/revezamento`, `GET /escalas/minha`, `GET|POST /escalas/turnos`, `PUT /escalas/turnos/:id`, `GET|PUT /escalas/regras`
  - Férias coletivas: `GET /ferias-coletivas`, `POST /ferias-coletivas/simular`, `POST /ferias-coletivas`, `GET|PUT /ferias-coletivas/:id`, `POST /ferias-coletivas/:id/confirmar`, `POST /ferias-coletivas/:id/cancelar`, `GET /ferias-coletivas/:id/aviso`
  - Fechamento: `GET /fechamentos`, `GET /fechamentos/situacao?mes=&entity_id=`, `POST /fechamentos` (`{ mes, entity_id, note }`), `POST /fechamentos/:id/reabrir` (`{ reason }`)
  - ASO: `GET /aso/alertas`, `GET|PUT /aso/regras` (`{ return_after_days }`)

## Formulário no padrão visual (frente 144)
O formulário de cadastro desta tela usa `.ds-form`/`.ds-field` (`window.fc`, `public/form-campos.js`): campos agrupados em seções, obrigatórios com *, e o erro aparece embaixo do campo (inclusive o que vem do servidor, quando a mensagem cita o campo). Só apresentação: as regras e as validações continuam no servidor. Ver docs/UX-PADRAO.md.
