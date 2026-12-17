# ⚖️ Jurídico

Missão M14. O módulo fica no botão **⚖️ Jurídico** da barra lateral, que só aparece para quem tem permissão do Jurídico. Código: `src/juridico.js` (migração `051_juridico`). Tela: `public/juridico.js`. Testes: `test/juridico.test.js`.

A janela tem quatro abas: **📁 Processos**, **⏳ Prazos e audiências**, **💲 Custos** e **📝 Modelos**. Clicar num processo abre a ficha, com partes, prazos, audiências, andamentos, custos, documentos e geração de documentos.

**Não há integração com tribunais** (PJe, e-SAJ, Projudi, eproc, Diário Oficial). Andamentos, audiências e prazos são lançados à mão por quem acompanha o processo. O sistema não consulta, não protocola e não envia nada.

Nada é apagado:
- processo encerrado ou arquivado continua guardado, com motivo e resultado, e pode ser reativado;
- parte retirada, andamento riscado, prazo cancelado, custo cancelado, documento e modelo arquivados continuam no banco (e o arquivo, no disco).

## Permissões

| Permissão | O que libera | Coluna em Ajustes › Usuários |
|---|---|---|
| `juridico.ver` | Ver processos, partes, andamentos, audiências, prazos, custos, documentos (abrir os anexos), modelos e documentos gerados; prévia de documento | **Jurídico (ver)** |
| `juridico.gerenciar` | Cadastrar e alterar tudo isso: processos, situação (suspender, arquivar, encerrar, reativar), partes, andamentos, audiências, prazos, custos (inclusive acordos e condenações), anexos, modelos e gerar documentos | **Jurídico (gerenciar)** |

- As duas são **só de pessoas** (`HUMAN_ONLY`): o **Lion (IA) não vê processos** e não tem nenhuma ferramenta do Jurídico.
- O administrador tem as duas. O atendente comum não tem nenhuma.
- Lançar o custo **no Financeiro** exige também `financeiro.editar`.

## Processos e casos

**Campos:**
- **número CNJ** (`NNNNNNN-DD.AAAA.J.TR.OOOO`), conferido pelo dígito verificador (módulo 97, Resolução CNJ 65/2008). Aceita com ou sem pontuação e não deixa repetir o número na mesma empresa;
- **outro número**, para o que não tem CNJ: processo administrativo, auto de infração (AIT), notificação, número antigo;
- **tipo**: cível, trabalhista, criminal, administrativo, juizado especial, extrajudicial/notificação, multa/recurso de trânsito;
- **polo da empresa**: autor, réu ou outro;
- objeto/resumo, data de distribuição;
- **empresa do grupo** (CNPJ de 🏢 Empresas e unidades). Sem escolha, vai a empresa padrão;
- tribunal/órgão, vara e comarca;
- **advogado responsável**: usuário interno ou escritório externo (nome do advogado, escritório e OAB, por exemplo `MT 12345`);
- **valor da causa**;
- **risco** (provável, possível, remoto) e estimativa de perda, **só informativos** (para a provisão contábil; o sistema não decide nada);
- ligação com **contrato**, **sinistro** e **multa** já cadastrados (guarda só a referência, sem copiar os dados);
- observações.

**Situação:** ativo → suspenso / arquivado (com motivo) → encerrado (com **resultado**: procedente, parcialmente procedente, improcedente, acordo, extinto, desistência, recurso deferido/indeferido, outro). Reativar exige motivo. Ao arquivar ou encerrar com prazos em aberto, a tela avisa.

**Partes:** autor, réu, terceiro ou testemunha, cada uma ligada a um **cliente do CRM**, a um **colaborador do RH** ou em texto livre (nome e CPF/CNPJ conferido). O nome fica gravado na parte; o cadastro do CRM/RH não é duplicado.

**Busca:** por número CNJ, código interno (JUR-00001), outro número, objeto, comarca, tribunal, nome ou CPF/CNPJ da parte.

## Prazos, audiências e andamentos

