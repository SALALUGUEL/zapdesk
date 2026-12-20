# 🧭 Governança (SAL GOVERNANCE)

Botão **🧭 Governança** na barra lateral (computador) e no cartão **Gestão** do painel de módulos. Aparece para **todo usuário logado**: cada pessoa vê o que aguarda a decisão dela, as ações e as reuniões de que participa, e pode usar o canal de ética. As partes da empresa inteira exigem as permissões abaixo.

Código: `src/governanca.js` (migração `099_governanca`) e `src/etica.js` (migração `099_governanca_etica`), tela `public/governanca.js` (o diálogo é montado pelo próprio script), rotas `/api/governanca`, testes `test/governanca-gestao.test.js` e `test/governanca-etica.test.js`.

**Nada vem pré-cadastrado.** Sem reuniões, ações, obrigações, prazos de SLA ou categorias legais prontas. O sistema não presume prazos legais.

## Abas

| Aba | Quem vê | O que faz |
|---|---|---|
| ⏳ Minhas decisões | todos (cada um a sua fila) | Fila única do que aguarda a **sua** decisão em todos os módulos. Só lista e leva ao módulo |
| 🎯 Plano de ação | todos (as suas); `governanca.ver`: todas | Ações 5W2H com responsável, prazo e tarefa |
| 📝 Reuniões e atas | participantes; `governanca.ver`: todas | Pauta, ata, aprovação da ata, retificação, ciência, deliberações |
| 📅 Obrigações societárias | responsável; `governanca.ver`: todas | Calendário com repetição, alerta, responsável e tarefa |
| ⏱️ SLA das aprovações | `governanca.ver` | Prazos por tipo e indicadores de cumprimento |
| 📣 Canal de ética | todos (relatar e acompanhar); `governanca.etica`: tratar | Relato anônimo ou identificado |
| 🔑 Permissões | administrador | Liga e desliga as três permissões |

## 1. Minhas decisões (fila única)

Junta, num lugar só, os itens que aguardam a decisão **desta pessoa**:

| Tipo | Quem vê | Onde se decide |
|---|---|---|
| OS de manutenção (orçamento) | `manutencao.aprovar` (só as OS das suas unidades, se restrito) | Frota › Ordens de serviço |
| Compra (requisição) | `compras.aprovar` | 📦 Compras › Requisições |
| Orçamento anual | `orcamento.aprovar`, **só quando há regra de alçada** para o valor | 📊 Orçamento e BI |
| Sugestão de preço | `precos.aprovar` | 🦁 Comercial › 💡 Precificação |
| Férias | `rh.aprovar_ferias` (só colaboradores das suas unidades, se restrito) | 👥 RH |
| Pedido de reserva (aguardando análise ou em análise) | `reservas.aprovar` | 🦁 Comercial |
| Documento de cliente para conferir | `docs.validar` | 📇 Clientes |
| Fornecedor em análise | `fornecedores.aprovar` | 📥 Solicitações |
| Autoaprovação para conferir | `diretoria.ver` ou `governanca.alcadas` | 🏛️ Diretoria |
| Despesa da equipe (adiantamento, reembolso, prestação de contas) (122) | `financeiro.aprovar_despesas`, pela alçada `despesa_equipe` (1 ou 2 etapas); quem pediu nunca vê a própria (salvo o administrador) | 🧾 Despesas › Para aprovar |

