# 🔧 Manutenção: ordens de serviço (Frota)

Missão M09. Fica no botão **🚗 Frota**, na aba **🔧 Ordens de serviço** (aparece só para quem tem permissão), e no detalhe de cada veículo (bloco **🔧 Ordens de serviço**, com o botão **➕ Abrir OS**). Código: `src/frota/ordens.js` (migração `047_manutencao`), tela: `public/manutencao.js`, testes: `test/manutencao-os.test.js`.

O agendamento de manutenção pelo robô do WhatsApp (protocolo MNT-) continua como antes (`src/manutencao.js`): ele recebe o pedido do cliente; a OS é o controle interno do serviço na oficina.

## Permissões

| Permissão | O que libera |
|---|---|
| `manutencao.ver` | Ver as ordens de serviço, orçamentos, custos e anexos |
| `manutencao.editar` | Abrir e editar OS, lançar o orçamento, anexar, mandar para a oficina, concluir e cancelar |
| `manutencao.aprovar` | **Aprovar ou reprovar o orçamento** |

As três são **só de pessoas** (`HUMAN_ONLY`): o **Lion (IA) nunca** vê, abre ou aprova OS. O administrador tem todas. Em **Ajustes › Usuários** há duas colunas: **Manutenção (OS)** (ver + editar) e **Aprova OS** (ver + aprovar). Quem aprova não precisa poder editar, e vice-versa.

Lançar a conta a pagar ao concluir exige também **`financeiro.editar`**.

**Segregação de funções (137):** quem **abriu** a OS e quem **enviou o orçamento** para aprovação são os solicitantes: nenhum dos dois aprova esse orçamento (como na Compra, que já considerava quem criou e quem enviou). Sem regra de alçada, o administrador pode se autoaprovar (fica marcado em "Autoaprovações"); com regra, vale o que a alçada permitir.

## Campos da OS

Veículo da frota, **tipo** (preventiva, corretiva, sinistro, revisão), **km**, **oficina** (fornecedor cadastrado pelo site, ou nome + CNPJ digitados), **descrição do problema**, data de abertura, **previsão de retorno**, entrada na oficina, conclusão. A numeração é por empresa: **OS-00001**, OS-00002…

O km informado atualiza o km do carro na Frota (só sobe).

## Fluxo

```
aberta ──(enviar orçamento)──▶ orçamento ──(aprovar)──▶ aprovada ──(iniciar)──▶ em execução ──(concluir)──▶ concluída
   ▲                              │
   └────────(reprovar, com motivo)┘
qualquer situação em aberto ──(cancelar, com motivo)──▶ cancelada
```

1. **Aberta:** lance os itens do orçamento (peça ou serviço, quantidade, valor unitário). O total é a soma. Para enviar à aprovação precisa ter oficina e ao menos um item com valor.
2. **Orçamento (aguardando aprovação):** quem tem **Aprova OS** vê o botão **✅ Aprovar orçamento (R$ …)**. A aprovação grava **quem aprovou, quando e o total aprovado** (aparece na OS, no histórico e na auditoria `manutencao.orcamento_aprovado`). Se o orçamento mudou depois de a pessoa abrir a tela, a aprovação é recusada ("o orçamento mudou") e é preciso conferir de novo. **❌ Reprovar** pede o motivo e devolve a OS para "aberta".
3. **Aprovada:** o orçamento não muda mais, nem a oficina. **Iniciar execução** pede a data de entrada na oficina e a previsão de retorno. O carro fica **"Em manutenção" (indisponível)** na Frota. Se o carro estiver com cliente (saída em aberto), o sistema pede para registrar a devolução antes.
4. **Em execução:** passou da previsão de retorno, a OS aparece como atrasada (cartão e painel). **Concluir** pede a data, o km na saída da oficina, o **custo final** (vem preenchido com o aprovado; se passar do aprovado, a observação é obrigatória) e, opcionalmente, a **conta a pagar**.
5. **Concluída** ou **cancelada:** não se edita mais. O carro volta para a situação anterior (normalmente "Disponível"), a menos que exista outra OS em execução para ele ou que alguém tenha mudado a situação à mão.

**Nada é apagado:** itens retirados do orçamento ficam marcados como retirados; cancelar só muda a situação e guarda o motivo. Tudo fica no histórico da OS e na auditoria (`manutencao.*`).

## O que acontece ao concluir