- **Prazos:** descrição, vencimento, responsável (usuário) e observação. Situação em aberto, cumprido (registra quem e quando), cancelado (com motivo); dá para reabrir com motivo.
  - **Tarefa opcional:** marcando "criar tarefa para o responsável", nasce uma tarefa em 📋 Tarefas com o mesmo vencimento, prioridade alta, título "⚖️ Prazo jurídico: …" e o código do processo (sem nomes das partes). Cumprir, cancelar ou reabrir o prazo atualiza a tarefa.
  - **Cálculo do vencimento (sugestão):** no formulário do prazo, informe **Intimação em** (data da intimação ou da publicação, não a da disponibilização no DJe), **Dias úteis** e, se for o caso, **contar em dobro**. O sistema sugere o vencimento e preenche o campo, que **continua editável**; a tela mostra os dias não contados e o aviso **"conferir no tribunal"**. Regras:
    - **CPC art. 224:** exclui o dia do começo e inclui o do vencimento (a contagem começa no primeiro dia útil depois da intimação; intimação no sábado conta a partir de segunda);
    - **CPC art. 219:** só dias úteis — não contam **sábados, domingos e feriados**;
    - **feriados nacionais:** 01/01, 21/04, 01/05, 07/09, 12/10, 02/11, 15/11, 20/11 (desde 2024, Lei 14.759/2023) e 25/12; móveis, calculados pela Páscoa: **Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi**;
    - **CPC art. 220:** recesso de **20/12 a 20/01** (inclusive) suspende a contagem;
    - **em dobro** (ex.: arts. 180, 183, 186 e 229 do CPC): dobra os dias úteis — quem lança decide se é o caso;
    - **feriados e suspensões locais** cadastrados pela empresa (abaixo).
    - Quarta-feira de Cinzas, feriados estaduais/municipais e pontos facultativos **não** entram sozinhos: cadastre-os se o tribunal suspender o expediente. Ritos com regras próprias (juizados, processo penal, prazos em horas/meses) devem ser conferidos à mão.
    - O prazo guarda a base da conta (intimação, dias úteis, em dobro e a data sugerida). Se a data for alterada, a ficha mostra "(data alterada)" e a linha do tempo registra.
  - **🗓️ Feriados e suspensões locais** (aba ⏳ Prazos e audiências, no fim): data (ou período, até um ano), tipo (feriado local ou suspensão de prazos/expediente), descrição, **comarca/tribunal** e o ato/portaria. Com comarca preenchida, vale só para os processos cuja comarca ou tribunal tenham esse nome (sem diferença de acento e maiúsculas); vazia, vale para todos os processos da empresa. O sistema **não inventa** feriados locais: quem cadastra é a equipe, conforme o ato do tribunal. Cadastrado errado? **Arquivar** com motivo (deixa de valer, continua guardado). Cada empresa só vê os seus.
- **Audiências:** tipo (conciliação, instrução, una, julgamento, outra), data, hora, local e link (só `https://`). Depois: realizada (com resumo), redesignada (nova data) ou cancelada (com motivo).
- **Alertas** (aba Prazos e audiências, número no botão e Painel do gestor):
  - prazos **vencidos**;
  - prazos vencendo em **7 dias**;
  - audiências nos próximos 7 dias;
  - audiências que já passaram sem resultado registrado.
- **Andamentos:** linha do tempo com data e texto, lançados à mão. Lançou errado? **Risca** com motivo (continua visível, riscado). As ações do sistema (cadastro, prazos, audiências, custos, documentos) também entram na linha do tempo, marcadas como "registro".

## Custos e honorários

Tipos: custas, honorários contratuais, honorários de sucumbência, **acordo**, **condenação**, depósito judicial/recursal, perícia, outro. Cada um com direção (**a pagar** ou **a receber**), valor, data e descrição. A ficha e a aba Custos mostram os totais.

- **Acordo e condenação** pedem a confirmação expressa de quem lança ("a decisão foi tomada por uma pessoa autorizada"). Fica registrado quem confirmou. O sistema só registra; quem decide é sempre uma pessoa.
- **Lançamento no 💰 Financeiro (opcional):**
  - exige `financeiro.editar` e o CPF/CNPJ de quem recebe ou paga;
  - cria **um** lançamento **em aberto**, com `source = 'juridico'`, escondido do site (não aparece na Minha conta) e sem placa (fora da rentabilidade);
  - a pagar vira lançamento de fornecedor (o Financeiro pede CNPJ, ou um fornecedor já cadastrado); a receber vira cobrança de cliente;
  - **nunca é pago sozinho:** a baixa é feita no Financeiro, por quem pagou ou recebeu.
- Cancelar o custo não mexe no lançamento do Financeiro: trate o lançamento lá (a tela avisa).

## Documentos e peças

Petição, decisão/sentença, procuração, contrato/acordo, comprovante/guia, notificação, outro. Envio de **PDF ou imagem** (até 15 MB). Os arquivos ficam **cifrados** (AES-256-GCM, mesma chave dos documentos) em `DATA_DIR/juridico` e entram no backup dos arquivos. Abrir um anexo fica registrado na auditoria. Arquivar tira da lista principal, sem apagar.

## Modelos de documentos

