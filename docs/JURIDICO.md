# ⚖️ Jurídico

Missão M14. O módulo fica no botão **⚖️ Jurídico** da barra lateral, que só aparece para quem tem permissão do Jurídico. Código: `src/juridico.js` (migração `051_juridico`). Tela: `public/juridico.js`. Testes: `test/juridico.test.js`.

A janela tem sete abas: **📁 Processos**, **⏳ Prazos e audiências**, **💲 Custos**, **📝 Modelos**, **📑 Contratos** (com terceiros), **📨 Notificações** (cobrança extrajudicial) e **📊 Carteira e provisão**. As três últimas estão em `src/juridico-gestao.js` (migração `096_juridico_gestao`), tela `public/juridico-gestao.js`, testes `test/juridico-gestao.test.js`. Clicar num processo abre a ficha, com partes, prazos, audiências, andamentos, custos, documentos e geração de documentos.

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

## Classificação de risco (quem, quando e por quê)

O risco (provável, possível, remoto) e a estimativa de perda são **sempre classificados por uma pessoa** com "Jurídico: gerenciar" (o Lion nunca). Ao cadastrar ou mudar o risco ou a estimativa, o formulário pede o **fundamento** (opcional) e o sistema guarda **quem classificou e quando** (`risk_by`, `risk_at`, `risk_note`) e uma linha no **histórico** (`legal_risk_history`, migração `096_juridico_risco`), mostrado na ficha do processo ("🎯 Histórico da classificação de risco"). Alterar outros campos não mexe no histórico.

## 📊 Carteira e provisão (CPC 25)

Aba **📊 Carteira e provisão**: todos os processos ativos e suspensos, com o tratamento contábil **sugerido** a partir da classificação feita pela pessoa. Fonte: Pronunciamento Técnico **CPC 25** (cpc.org.br):

| Classificação | Polo da empresa | Tratamento sugerido | CPC 25 |
|---|---|---|---|
| Provável | réu / outro | **provisão** (reconhecer no passivo) | item 14 |
| Possível | réu / outro | **passivo contingente**: não reconhecer, divulgar em nota explicativa | itens 27/28 e 86 |
| Remoto | réu / outro | nem provisão nem divulgação | itens 28 e 86 |
| qualquer | autor | **ativo contingente**: não reconhecer | item 31 |
| sem classificação | — | "classificar" (o advogado precisa classificar) | — |

- O valor usado é a **estimativa de perda** informada pela pessoa; sem estimativa, o **valor da causa**, com aviso.
- Avisos: sem classificação, sem estimativa, ou classificação com mais de **180 dias** (sugestão interna de revisão; o CPC 25 item 59 pede reavaliar a cada data de balanço).
- O sistema **não contabiliza**: o contador lança em 📒 Contabilidade (conta sugerida 2.2.1.02 Provisão para contingências).
- **🖨️ Relatório para a diretoria** (período De/Até): carteira por tipo, novos e encerrados, provisão sugerida e contingências, prazos vencidos e dos próximos 30 dias, audiências dos próximos 30 dias, custos do período, contratos que pedem atenção e notificações geradas. Página para imprimir/salvar em PDF, **sem nomes de partes**. Rota `GET /api/juridico/relatorio-diretoria?de=&ate=` (quem vê o Jurídico).

## 📑 Contratos com terceiros

Contratos em que a SAL contrata alguém: **fornecimento**, **prestação de serviços**, **locação de imóvel** (loja, pátio, escritório), **software/telefonia**, comodato, parceria, outro. (Os contratos de locação de veículos com clientes continuam em 📄 Contratos.)

- **Campos:** código CT-00001, outra parte (nome e CPF/CNPJ conferido), objeto, empresa do grupo, início, fim (vazio = prazo indeterminado), **renovação automática**, **aviso prévio** em dias (o sistema calcula o último dia para avisar), valor e período (mensal, anual, total), **índice e próxima data-base do reajuste** (como estão no contrato: o sistema não inventa índice nem calcula reajuste), responsável e observações.
- **Alertas** (lista, número na aba e relatório): termina em até 60 dias; último dia do aviso prévio em até 30 dias; reajuste em até 30 dias ou vencido sem registro; terminou e continua "vigente". As janelas são escolha de uso interno, não regra legal.
- **🔁 Renovação, aditivo ou reajuste:** novo fim, novo valor, próxima data-base e observação; o histórico guarda o **antes e o depois**.
- **Situação:** vigente → encerrado ou rescindido (com motivo) → reativar (com motivo). Nada é apagado.
- **Tarefa opcional** para o responsável no último dia do aviso prévio (ou no fim).
- **Documentos:** PDF/imagem cifrados na mesma pasta do Jurídico (entram no backup dos arquivos); arquivar sem apagar.