- **Manutenção feita no carro:** vira um lançamento "feito" nas **Manutenções** do veículo (com o número da OS na descrição, a oficina, o km e o custo final), ligado à OS (`fleet_services.work_order_id`).
- **Rentabilidade por carro:** esse lançamento entra em **Manutenção** na 📈 Rentabilidade, pela data de conclusão.
- **Revisão:** OS do tipo revisão concluída passa a ser a "última revisão" do carro e a Frota recalcula a **próxima revisão** (por km e data).
- **Conta a pagar (opcional):** marcando a caixa, o sistema cria no 💰 Financeiro um pagamento a fornecedor **em aberto** (com o CNPJ da oficina, a placa, a referência da OS e o vencimento escolhido). **Nunca é marcada como paga automaticamente**: alguém dá baixa no Financeiro quando pagar. Fica **oculta na Minha conta** do fornecedor (visível = não); quem quiser mostra no Financeiro. Precisa de CNPJ da oficina (cadastro do fornecedor ou CNPJ digitado na OS).
- **Sem contar duas vezes:** a rentabilidade ignora as contas a pagar geradas pela OS (`fin_entries.source = 'manutencao'`), porque o custo já entrou como manutenção feita.

## Peças do estoque (M11)

No detalhe da OS (enquanto em aberto) há a caixa **📦 Peças do estoque**: lança a saída da peça do estoque ligada à OS e ao carro, pelo custo médio, e registra no histórico da OS; dá para devolver a peça não usada. Exige `estoque.movimentar` + `manutencao.editar`. Esse custo entra na rentabilidade **pela saída do estoque**, separado do custo final da OS (que é só a conta da oficina): não inclua no orçamento da oficina as peças que saem do estoque. Veja docs/COMPRAS-ESTOQUE.md.

## Avaliação da oficina

Com a OS **concluída**, o detalhe mostra **⭐ Avaliação do fornecedor**: notas de 1 a 5 em prazo, qualidade, preço e atendimento (quem tem `manutencao.editar` ou o comprador). Uma avaliação válida por OS; anular exige motivo e não apaga. A média da oficina aparece em 📦 Compras › ⭐ Avaliação de fornecedores e na ficha do fornecedor. Veja docs/COMPRAS-ESTOQUE.md (Avaliação de fornecedores).

## Anexos

Orçamento em PDF, nota fiscal/recibo, fotos (PDF, JPG, PNG ou WEBP; até 10 MB cada, 30 por OS). Gravados **cifrados** em `DATA_DIR/manutencao` (mesma chave dos documentos) e incluídos no **backup dos arquivos** para o Dropbox (pasta `manutencao`). Anexo não se apaga.

## Plano preventivo por modelo (087)

Além da revisão do carro, a Frota tem **planos de manutenção preventiva por modelo** (🚗 Frota › 🗓️ Preventiva): itens do manual do fabricante com intervalo em km/meses, agenda automática com data prevista pelo km médio do carro, "Agendar" e "Registrar feito". Um item pode ser ligado à manutenção gerada pela conclusão de uma OS (`work_order_id`), sem lançar o custo de novo. Veja docs/FROTA.md › "Preventiva, documentos, chaves e linha do tempo".

## Garantia de peças e serviços por OS (migração 101)

Código: `src/frota/garantia.js`; tela: bloco **🔰** dentro da OS e aba **🚗 Frota › 🔰 Garantias** (`public/frota-cuidados.js`).