- **Só lista.** O botão "Abrir no módulo" abre o módulo; a decisão é feita lá, com as conferências e as alçadas de sempre. A fila não grava nada.
- **Alçadas** (docs/ALCADAS.md): com regra para o valor, o item só aparece se a etapa da vez é de um nível seu (mesma conta da fila ✍️ Alçadas). Sem regra, aparece para quem tem a permissão de aprovar, **menos para quem pediu** (segregação, migração 078). O administrador vê o que ele mesmo pediu, marcado "você pediu" (a aprovação fica marcada como autoaprovada).
- O orçamento em rascunho não tem "envio para aprovação" no sistema, por isso só entra na fila quando há regra de alçada.
- Nos demais tipos, "você pediu" é só um aviso: vale a regra do módulo. Exceção (120): as **próprias férias** não aparecem na fila de quem as tira (o RH recusa a aprovação delas, salvo o administrador).
- Ordem: prazo estourado, vencendo, no prazo, sem SLA; dentro de cada grupo, o mais antigo primeiro.
- O número do botão 🧭 soma: decisões que aguardam a pessoa, ações dela atrasadas, atas para dar ciência e, para quem tem as permissões, obrigações vencidas e relatos novos no canal de ética.

- Despesa da equipe (122): conta do último **envio** do pedido (ou do envio da prestação de contas) até a decisão (aprovada, reprovada ou devolvida); aceita prazo único e faixas de valor.

## 2. SLA das aprovações

- **Prazo por tipo, em horas** (1 a 2160), definido por quem tem `governanca.gerenciar`. Vazio = sem SLA (o tipo aparece só com o tempo médio). O orçamento anual não tem SLA (não há envio para aprovação).
- **Situação de cada pedido na fila:** no prazo, **vencendo** (a partir de 75% do prazo), **estourado**, sem SLA.
- **Indicadores** (padrão: últimos 30 dias; no máximo 1 ano): decididos no período, tempo médio, mediana, % no prazo, pendentes, pendentes fora do prazo e o mais antigo. Cada tipo exige também a permissão do módulo; sem ela aparece 🔒, sem números.
- **Como o tempo é contado:** tempo corrido (24 h por dia, sem descontar noites, fins de semana e feriados). OS e compra: do último envio para aprovação até a aprovação ou reprovação. Demais: da chegada do pedido até a decisão (reserva: primeira aprovação ou rejeição; documento e fornecedor: a conferência; autoaprovação: a conferência na Diretoria).
- Mudança de prazo fica na auditoria (`governanca.sla_ajustado`, antes e depois).

**Horas úteis (opção, 108):** com `horas_uteis_governanca_sla` ligada (e o expediente salvo), a idade dos pedidos, a
situação do prazo e os indicadores contam só horas úteis; a nota da tela avisa. Desligada (padrão), tempo corrido.
Ver `docs/HORAS-UTEIS.md`.

**SLA por faixa de valor (opcional, frente 115):** quem tem `governanca.gerenciar` pode definir até 3 faixas por tipo, na caixa "Prazos por faixa de valor" (a API aceita até 6). Ex.: compra até R$ 5.000,00 em 24 h; acima, em 72 h.
- Vale só para os tipos que têm valor: OS, compra, sugestão de preço (diferença da diária), reserva e autoaprovação.
- Cada pedido recebe o prazo da **primeira faixa em que o valor cabe** (o "até" inclui o limite; a faixa sem "até" pega o resto).
- Sem faixa que sirva, ou pedido sem valor: vale o prazo único do tipo.
- **Tipo sem faixas = exatamente como antes.**
- A fila e os indicadores usam o prazo da faixa. Nos indicadores, o "% no prazo" conta só os pedidos que têm prazo, e a coluna SLA mostra as faixas.
- Coluna nova `gov_settings.sla_faixas_json` (migração `115_governanca_sla_faixas`, só acrescenta).
- API: `PUT /api/governanca/sla` com `{ faixas: { compra: [{ ate: "5.000,00", horas: 24 }, { ate: "", horas: 72 }] } }`. Enviar só `{ sla }` mantém as faixas, e enviar só `{ faixas }` mantém os prazos únicos.
- Na auditoria, `governanca.sla_ajustado` registra as faixas antes e depois. Teste: `test/sobras3-governanca.test.js`.

## 3. Reuniões e atas