## 📨 Notificações extrajudiciais de cobrança

1. **Clientes com contas vencidas:** lista, a partir do 💰 Financeiro, quem tem ao menos uma conta de cliente **em aberto vencida há N dias** (padrão 15), com o total vencido, a conta mais antiga e a última notificação. Exige também permissão para **ver o Financeiro**.
2. **Gerar rascunho:** escolha o **modelo** (aba 📝 Modelos) e o **prazo para pagar** (data futura). Entram todas as contas vencidas e em aberto daquele CPF/CNPJ. Campos próprios: `{{notificado.nome}}`, `{{notificado.documento}}`, `{{notificado.endereco}}` (do CRM), `{{debito.total}}`, `{{debito.lista}}` (uma conta por linha: descrição, vencimento, valor), `{{debito.vencimento_mais_antigo}}`, `{{debito.prazo_pagamento}}`, além dos de empresa e data. O texto fica **congelado** (HTML + SHA-256) e abre para imprimir/salvar em PDF com a marca **RASCUNHO**.
3. **Aprovar:** quem tem "Jurídico: gerenciar" lê e confirma expressamente. O sistema registra quem aprovou e **confere de novo** se as contas continuam em aberto (se alguma foi paga ou cancelada, bloqueia: cancele e gere outra).
4. **Enviar:** só notificação **aprovada**. **E-mail pelo sistema** (servidor de e-mail configurado; o texto vai no corpo, com o código SHA-256) ou **registro manual** do envio feito por fora: Correios com AR (código de rastreio obrigatório), cartório de títulos e documentos, em mãos, WhatsApp ou e-mail enviados à mão. Se o e-mail falhar, a notificação continua aprovada, com o erro. Se estiver ligada a um processo, o envio entra na linha do tempo.
5. **Cancelar** (rascunho ou aprovada) exige motivo. Enviada não se cancela: fica no histórico. A lista mostra, ao vivo, quanto continua em aberto no Financeiro.

Nada é enviado sem aprovação humana. O texto do modelo deve ser revisado pelo advogado; nenhum modelo vem pronto e o sistema não acrescenta rol de documentos.

### 📲 Envio por WhatsApp com PDF (migração 112, `src/juridico-notificacao-wa.js`)

- **📄 PDF** (qualquer notificação, quem vê o Jurídico): gerado no servidor pelo gerador do SAL DOCS (`src/ged/pdf.js`), A4, com o código NOT e o SHA-256 do texto no rodapé. O mesmo texto gera sempre o mesmo PDF. Rascunho sai com "RASCUNHO — NÃO APROVADA: NÃO ENVIE".
- **📲 WhatsApp** (só notificação **aprovada**, só quem tem "Jurídico: gerenciar", que é `HUMAN_ONLY` — o Lion nunca envia): a pessoa confere o número (sugestão: telefone da ficha do cliente) e marca "Conferi o número e autorizo o envio". Antes de enviar, o sistema confere de novo o SHA-256 e se as contas continuam em aberto. Vai o PDF com a legenda "Notificação extrajudicial NOT-… — empresa. Código de conferência (SHA-256 do texto)". Uma tentativa por vez.
- **Comprovante:** cada tentativa fica registrada (data e hora, número, id da mensagem devolvido pelo WhatsApp, SHA-256 do PDF e **cópia cifrada do PDF enviado**, que pode ser baixada em "Comprovante"). Deu certo: a notificação vira **enviada** (canal "WhatsApp pelo sistema", id da mensagem no rastreio) e, se ligada a um processo, o comprovante entra nos andamentos do processo. Falhou (desconectado, número sem WhatsApp, erro): continua aprovada, com o erro.
- **Só a empresa principal envia pelo WhatsApp do sistema** (desde a 116): o número é o dela. Em outra empresa (licenciado) o botão não aparece e a API responde 403 `WHATSAPP_DA_EMPRESA_PRINCIPAL` — use o PDF por outro meio. Assim a notificação do licenciado não sai pelo número da matriz nem entra no histórico de conversas dela.
- O envio só confirma que o WhatsApp aceitou a mensagem (id); entrega e leitura dependem do aparelho do destinatário. O valor jurídico do envio por WhatsApp é avaliação do advogado.

## 🔔 Alertas diários por e-mail / WhatsApp

Na aba 📊 Carteira e provisão (quem gerencia): para cada pessoa **com permissão do Jurídico**, ligar **por e-mail** (informar o e-mail) e/ou **por WhatsApp** (telefone do usuário em Ajustes › Usuários; precisa do WhatsApp conectado) e a antecedência (1 a 30 dias, padrão 7).