- **Registrar**: na OS **concluída**, "➕ Registrar garantia": item do orçamento (ou descrição), sistema do carro (freios, suspensão, motor, câmbio, elétrica, arrefecimento, ar, injeção, escapamento, pneus, carroceria, outro), prazo em **meses e/ou km** — o que a oficina ou o fabricante deu; o sistema não sugere prazo — e palavras extras que identificam o defeito. Começa na data e no km da conclusão; vale **o que vencer primeiro**. Fica no histórico da OS.
- **Defeito que volta**: quando o **mesmo carro** tem **outra OS em aberto** aberta dentro da validade (data e km) e o problema ou os itens dela batem com a garantia — palavra do mesmo sistema (ex.: "frear", "pastilha", "disco" para freios) ou palavra da peça/serviço com garantia — aparecem: o alerta na OS nova, a lista "Defeito que voltou" na aba 🔰 e a pendência do carro (⚠️).
- **A equipe decide** (`manutencao.editar`): **acionar garantia** (registrado no histórico da OS nova; depois "aceita" ou "recusada" pela oficina, recusa com motivo) ou **não é o mesmo defeito** (motivo obrigatório). Nada é cobrado, pago ou aprovado automaticamente; o fluxo da OS (orçamento, aprovação) continua o mesmo.
- **Tetos do cruzamento (frente 224, P-222a)**: o cruzamento garantia × OS conta todos os pares, mas monta até **50** garantias por OS (`TETO_HITS`; `GET /garantias-os/:os` devolve `hits`, `hits_total` e `hits_cortada`), confere até **200** OS em aberto por carro na pendência da frota (`TETO_OS_CARRO`; acima disso a pendência diz que só as 200 primeiras foram conferidas) e o quadro "Defeito que voltou" traz até **500** linhas (`TETO_ALERTAS`; `GET /garantias` devolve `alerts`, `alerts_total` e `alerts_cortada`, e a tela mostra "Mostrando X de Y"). Decidir os da lista traz os seguintes. As consultas do módulo são preparadas uma vez (`q()`): preparar a cada par gastava gigabytes de memória com mil garantias num carro (medidas em `docs/DESEMPENHO-216.md`, seção "Frente 224").
- **Cancelar** uma garantia exige o motivo (nada é apagado). Escopo de unidade e isolamento por empresa como nas OS. Auditoria `manutencao.garantia_*`.
- Rotas em `/api/frota`: `GET /garantias?status=vigentes|vencidas|canceladas|todas&vehicle_id=`, `GET /garantias-os/:os`, `POST /garantias` `{work_order_id, item_id?, description?, kind?, category, months?, km_limit?, keywords?}`, `POST /garantias/:id/cancelar` `{reason}`, `POST /garantias/:id/acionamento` `{work_order_id, action: acionar|descartar, note}`, `POST /garantias-acionamentos/:id/resposta` `{result: aceita|recusada, note}`. Tabelas `fleet_warranties` e `fleet_warranty_claims`.

## Revisões chegando

A aba mostra os carros com revisão chegando (faltando 1.000 km ou 15 dias) ou vencida, pelo mesmo cálculo da Frota (última revisão + intervalo de km/meses do carro), e se o carro já tem OS em aberto. O botão **➕ Abrir OS de revisão** já abre a OS com o tipo revisão.

## Painel

No 📊 Painel (Agora): **Manutenção: ordens de serviço abertas**, com quantas aguardam aprovação (e o valor), quantas estão na oficina, quantas passaram da previsão de retorno e o custo das concluídas no mês. Só aparece para empresas que já abriram alguma OS.

## API (`/api/manutencao`, login da equipe)

| Método e rota | O que faz | Permissão |
|---|---|---|
| `GET /meta` | tipos, situações, oficinas (fornecedores não bloqueados), veículos, o que o usuário pode | ver |
| `GET /resumo` | contadores (abertas, aguardando aprovação, em execução, atrasadas, custo do mês, revisões) | ver |
| `GET /revisoes` | revisões chegando/vencidas e se há OS em aberto | ver |
| `GET /os?status=&vehicle_id=&q=` | lista (`status`: `abertas` padrão, `atrasadas`, uma situação ou vazio = todas) | ver |
| `POST /os` | abrir | editar |
| `GET /os/:id` | detalhe com itens, anexos, histórico e conta a pagar | ver |
| `PUT /os/:id` | editar dados | editar |
| `PUT /os/:id/itens` | `{ items: [{ kind, description, qty, unit }] }` substitui o orçamento | editar |
| `POST /os/:id/enviar` | aberta → orçamento | editar |
| `POST /os/:id/aprovar` | `{ total_cents }` (confere o valor visto) | **aprovar** |
| `POST /os/:id/reprovar` | `{ reason }` | **aprovar** |
| `POST /os/:id/iniciar` | `{ started_date, expected_return }` | editar |
| `POST /os/:id/concluir` | `{ finished_date, km, final_cost, final_note, conta_pagar, due_date }` | editar (+ `financeiro.editar` para a conta a pagar) |
| `POST /os/:id/cancelar` | `{ reason }` | editar |
| `POST /os/:id/anexos` | multipart `file` + `kind` (orcamento, nota, foto, outro) | editar |
| `GET /os/:id/anexos/:fileId` | baixa o anexo (decifrado) | ver |

Tudo é isolado por empresa (`company_id`): OS, veículo e fornecedor de outra empresa não aparecem nem podem ser usados.

## Tabelas (migração 047)