- Código RE-0001 por empresa, tipo (diretoria, sócios, conselho, comitê, outra), título, data e horário, local, CNPJ (opcional), **participantes** (usuários da empresa), convidados de fora (nomes), pauta e ata.
- Situações: agendada → realizada → **ata aprovada**, ou cancelada (com motivo).
- **Aprovar a ata** (`governanca.gerenciar`): exige reunião realizada e ata escrita. O texto fica **travado** e o sistema grava o **código de integridade** (SHA-256 dos dados da reunião e da ata). A tela mostra se o código ainda confere (texto mexido direto no banco aparece como "NÃO confere").
- **Retificação:** depois de aprovada, correções entram como retificação, com quem e quando. O texto original não muda.
- **Ciência:** cada participante registra "Li e estou ciente" da ata aprovada (vale para aquele código de integridade). Os participantes que faltam aparecem na reunião e no número do botão de cada um.
- **Deliberações:** ações 5W2H cadastradas dentro da reunião (seção 4). A reunião mostra as deliberações e a situação de cada uma.
- 🖨️ **Imprimir:** página com pauta, ata, retificações, deliberações, aprovação, código de integridade e ciências (o navegador imprime ou salva em PDF).
- Quem tem `governanca.ver` vê todas; os participantes veem as suas; os demais não veem.
- Aviso de alteração simultânea: salvar ou aprovar uma versão que outra pessoa mudou depois é recusado ("MUDOU").

## 4. Plano de ação 5W2H

- Código AC-0001 por empresa. **O quê**, **por quê**, **onde**, **quando** (prazo), **quem** (usuário responsável), **como** e **quanto custa** (opcional).
- Origem: **deliberação de reunião**, **risco do Compliance** (escolhido na lista de riscos ativos; a matriz de riscos continua em 🛡️ Compliance) ou avulsa.
- **Tarefa:** ao cadastrar (marcado por padrão) cria uma tarefa em 📋 Tarefas para o responsável, com o 5W2H na descrição, prazo e vínculo "AC-0001". Não abre segunda tarefa enquanto a anterior estiver em aberto. Quando a tarefa é concluída, a ação mostra "registre o resultado".
- **Acompanhamento** (responsável ou quem gerencia): nota com data e autor, e "em andamento". **Concluir** exige o resultado. **Cancelar** (só quem gerencia) exige motivo. Nada é apagado; tudo fica no histórico e na auditoria.
- Atrasada = em aberto com prazo passado. Aparece no filtro "Atrasadas", no número do botão do responsável e nas pendências do Painel da diretoria.

## 5. Obrigações societárias

- Obrigação, **categoria** (assembleia/reunião de sócios, alteração contratual/registro na Junta, mandato de administrador, procuração, certidão, livros societários, declaração/registro em órgão, outra), **data limite**, **repetir** (não, mensal, trimestral, semestral, anual), **antecedência do alerta** (padrão 30 dias), responsável, CNPJ, **base/fonte** (quem informou o prazo) e observações.
- **O sistema não presume prazos legais:** a empresa cadastra cada obrigação com a data e a fonte informada pelo contador ou pelo jurídico.
- Situação: em dia, **em alerta** (dentro da antecedência), **vencida**, cumprida, cancelada.
- **Cumprida** (responsável ou quem gerencia): exige a evidência (ex.: nº do protocolo na Junta). Com repetição, cria a próxima no mesmo dia do período seguinte (mês curto: último dia; 31/01 + 1 mês = 28 ou 29/02).
- **Tarefa** em 📋 Tarefas para o responsável (uma por vez).
- **Do cadastro de 🏢 Empresas (só leitura):** as validades dos documentos societários (procuração, alvará, certificado digital…) e o "até" de sócios/administradores ativos entram no calendário, para quem tem `governanca.ver` ou `empresas.gerenciar`.

### Avisos ativos (109)