- Texto simples com campos `{{...}}`, no **mesmo motor do modelo de contrato** (`renderMarkup` em `src/contracts/store.js`): `# ` título, `## ` subtítulo, `**negrito**`, linha em branco separa parágrafos.
- **Todo valor é escapado**, e o próprio texto do modelo também: nem o cadastro nem o modelo injetam HTML/JS. Campo sem valor sai como "—". Campo desconhecido impede salvar.
- **Campos:** `processo.codigo`, `processo.numero` (CNJ ou o outro número), `processo.numero_cnj`, `processo.outro_numero`, `processo.tipo`, `processo.polo`, `processo.objeto`, `processo.tribunal`, `processo.vara`, `processo.comarca`, `processo.valor_causa`, `processo.distribuicao`, `processo.situacao`, `cliente.nome`, `cliente.documento`, `cliente.tipo_documento`, `cliente.endereco`, `cliente.email`, `cliente.telefone` (primeira parte ligada ao CRM), `parte_contraria.nome`, `parte_contraria.documento` (primeira parte do polo oposto ao da empresa), `partes`, `colaborador.nome`, `colaborador.cargo`, `empresa.razao`, `empresa.fantasia`, `empresa.cnpj`, `empresa.endereco`, `empresa.cidade`, `advogado.nome`, `advogado.oab`, `advogado.escritorio`, `contrato.numero`, `multa.ait`, `multa.placa`, `multa.orgao`, `multa.data`, `sinistro.numero`, `sinistro.placa`, `audiencia.proxima`, `prazo.proximo`, `data.hoje`, `data.extenso`.
- **Nenhum modelo vem cadastrado.** O botão "Inserir exemplo neutro" só preenche a tela com um esqueleto de notificação marcado como EXEMPLO; quem decide salvar é a pessoa, e o texto deve ser revisado pelo advogado.
- **Gerar:** na ficha do processo, escolha o modelo → **Prévia** (não grava) ou **Gerar e abrir para imprimir**. O documento gerado fica **congelado** (HTML + código SHA-256) e abre numa página para imprimir ou salvar em PDF. **Nada é enviado automaticamente.**
- Editar o modelo não muda documentos já gerados. Modelo arquivado não gera mais, e os documentos dele continuam guardados.

## Painel do gestor

O cartão **Jurídico** aparece quando a empresa tem algum processo. Mostra processos ativos e suspensos, prazos vencidos, prazos em 7 dias, audiências em 7 dias e audiências sem resultado. Fica em alerta quando há prazo vencido ou audiência sem resultado. São só contadores (sem nomes nem números de processo).

## API (para quem tem a permissão)

| Rota | O quê |
|---|---|
| `GET /api/juridico/meta`, `/resumo`, `/cnj?numero=` | listas da tela, contadores, conferência do número CNJ |
| `GET/POST /api/juridico/processos`, `GET/PUT /processos/:id` | listar, cadastrar, ficha, alterar |
| `POST /processos/:id/situacao` | suspender, arquivar, encerrar (resultado), reativar |
| `POST /processos/:id/partes`, `/partes/:id/retirar` | partes |
| `POST /processos/:id/andamentos`, `/andamentos/:id/riscar` | andamentos |
| `POST /processos/:id/audiencias`, `PUT /audiencias/:id` | audiências |
| `POST /processos/:id/prazos`, `/prazos/:id/cumprir`, `/reabrir`, `/cancelar`, `GET /agenda` | prazos e agenda (o prazo aceita também `intimation_date`, `business_days`, `doubled`; sem `due_date`, vale a sugestão) |
| `GET /prazos/calcular?intimacao=&dias=&dobro=&case_id=` | sugestão de vencimento: `due_date`, `first_day`, `skipped` (dia e motivo), `warning` (quem vê) |
| `GET /feriados?ano=&arquivados=`, `POST /feriados`, `POST /feriados/:id/arquivar` | feriados/suspensões locais (cadastrar e arquivar: quem gerencia) |
| `POST /processos/:id/custos`, `/custos/:id/cancelar`, `GET /custos` | custos |
| `POST /processos/:id/documentos`, `GET /documentos/:id/arquivo`, `POST /documentos/:id/arquivar` | anexos cifrados |
| `GET/POST /modelos`, `PUT /modelos/:id`, `POST /modelos/:id/arquivar` | modelos |
| `POST /processos/:id/previa`, `/processos/:id/gerar`, `GET /gerados/:id`, `POST /gerados/:id/arquivar` | gerar documento e página para imprimir |
| `GET /buscar?tipo=cliente|colaborador|contrato|multa|sinistro&q=` | busca para ligar (só quem gerencia) |

## O que fica de fora

- Integração com tribunais (consulta de andamentos, intimações, Diário Oficial, protocolo eletrônico): não há API disponível. Hoje é tudo manual.
- Feriados estaduais e municipais já prontos: a empresa cadastra os do seu tribunal/comarca (o sistema só traz os nacionais).
- Anexos em Word (DOCX): só PDF e imagem.
- Provisão contábil: o risco é só informativo; a contabilização é da missão de Contabilidade (M15).
- Guarda dos dados (LGPD): processos e partes não são anonimizados (exercício de direitos em processo, LGPD art. 7º, VI). O prazo de guarda depende de P-17.

## Técnico (cálculo de prazos)

- `src/juridico.js`: `easterSunday(ano)`, `nationalHolidays(ano)`, `inRecess(data)`, `countDeadline({ start, days, double, local })` (função pura), `suggestDeadline` (junta os feriados locais do processo). Migração `063_juridico_prazos_feriados`: colunas `intimation_date`, `business_days`, `doubled`, `suggested_due` em `legal_deadlines` e a tabela `legal_holidays` (arquivar, nunca apagar).
- Testes: `test/juridico-prazos.test.js` (Páscoa 2024–2027 e 2038, Carnaval 2025, Semana Santa e Corpus Christi 2026, 20/11 em 2023 e 2026, recesso 2026/2027, prazo em dobro, feriados locais por comarca, rotas).