`fleet_work_orders` (a OS), `fleet_work_order_items` (itens do orçamento, com `removed_at`), `fleet_work_order_files` (anexos), `fleet_work_order_events` (histórico) e a coluna `fleet_services.work_order_id`. O tipo de manutenção **sinistro** foi acrescentado às manutenções da Frota.

---

# 🆘 Assistência 24h (Frota)

Fluxo de atendimento de **pane, acidente, chaveiro, pneu e bateria**. Fica no botão **🚗 Frota**, aba **🆘 Assistência 24h** (aparece para quem tem `assistencia.ver` ou `assistencia.atender`). Código: `src/frota/assistencia.js` (migração `073_assistencia_baixa_patrimonio`, só acrescenta), tela: `public/assistencia.js`, rotas `/api/assistencia`, testes: `test/assistencia24h.test.js`.

## De onde vem o chamado

- **Site:** a solicitação "Assistência 24h / guincho" (protocolo SOL-) continua chegando em Solicitações. Na aba da Assistência ela aparece em **📥 Pedidos de assistência ainda sem chamado**, com o prazo correndo desde o envio. Um clique em **Abrir chamado** (ou **🙋 Abrir e assumir**) cria o chamado com placa, local, problema, se o carro anda e os dados do cliente, e grava uma **nota interna** na solicitação (o cliente não recebe nada).
- **WhatsApp:** os pedidos que o robô coletou (protocolo MNT-, últimas 72 h) aparecem na mesma lista; o chamado guarda a conversa de origem.
- **Equipe:** **➕ Novo chamado** (telefone, balcão, conversa). O botão **🔎 Achar pelo contrato ativo** usa a placa ou o telefone do cliente para achar a **saída em aberto** na Frota (carro, cliente e contrato).
- Nada é aberto sozinho: uma pessoa clica. O Lion não abre chamado nem decide despacho (não há ferramenta de chamado no Lion).

## Prazo-alvo (SLA) da 1ª resposta

- Padrão: **2 h** (o mesmo prazo das solicitações do site), configurável pelo administrador (link "alterar" na aba; 5 a 1440 min). Vale para os chamados abertos depois da mudança.
- Conta a partir do **pedido do cliente**. **1ª resposta** = alguém assume o plantão, muda a situação ou despacha um prestador.
- Indicador: **No prazo**, **Vence em breve** (últimos 30 min ou ¼ do prazo), **Prazo estourado**, **Respondido no prazo**, **Respondido fora do prazo**.
- A cada minuto o servidor confere os chamados sem resposta que passaram do prazo e **avisa a equipe uma vez** (notificação no navegador/celular).

## Situações

**aberto** → **em atendimento** → **prestador a caminho** → **resolvido no local** / **carro rebocado** / **carro substituído** → **encerrado**. Cancelar exige motivo. Encerrar com prestador ainda sem conclusão pede confirmação. Nada é apagado.

## Plantonista, prestadores, carro reserva e encaminhamentos

- **Plantonista** responsável: qualquer pessoa com `assistencia.atender` (assumir ou escolher na lista). O escolhido recebe aviso.
- **🛻 Despachar prestador:** serviço (guincho, chaveiro, borracharia, mecânico, outro) e fornecedor do **cadastro de fornecedores** (os das categorias "Guincho e reboque", "Pneus e alinhamento", "Oficina mecânica" vêm primeiro, com ⭐) ou nome + telefone (obrigatório). Registra **hora acionado**, previsão (min), **chegada** e **conclusão**, e o **custo informado** — só registro: nada vai para o 💰 Financeiro.
- **🚚 Carro reserva:** escolhe um carro **disponível** e cria a **entrega** na aba 🚚 Entregas e retiradas (Logística), com o local do chamado, cliente, contrato e motorista. Exige também `logistica.gerenciar`.
- **🔧 Abrir OS de manutenção** (exige `manutencao.editar`; tipo sinistro quando é acidente, senão corretiva) e **🛡️ Registrar sinistro** (exige `sinistros.editar`; colisão quando é acidente, senão avaria): abrem os fluxos existentes já ligados ao chamado. Orçamento, aprovação e decisões continuam nas abas de lá.

## Avisos e mensagem ao cliente

- **Equipe:** notificação pelo mecanismo existente (`push.notifyUsers`, o mesmo das tarefas e solicitações): chamado novo (para quem atende; o restrito às unidades só recebe dos carros das suas unidades), plantão atribuído e prazo estourado.
- **Cliente:** **nunca** recebe mensagem automática. Em **💬 Mensagem ao cliente** a pessoa escolhe um modelo (recebemos o pedido, prestador a caminho, carro reserva, atendimento concluído), revisa o texto e: copia, abre no **próprio WhatsApp** (link wa.me) e clica **✅ Registrar que enviei**; ou, se o chamado veio do site, **📨 Enviar pela solicitação do site** (aparece no acompanhamento e vai pelo WhatsApp, como em Solicitações; exige `solicitacoes.atender`).