- Aba **🔔 Avisos** (só quem tem `governanca.gerenciar`). **Desligado por padrão.**
- Quando ligado, de 30 em 30 minutos, entre 7h e 19h (Cuiabá), avisa o **responsável** de cada obrigação societária em alerta ou vencida e de cada ação 5W2H em aberto com prazo em até N dias (padrão 3) ou atrasada.
- Canal: **notificação no aparelho** (push) sempre; **WhatsApp da própria pessoa** só se a empresa ligar a opção (usa o telefone do cadastro do usuário e o WhatsApp conectado). Sem push ativado no aparelho, o registro mostra "sem aparelho".
- **Uma vez por item, por pessoa, por canal, por dia** (tabela `gov_alert_log`, única). Botão "Rodar agora" (só com os avisos ligados; ignora o horário; auditoria `governanca.avisos_rodar`) respeita a mesma regra de uma vez por dia.
- A aba mostra o registro dos últimos 100 avisos (enviado, falhou, sem aparelho). Mudança da configuração fica na auditoria. O Lion não acessa.
- Código: `src/governanca-avisos.js` (migração `109_gov_avisos`). Testes: `test/mkt-crm-gov-avisos.test.js`.

## 6. Canal de ética

- **Relatar:** qualquer pessoa logada. Assunto (assédio moral, assédio sexual, discriminação, fraude/furto/desvio, corrupção/suborno, conflito de interesses, segurança e saúde no trabalho, mau uso ou vazamento de dados, outro), resumo opcional, relato (mínimo 20 caracteres) e envolvidos (opcional).
- **Anônimo (marcado por padrão):**
  - o sistema **não grava quem enviou** (`reporter_id` vazio);
  - **não grava o horário exato**, só o dia (00:00 de Cuiabá), no relato e nas mensagens do denunciante;
  - o envio **não entra no audit_log** (que guardaria o ator e o horário);
  - o acompanhamento é pelo **protocolo** (`ET-XXXX-XXXX`) e pela **chave** mostrados uma única vez (botão ⬇️ Baixar .txt). A chave fica só como hash (SHA-256 com sal). 10 tentativas erradas em 15 minutos bloqueiam a pessoa por 15 minutos;
  - limite conhecido: os registros técnicos do servidor e do provedor de hospedagem (fora do sistema) podem guardar acessos; o texto avisa para não escrever detalhes que identifiquem quem relata.
- **Identificado:** o comitê vê o nome; o relato aparece em "Meus relatos identificados"; o envio fica na auditoria sem o conteúdo.
- **Conteúdo cifrado** no banco (AES-256-GCM, mesma chave dos documentos): resumo, relato, envolvidos, mensagens e conclusão.
- **Tratar** (`governanca.etica`): lista de relatos (sem o conteúdo), abrir o relato (cada abertura fica na auditoria, `etica.caso_aberto`), situação (recebida, em apuração, procedente, improcedente, arquivada), responsável (precisa ter a permissão), mensagens ao denunciante e **notas internas** (o denunciante não vê). A primeira resposta coloca o caso "em apuração". **Concluir ou arquivar exige a conclusão**, que o denunciante vê. Caso encerrado não volta.
- **Impedidos:** quem trata pode marcar pessoas impedidas num caso (ex.: a pessoa citada). O impedido **deixa de ver o caso, mesmo sendo administrador**. Ninguém se marca como impedido, e sempre sobra alguém para tratar.
- O denunciante vê as mensagens do comitê como "Comitê de ética" (sem o nome de quem trata).
- Os contadores (relatos em aberto e novos) só aparecem para quem trata, sem os casos em que a pessoa está impedida, no número do botão e nas pendências do Painel da diretoria.
- O Lion nunca acessa.

## 7. Permissões, auditoria e isolamento