- Entre **7h e 19h** (Cuiabá), no máximo **um resumo por dia e por canal**; só sai quando há algo.
- Conteúdo: prazos de que a pessoa é **responsável** (vencidos e próximos), audiências dos processos em que ela é a **advogada interna** e contratos com terceiros de que é **responsável** com alerta. Só códigos (JUR-00001, CT-00001), título do prazo e datas — sem nomes de partes.
- Quem perde a permissão do Jurídico deixa de receber. Últimos envios (enviado, vazio, falhou com o motivo) aparecem em "Últimos envios".
- Desligado por padrão: nada sai até alguém ativar.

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
| `GET /gestao/meta` | listas e contadores das abas de gestão |
| `GET/POST /contratos-terceiros`, `GET/PUT /contratos-terceiros/:id`, `POST /:id/alteracao`, `/:id/situacao`, `/:id/documentos`; `GET /contratos-terceiros-documentos/:id/arquivo`, `POST .../arquivar` | contratos com terceiros |
| `GET /notificacoes/candidatos?dias=`, `GET/POST /notificacoes`, `GET /notificacoes/:id`, `/:id/pagina`, `POST /:id/aprovar`, `/:id/enviar`, `/:id/cancelar` | notificações de cobrança (candidatos e gerar: também ver o Financeiro) |
| `GET /carteira`, `GET /relatorio-diretoria?de=&ate=` | carteira com provisão sugerida e relatório |
| `GET/POST /alertas` | alertas diários (quem gerencia) |
| `GET /notificacoes/:id/pdf` | PDF gerado no servidor (quem vê) — 112 |
| `GET/POST /notificacoes/:id/whatsapp` | envios por WhatsApp / enviar `{ phone, confirmo }` (quem gerencia) — 112 |
| `GET /notificacoes-envios/:id/pdf` | PDF enviado (comprovante) — 112 |

## O que fica de fora

- Integração com tribunais (consulta de andamentos, intimações, Diário Oficial, protocolo eletrônico): não há API disponível. Hoje é tudo manual.
- Feriados estaduais e municipais já prontos: a empresa cadastra os do seu tribunal/comarca (o sistema só traz os nacionais).
- Anexos em Word (DOCX): só PDF e imagem.
- Provisão contábil: o sistema sugere (CPC 25), mas não lança; a contabilização é do contador em 📒 Contabilidade.
- **Datajud (CNJ):** a API pública existe (chave pública divulgada na wiki do CNJ, que pode trocá-la a qualquer momento; limite de 120 requisições por minuto), mas o termo de uso restringe o uso a fins "não comerciais" e o CNJ não garante a atualidade dos dados. Usar exige decisão do dono (pendência); não foi implementado.
- Envio da notificação por WhatsApp **automático** (sem pessoa): não existe e não deve existir; o envio por WhatsApp (112) é sempre ato humano.
- Guarda dos dados (LGPD): processos e partes não são anonimizados (exercício de direitos em processo, LGPD art. 7º, VI). O prazo de guarda depende de P-17.

## Técnico (cálculo de prazos)

- `src/juridico.js`: `easterSunday(ano)`, `nationalHolidays(ano)`, `inRecess(data)`, `countDeadline({ start, days, double, local })` (função pura), `suggestDeadline` (junta os feriados locais do processo). Migração `063_juridico_prazos_feriados`: colunas `intimation_date`, `business_days`, `doubled`, `suggested_due` em `legal_deadlines` e a tabela `legal_holidays` (arquivar, nunca apagar).
- Testes: `test/juridico-prazos.test.js` (Páscoa 2024–2027 e 2038, Carnaval 2025, Semana Santa e Corpus Christi 2026, 20/11 em 2023 e 2026, recesso 2026/2027, prazo em dobro, feriados locais por comarca, rotas).

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.
## Feriados compartilhados com o calendário de horas úteis (108)

A tabela `legal_holidays` ganhou a coluna `expediente` (0 = só Jurídico, padrão de tudo que já existia; 1 = Jurídico e expediente; 2 = só expediente). Linhas `2` não entram na contagem dos prazos nem aparecem nesta lista. Ver `docs/HORAS-UTEIS.md`.

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.

## Formulário no padrão visual (frente 144)
O formulário de cadastro desta tela usa `.ds-form`/`.ds-field` (`window.fc`, `public/form-campos.js`): campos agrupados em seções, obrigatórios com *, e o erro aparece embaixo do campo (inclusive o que vem do servidor, quando a mensagem cita o campo). Só apresentação: as regras e as validações continuam no servidor. Ver docs/UX-PADRAO.md.