## Linha do tempo, escopo e LGPD

- Cada chamado tem a **linha do tempo** com horários (pedido, abertura, plantão, despachos, chegada, reserva, OS, sinistro, mensagens, mudanças de situação, prazo) e tudo vai para a auditoria (`assistencia.*`).
- **Escopo por unidade (M07):** o funcionário restrito só vê e atende os chamados dos carros das suas unidades (chamado sem carro não aparece para ele).
- **LGPD:** ao anonimizar o cliente, o chamado perde nome, telefone, local, link do mapa e textos livres (a placa fica, como histórico do carro).

## Permissões

| Permissão | O que libera |
|---|---|
| `assistencia.ver` | Ver chamados, prestadores, prazos e linha do tempo |
| `assistencia.atender` | Abrir chamados, assumir o plantão, mudar a situação, despachar, pedir carro reserva, encaminhar para OS/sinistro (com as permissões de lá) e registrar mensagens ao cliente |

As duas são só de pessoas (`HUMAN_ONLY`). O prazo-alvo só o administrador muda.

## API (`/api/assistencia`, login da equipe)

| Método e rota | O que faz |
|---|---|
| `GET /meta`, `GET /resumo` | listas, prazo, contadores (sem resposta, estourados, vencendo, a caminho, pedidos sem chamado) |
| `PUT /config` | `{ sla_minutes }` (administrador) |
| `GET /pendentes` | solicitações do site e pedidos do WhatsApp sem chamado |
| `GET /sugestao?plate=&phone=&customer_id=&contract_id=` | carro, saída em aberto e contrato |
| `GET /prestadores?service=` | fornecedores para despachar |
| `POST /solicitacao/:id`, `POST /whatsapp/:id` | abre o chamado a partir do pedido (`assign_me`) |
| `GET /chamados?status=&q=&mine=`, `POST /chamados` | lista e abertura pela equipe |
| `GET/PUT /chamados/:id` | detalhe (com linha do tempo) e edição de carro/local/tipo |
| `POST /chamados/:id/plantonista`, `/situacao`, `/encerrar`, `/cancelar`, `/nota` | atendimento |
| `POST /chamados/:id/prestadores`, `/prestadores/:did` | despacho; `action`: chegou, concluido, cancelado; `cost`, `note` |
| `POST /chamados/:id/carro-reserva`, `/os`, `/sinistro` | encaminhamentos |
| `GET /chamados/:id/mensagem/:modelo`, `POST /chamados/:id/mensagem` | modelo de texto e registro (`via`: manual ou solicitacao) |

## Tabelas (migração 073)

`ass_calls` (chamado), `ass_dispatches` (prestadores) e `ass_events` (linha do tempo). A mesma migração acrescenta, para o Patrimônio, `pat_disposal_postings` e as contas da baixa em `pat_categories` (docs/PATRIMONIO.md).

## O que ficou de fora (por enquanto)

- Integração com plataformas de guincho/seguradoras (despacho é registrado à mão, por telefone).
- Ferramenta do Lion para abrir chamado pela conversa: o Lion de hoje só faz cotação; a equipe abre pela aba.
- Custo do prestador no Financeiro (a conta a pagar sai pela OS ou pelo fluxo de pagamentos, por pessoa).

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.

## Entrada prevista e remarcar pelo calendário (148)
A OS tem o campo opcional **Entrada prevista na oficina** (`planned_date`). Com ele, a OS **aprovada** aparece no 🗓️ Calendário da Frota e pode ser remarcada lá (`PUT /api/manutencao/os/:id/remarcar`, `manutencao.editar`, auditoria `manutencao.os_remarcada`). Detalhes em docs/FROTA.md › "Remarcar OS aprovada no calendário (148)".

## Assistência 24h ligada ao cadastro do cliente (frente 203)

O chamado pode ser ligado ao cadastro do cliente (campo opcional com busca, na abertura e em **✏️ Carro / local / cliente**). Vale a restrição por carteira para vínculo novo; sem vínculo o chamado abre do mesmo jeito. Detalhes: `docs/FRENTE-203.md`, seção 2.