| Permissão | O que libera |
|---|---|
| `governanca.ver` | Todas as reuniões e atas, todo o plano de ação, o calendário de obrigações (com o cadastro das Empresas) e os indicadores de SLA |
| `governanca.gerenciar` | Registrar reuniões, escrever e **aprovar atas**, retificar, criar e cancelar ações/deliberações, cadastrar obrigações e definir o SLA |
| `governanca.etica` | Tratar os relatos do canal de ética |

- As três são **HUMAN_ONLY** (o Lion nunca recebe). O administrador tem todas. Para dar a outra pessoa: 🧭 Governança › 🔑 Permissões (só o administrador; usa a mesma rota de Ajustes › Usuários e fica na auditoria `usuario.permissoes`).
- Sem permissão: 403; item de outra empresa ou que a pessoa não pode ver: 404.
- `audit()` em: reunião criada/alterada/cancelada, ata aprovada/retificada, ciência, ação criada/alterada/acompanhada/concluída/cancelada, obrigação criada/alterada/cumprida/cancelada/tarefa, SLA ajustado, relato identificado, caso aberto/alterado, mensagens e notas.
- Nada é apagado: reuniões, ações e obrigações são canceladas com motivo; o histórico fica em `gov_events`.
- Tudo por `company_id`.

## 8. Painel da diretoria

Pendências críticas novas (grupo **Governança**), para quem tem `governanca.ver`: ações 5W2H atrasadas, obrigações societárias vencidas e em até 7 dias, reuniões realizadas com ata não aprovada. Para quem tem `governanca.etica`: relatos do canal de ética em aberto (só a contagem).

## 9. API (`/api/governanca`)

| Método e rota | Para quê |
|---|---|
| `GET /meta`, `GET /resumo` | Listas da tela; números do botão |
| `GET /decisoes[?tipo=]` | Fila única "aguardando minha decisão" |
| `GET /sla?from=&to=`, `PUT /sla` `{sla:{tipo:horas}}` | Indicadores; prazos |
| `GET/POST /reunioes`, `GET/PUT /reunioes/:id` | Reuniões |
| `POST /reunioes/:id/aprovar-ata`, `/retificar`, `/cancelar`, `/ciencia`, `/deliberacoes` | Ata e deliberações |
| `GET/POST /acoes`, `GET/PUT /acoes/:id` | Plano de ação 5W2H |
| `POST /acoes/:id/acompanhamento`, `/concluir`, `/cancelar`, `/tarefa` | Acompanhamento |
| `GET/POST /obrigacoes`, `GET/PUT /obrigacoes/:id` | Obrigações societárias |
| `POST /obrigacoes/:id/cumprir`, `/cancelar`, `/tarefa` | Cumprir, cancelar, tarefa |
| `GET /permissoes` | Quem tem as permissões (só administrador) |
| `GET /etica/meta`, `POST /etica/relatos` | Canal de ética: relatar |
| `GET /etica/meus`, `POST /etica/meus/:protocolo/mensagens` | Relatos identificados da pessoa |
| `POST /etica/acompanhar`, `POST /etica/acompanhar/mensagem` | Acompanhar por protocolo + chave |
| `GET /etica/casos`, `GET/PUT /etica/casos/:id`, `POST /etica/casos/:id/mensagens` | Tratar (comitê) |
| `GET/PUT /avisos`, `POST /avisos/rodar` | Avisos ativos: configuração e registro; rodar agora (109) |

## 10. O que ficou de fora

- **Canal de ética público** (sem login, para clientes, fornecedores e ex-colaboradores): depende de decisão do dono sobre publicar o link no site e de quem compõe o comitê.
- **Políticas internas com ciência:** já atendidas pelos **POPs versionados com aceite** da 🏅 Qualidade (POP sem setor = vale para todos). Não foi criado um cadastro paralelo.
- Assinatura eletrônica da ata (ICP-Brasil): a ata aprovada tem código de integridade e a ciência dos participantes, mas não é assinada digitalmente.
- Prazos legais das obrigações societárias: a empresa informa, com o contador e o jurídico.

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.
