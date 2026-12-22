# Locações — SAL RENT (migrações 086 e 102)

Operação da locação depois da reserva aprovada: disponibilidade, bloqueios, prorrogação, lista de espera e fechamento na devolução.
Código: `src/rent/locacoes.js`, `src/rent/fechamento.js`, `src/rent/troca.js` e `src/rent/config.js` (102), `src/rent/routes.js` (API `/api/rent`), tela `public/rent.js`. Avisos do cliente: `src/core/avisos-cliente.js`. Testes: `test/rent-locacoes.test.js` e `test/rent-rodada2.test.js`.

## Onde fica
- **🦁 Comercial › 🗓️ Locações**, com as abas 🗺️ Disponibilidade, 🧾 Fechamento, ⏩ Prorrogações, 🔁 Trocas, ⏳ Lista de espera, ⛔ Bloqueios, ⚙️ Regras, 🔧 Opções e 👥 Quem pode (só administrador).
- **Comercial › Pedidos › (pedido aprovado ou confirmado)**: cartão **🗓️ Locação**, com os botões ⏩ Prorrogar, 🔁 Trocar categoria e 🧾 Conferir e fechar, e a 🏢 unidade do pedido.
- **Comercial › Pedidos › (qualquer pedido)**: cartão ⚠️ quando o cliente tem restrição interna ativa no CRM.

## Permissões
| Ação | Permissão |
|---|---|
| Ver mapa, bloqueios, prorrogações, fechamentos e lista de espera | `reservas.ver` |
| Pedir prorrogação, lista de espera (incluir, avisado, desistiu, converter) | `reservas.criar` |
| Decidir prorrogação e troca de categoria | `reservas.aprovar` |
| Pedir troca de categoria; informar a unidade do pedido | `reservas.criar` |
| Opção "tarifa semanal/mensal" | `precos.gerenciar` |
| Opção "mapa pela Frota" | `locacoes.gerenciar` |
| Emitir o aditivo de prazo/troca de veículo junto com a aprovação | `contratos.emitir` |
| Lançar a cobrança da prorrogação ou da troca no Financeiro | `financeiro.editar` |
| Bloquear e desbloquear vagas | `locacoes.gerenciar` (nova) |
| Fechar e cancelar fechamento | `locacoes.fechar` (nova) |
| Regras de devolução | `precos.gerenciar` |

`locacoes.gerenciar` e `locacoes.fechar` são **só de pessoas** (HUMAN_ONLY). O Lion não pede prorrogação, não decide, não bloqueia, não fecha e não mexe na lista de espera: todas essas funções recusam quem não é funcionário.

## Mapa de disponibilidade
- Mostra cada categoria por dia, no horário de Cuiabá, de 1 a 62 dias.
- **Frota** = soma das unidades dos veículos ativos da Tabela de preços. É a mesma conta da aprovação de reservas.
- **Livres** = frota − bloqueados − reservados.
  - Reservados = pedidos aprovados dentro da validade e pedidos confirmados.
  - Pedidos em análise aparecem como `+N?`, mas ainda não ocupam vaga.
  - ⏳ = clientes na lista de espera.
- Livre negativo é **overbooking** e entra na lista de alertas, com os códigos dos pedidos.
- Por padrão a frota é contada por empresa, pela Tabela de preços (que não tem unidade). Para contar pela Frota e ver por unidade, veja "Mapa pela Frota e por unidade" abaixo.

## Bloqueios
- O bloqueio tira N carros de uma categoria num período. Exemplos: revisão programada, evento, carro separado para contrato público.
- Precisa de motivo com pelo menos 5 letras. A remoção pede motivo e nunca apaga o registro.
- `availability()` em `src/lion/reservations.js` desconta os bloqueios. Isso vale para:
  - a aprovação humana de pedidos;
  - a conferência do Lion;
  - a prorrogação.
- Quando um bloqueio deixa reservas já aprovadas sem carro, o sistema **avisa** (overbooking) e não cancela nada.

## Prorrogação
1. No cartão do pedido, o funcionário informa a nova devolução. O sistema simula sem gravar e mostra:
   - o valor dos dias a mais;
   - se há carro livre no período a mais.
2. **Valor:** total(novas diárias) − total(diárias atuais), calculado com os **preços congelados** da proposta aprovada:
   - diária e km do pacote, com o desconto progressivo do motor de preços;
   - proteção proporcional por dia;
   - adicionais por dia × dias a mais.

   Adicionais únicos não mudam com os dias.
3. Só pode haver uma prorrogação pendente por pedido.
4. **Decisão:** quem aprova reservas decide, sempre com justificativa.
   - Sem vaga, só aprova com **overbooking consciente** e uma explicação de pelo menos 10 letras.
   - Aprovada, muda a devolução prevista do pedido (`reservation_requests.end_at`, que é o que ocupa a vaga) e da saída do carro em aberto (`fleet_uses.end_date`). A proposta, a versão e o hash não mudam.
   - Opcional na aprovação: emitir o **aditivo de prazo** (`alteracao_prazo`, só para contrato aceito ou assinado) e lançar a **conta a receber em aberto** (`source = rent_prorrogacao`).
5. Tudo fica no histórico do pedido e na auditoria.
6. Locação já fechada não aceita prorrogação.

## Fechamento da locação
Só aparece na fila "A fechar" o pedido aprovado ou confirmado que já teve saída de carro na Frota (`fleet_uses` de locação ou substituto, ligadas ao pedido ou ao contrato) e cujos carros foram todos devolvidos.

O sistema monta a conferência a partir do que já está registrado:

| Linha | De onde vem |
|---|---|
| Diárias extras por atraso | Devolução real informada × devolução prevista. Atraso dentro da **tolerância** cadastrada não cobra. Fora dela, cobra diária, km do pacote, proteção por dia e adicionais por dia da proposta congelada, sem desconto. |
| Temporada nas diárias extras (121) | Só com a opção `rent_temporada_cotacao` ligada. Cada diária de atraso (retirada + diárias contratadas + i, horário de Cuiabá) que cai numa temporada/feriado cadastrado recebe o % da temporada sobre a diária da proposta. Linha própria (crédito se a temporada for de desconto). Desligada, ou sem temporada nesses dias, a conferência e o hash ficam exatamente como antes. |
| Devolução antecipada (crédito) | Mostra a diferença pelo preço congelado, mas **não sugere valor**. Quanto devolver depende do contrato e da política da empresa: a pessoa informa (0 = não devolve). |
| Km excedente | Soma dos km das saídas/devoluções × franquia do pacote. A franquia é km/dia × o maior número entre as diárias contratadas e as cobradas; km livre não tem franquia. O preço é o do km excedente da proposta ou, se faltar, o da categoria. |
| Reabastecimento | Vistoria de saída × devolução da mesma saída. Os oitavos de tanque que faltaram × o valor por 1/8 das Regras. |
| Avarias | Itens que pioraram da vistoria de saída para a de devolução. Cada um precisa de valor informado (0 = não cobra). |
| Lavagem | Só se marcada. Usa o valor das Regras. |
| Taxa de entrega/retirada | A informada no pedido (fica fora da proposta). Se já foi cobrada, ponha 0 e justifique. |
| Itens avulsos | Cobrança ou crédito digitado pela pessoa. |

- **Linha sem valor cadastrado fica "a informar"** e trava a confirmação. Nenhum preço é inventado.
- Mudar um valor sugerido exige **justificativa**.
- **Confirmar** (`locacoes.fechar`) faz o seguinte:
  - congela as linhas com SHA-256 (`rent_closings`);
  - registra no histórico do pedido e do contrato;
  - lança **uma conta a receber EM ABERTO** no Financeiro com o valor líquido (`source = rent_fechamento`, `source_ref = fech:<id>`). Ela leva a placa e entra na rentabilidade do carro.
- Crédito maior que as cobranças não gera lançamento: o fechamento mostra o crédito a acertar pelo Financeiro.
- Nada é cobrado, enviado ao cliente nem devolvido sozinho.
- **Cancelar o fechamento** exige motivo. A conta em aberto é cancelada junto. Se já foi paga, o cancelamento é recusado: trate o estorno no Financeiro primeiro. Depois de cancelado, o pedido volta para a fila.
- O saldo informativo é: contratado (aprovado + prorrogações aprovadas) + cobranças − créditos − pagamentos online confirmados.

## Regras de devolução (⚙️ Regras)
- Há uma linha **padrão da empresa** e uma por categoria. A da categoria vale sobre a padrão; campo em branco usa a padrão.
- Campos:
  - combustível por 1/8 de tanque;
  - lavagem;
  - lavagem especial;
  - tolerância de atraso em minutos (0 a 1440).
- Começam vazios. Sem valor, a linha do fechamento fica "a informar".

## Lista de espera
- Guarda o cliente, a categoria e o período desejado. Com CPF/CNPJ, liga ao cadastro do CRM.
- Mostra **✅ vaga** quando abre lugar (pela mesma conta da aprovação). Ninguém é avisado sozinho: a pessoa avisa e marca "Avisado".
- **Converter** cria um pedido de reserva com o veículo e o pacote escolhidos. O pedido segue o fluxo normal (aguardando análise humana) e o registro fica "convertido".

## Opções (🔧, migração 102) — todas DESLIGADAS por padrão
Guardadas por empresa em `company_settings`. Desligadas, nada muda (há teste provando). A decisão de ligar é do dono; toda mudança vai para a auditoria (`locacao.opcao`).

| Chave | O que faz quando ligada | Quem liga |
|---|---|---|
| `rent_tarifa_periodo` | Cotação usa a tarifa semanal/mensal do veículo (regra em `docs/REGRAS-DE-PRECIFICACAO.md`) | `precos.gerenciar` |
| `rent_capacidade_frota` | Mapa de disponibilidade conta os carros da Frota e permite filtrar por unidade | `locacoes.gerenciar` |
| `rent_temporada_cotacao` (110) | Cotação aplica as temporadas/feriados da Precificação (ver `docs/PRECIFICACAO.md`). Desde a 115, vale também na prorrogação, na devolução antecipada e na troca de categoria; desde a 121, nas diárias extras por atraso do fechamento. | `precos.aprovar` |

## Aviso de restrição do cliente (102)
- Quando o cliente tem restrição **ativa** no CRM (`restrictionAlert()` de `src/crm/relacionamento.js`, pelo cadastro ou pelo CPF/CNPJ), aparece um aviso com a categoria da restrição:
  - no detalhe do pedido e na confirmação de **Aprovar**;
  - na emissão do contrato (`GET /api/contracts/precheck/:id` devolve `avisos_cliente`).
- **Só avisa: nunca bloqueia.** Não entra em `blockers` nem em `pending` do contrato.
- Fica registrado que a pessoa decidiu ciente: evento `aprovado_ciente_aviso` no histórico do pedido e "Emitido ciente: …" no histórico do contrato.
- O motivo detalhado da restrição continua só na ficha do cliente (CRM).
- Ligação sem import cruzado: o CRM entra como "fornecedor" em `src/core/avisos-cliente.js` (registrado por `src/rent/config.js`); reservas e contratos só leem.

## Troca de categoria (🔁, migração 102)
1. No cartão do pedido aprovado/confirmado (com ou sem carro na rua), o funcionário escolhe um veículo de **outra** categoria e a partir de quando. O sistema simula sem gravar.
2. **Valor:** total do período inteiro com o veículo novo − total com os **preços congelados** (mesmo pacote de km, proteção, adicionais por dia e desconto progressivo), × diárias que faltam ÷ diárias totais.
   - O veículo novo usa a Tabela de preços do momento do pedido de troca; esses preços ficam congelados no registro (`calc_json.detail.new_quote`).
   - Positivo = **upgrade** (acréscimo); negativo = **downgrade** (redução).
3. Uma troca pendente por pedido. Quem aprova reservas decide, com justificativa:
   - escolhe o **valor final** (0 = cortesia / não devolve); mudar o valor calculado pede justificativa de pelo menos 10 letras;
   - sem carro livre na categoria nova no período restante, só com **overbooking consciente** (explicação de pelo menos 10 letras);
   - opcional: **aditivo** "Troca de veículo" (`contratos.emitir`, contrato aceito/assinado) e, em upgrade, **conta a receber em aberto** (`source = rent_troca`, `financeiro.editar`);
   - downgrade: o crédito decidido fica registrado para o Financeiro acertar (nada é devolvido sozinho).
4. Aprovada: o pedido passa a ocupar a categoria nova (`category_id`/`model_id`). A proposta aprovada, a versão, o hash e o contrato **não mudam**. Se o carro está com o cliente, o sistema lembra de registrar a troca do carro na Frota.
5. Depois de uma troca aprovada, **prorrogação, fechamento e nova troca** usam os preços congelados na troca (`effectiveQuote()`). O fechamento soma as trocas aprovadas no contratado (`changes_cents`).

## Mapa pela Frota e por unidade (102, opção `rent_capacidade_frota`)
- **Desligada (padrão):** o mapa é exatamente o de sempre (Tabela de preços); pedir `unit_id` responde `OPCAO_DESLIGADA`.
- **Ligada:**
  - frota de cada categoria = carros da Frota fora de inativo, vendido e sinistrado, ligados à categoria pelo código, nome ou apelidos da Precificação (`fleetMatches`). Em manutenção contam, e aparecem com 🔧;
  - a coluna "Tabela" mostra as unidades da Tabela de preços, para comparar;
  - carros cuja categoria não casa com nenhuma aparecem num aviso, para acertar o cadastro ou os apelidos;
  - filtro **Unidade**: só os carros, os pedidos e os bloqueios daquela unidade. Pedido conta pela unidade informada ou, sem ela, pela unidade de retirada. A lista de espera não tem unidade e não entra no filtro;
  - funcionário restrito às suas unidades só vê as dele (outra → 404).
- **A aprovação de pedidos continua usando a Tabela de preços** nos dois casos. Mudar isso é outra decisão do dono.

## Unidade do pedido e do contrato (102)
- Colunas novas e opcionais: `reservation_requests.unit_id` e `contracts.unit_id`.
- No cartão 🗓️ Locação, 🏢 Unidade › Alterar (`reservas.criar`) grava no pedido e no contrato ativo. Fica no histórico e na auditoria (`locacao.unidade_informada`). Restrito só escolhe as suas unidades.
- Unidade efetiva = a informada; sem ela, a de retirada (`pickup_unit_id`). Para filtros (BI), use as expressões exportadas por `src/rent/config.js`:
  - `RESV_UNIT_SQL` = `COALESCE(r.unit_id, r.pickup_unit_id)`;
  - `CONTRACT_UNIT_SQL` = `COALESCE(k.unit_id, r.unit_id, r.pickup_unit_id)`.

## Banco (086, só acrescenta)
- `rent_rules`
- `rent_blocks`
- `rent_extensions`
- `rent_waitlist` (`086_rent_locacoes`)
- `rent_closings` (`086_rent_fechamento`)
- 102: `rent_category_changes` (`102_rent_troca`); `reservation_requests.unit_id` e `contracts.unit_id` (`102_rent_unidade`)

## API (`/api/rent`)
- `GET /meta`
- `GET /disponibilidade?from=AAAA-MM-DD&days=N[&unit_id=]` (`unit_id` só com a opção do mapa pela Frota ligada)
- `GET /opcoes`, `PUT /opcoes/:key` `{ on }` (102)
- `GET /trocas?status=`, `GET /reservas/:id/trocas`, `POST /reservas/:id/trocas[/simular]`, `POST /trocas/:id/decidir|cancelar` (102)
- `GET|PUT /reservas/:id/unidade` (102)
- `GET|PUT /regras[/:categoryId]`
- `GET|POST /bloqueios`
- `POST /bloqueios/:id/remover`
- `GET /prorrogacoes?status=`
- `GET /reservas/:id/prorrogacoes`
- `POST /reservas/:id/prorrogacoes[/simular]`
- `POST /prorrogacoes/:id/decidir|cancelar`
- `GET /fechamentos`, que traz também `a_fechar`
- `GET /fechamentos/:id`
- `POST /fechamentos/:id/cancelar`
- `POST /reservas/:id/fechamento[/simular]`
- `GET|POST /espera`
- `POST /espera/:id/situacao|converter`

## Fora deste módulo (pendências)
- **Ligar a tarifa semanal/mensal** (opção pronta, desligada) e definir se a regra é esta ou outra ("o menor entre os dois"): decisão do dono. **Temporadas** da Precificação na cotação, prorrogação, devolução antecipada e troca: opção pronta (desligada); ligar é decisão do dono.
- **Ligar o mapa pela Frota** (opção pronta, desligada) e decidir se a **aprovação** também passa a contar os carros da Frota/unidade: decisão do dono.
- **Unidade preenchida sozinha** na criação do pedido (pela unidade do atendente ou do carro): hoje vem da retirada ou é informada no cartão.
- **Uso da unidade nos indicadores do BI** (pedidos/contratos por unidade): as expressões SQL estão prontas; ligar nos relatórios é da frente BI.
- **Política de devolução antecipada** e **franquia de avaria por proteção:** dependem do jurídico/dono. Hoje a pessoa informa o valor.

## Locação RAC: Tarifas Acordo, pessoas e papéis, balcão, taxa administrativa (169)

Paridade com o LOCAVIA (manuais 07, 12 e 17). Código: `src/rent/rac-locavia.js`, migração `169_rac` (só acrescenta). Não mexe no Faturamento (frente 168) nem cria contrato master (frente 167).

**Decidido pelo dono em 21/12/2026:**
- A SAL opera Fleet/CaaS e locação diária desde o começo.
- A taxa administrativa padrão é **20%**, sempre. A equipe autorizada muda por empresa (`precos.gerenciar`) e por cliente (`precos.acordos`).
- O desconto máximo depende da alçada e parte de **10%**. Acima disso, quem confirma é a alçada superior.

- **Tarifas Acordo** (`rac_tariff_agreements`): preço combinado com o cliente, em diária fixa ou em percentual sobre a de balcão, por modelo, por grupo ou geral, com validade. O acordo tem prioridade sobre a tarifa de balcão (modelo > grupo > geral) e vale quando a reserva tem cliente (balcão, botão "Cotar" do CRM ou API). Ele fica gravado na cotação da reserva. O progressivo por período e a sazonalidade não somam ao acordo, a não ser que o acordo marque "acumular progressivo" (desligado por padrão). Só pessoas criam acordos (`precos.acordos`, HUMAN_ONLY).
- **Pessoas e papéis no contrato** (`rac_parties`): 1º e 2º condutor, assegurado, avalista, fiador e responsável financeiro. Vão no HTML do contrato (variável `{{partes}}` ou, se o modelo não tiver a variável, uma lista no fim antes do hash). Depois de emitido o contrato, não mudam.
- **Contrato de balcão sem reserva prévia:** `POST /api/rent/rac/balcao` cria a reserva implícita, grava as pessoas, aprova e emite o contrato numa única transação: ou faz tudo, ou nada. A pessoa precisa de `reservas.criar`, `reservas.aprovar` e `contratos.emitir`. O Lion não usa essa rota.
- **Desconto máximo por grupo de usuários** (`rac_discount_limits`): o limite é por perfil de acesso, com uma linha "*" para todos. Sem linha cadastrada, vale 10%. O administrador não tem limite. No fechamento, desconto acima do limite é recusado (`DESCONTO_ACIMA_DO_LIMITE`).
- **Taxa administrativa no fechamento:** linha "taxa_administrativa" calculada sobre a soma das cobranças do fechamento, com o % do cliente ou, se ele não tiver, o da empresa (20%). O valor pode ser ajustado com justificativa, como as demais linhas. A base "cobranças do fechamento" foi decisão da equipe técnica.

API (`/api/rent/rac`): `GET /config`, `PUT /config/taxa-administrativa`, `PUT /config/desconto-maximo`, `GET|PUT /clientes/:id/taxa-administrativa`, `GET /meu-desconto`, `GET|POST /acordos`, `PUT /acordos/:id`, `POST /acordos/:id/desativar`, `GET|POST /reservas/:id/partes`, `PUT /reservas/:id/partes/:pid`, `POST /balcao`.

**182 (decisões delegadas de 22/12/2026, `docs/DECISOES-2026-12-21.md` § 9 e 10):** a Tarifa Acordo com **diária fixa** também passa pela alçada de desconto (diária de tabela − diária fixa, em %; sem diária de tabela, só o administrador grava) e o **crédito avulso** do fechamento soma ao desconto para a conferência da alçada.

## Mapa, kanban, veículo da reserva e exportação (174)

Arquivos: `src/reservas-174.js` (migração `174_a_reservas_veiculo`, só acrescenta colunas), `public/frente174.js`, `public/css/174.css`.
Testes: `test/174-reservas.test.js`.

- **Tipo da reserva e veículo** (cartão "🚗 Tipo da reserva e veículo" no detalhe do pedido): *por grupo* (qualquer carro da
  categoria — o padrão), *por modelo* (o cotado) ou *por veículo* (placa definida). "🔎 Escolher veículo" lista os carros da
  categoria do pedido, livres primeiro, com os conflitos do período (outra reserva com o mesmo carro separado, uso/saída na Frota,
  manutenção agendada). Pela placa aparece também carro de outro grupo, só para conferir: **não** se separa carro de outra
  categoria (409 `OUTRA_CATEGORIA` — mudar categoria é a 🔁 troca de categoria). Carro ocupado: 409 `VEICULO_OCUPADO`. Depois que
  o carro saiu na Frota (`fleet_uses.reservation_id`, locação/substituto) não se troca por aqui (409 `JA_SAIU`). Pedido
  cancelado/rejeitado/expirado: recusado. Separar o carro **não** mexe na proposta travada (versão/hash) nem na aprovação; fica no
  histórico do pedido (`veiculo_definido` / `tipo_reserva`) e na auditoria (`reserva.veiculo`). Só funcionário com
  `reservas.criar` — o Lion não.
- **Mapa de reservas** (🗓️ Locações › 🗂️ Mapa de reservas): uma linha por carro (o separado na reserva ou o que saiu na Frota) e,
  sem carro, uma por grupo; 1 a 62 dias; filtros **empresa (CNPJ)**, **grupo**, **modelo** e **veículo**; opção de mostrar os
  pedidos em análise. ⚠️ marca duas reservas no mesmo carro ao mesmo tempo. Clique abre o pedido.
- **Kanban** (📋 Kanban de reservas): *Entregas* pela data de retirada — aguardando confirmação (aprovada/aguardando pagamento),
  confirmadas, pendentes (hoje ou atrasadas), concluídas (carro saiu), canceladas; *Devoluções* pela devolução prevista —
  previstas (carro com o cliente; atrasada aparece mesmo antes do período), aguardando fechamento (devolvido sem 🧾 fechamento
  `fechado`), concluídas. O quadro só mostra: as ações continuam no pedido, na Frota e no Fechamento.
- **Lista e exportação** (📄): mesmos filtros + período e situação; ⬇️ Excel (CSV `;` com BOM, fórmulas neutralizadas) e ⬇️ PDF
  (até 1000 linhas). Cada exportação fica na auditoria (`reservas.exportadas`).
- Escopo de unidade respeitado em tudo (usuário restrito só vê reservas/carros das suas unidades; placa fora do escopo some).

API `/api/reservas-174` (sessão de funcionário; ver = `reservas.ver`): `GET /meta`, `GET /mapa?from&days&entity_id&category_id&model_id&vehicle_id&incluir_analise`,
`GET /kanban?filtro=entregas|devolucoes&from&to&…`, `GET /lista`, `GET /lista.csv`, `GET /lista.pdf`,
`GET /veiculos-disponiveis?reservation_id&plate&model`, `GET|PUT /reservas/:id/veiculo` (`{ kind, vehicle_id }`, PUT exige `reservas.criar`).

Pendências: no LOCAVIA "confirmada" no kanban pode significar só "pagamento recebido" — aqui ficou uma coluna à parte
"Aguardando confirmação" para aprovada/aguardando pagamento (o dono confirma se quer juntar); anexos, impressão e envio por
e-mail da reserva **feitos na frente 175** (abaixo); excluir reserva continua fora (no SAL o pedido é cancelado, nunca apagado).

## Anexos, PDF e e-mail da reserva (175, P-174d)

Arquivos: `src/reservas-175.js` (migração `175_b_reserva_anexos_email`: tabelas `reservation_attachments` e `reservation_emails`,
só acrescenta), `public/frente175.js`, `public/css/175.css`. Testes: `test/175-reserva-docs.test.js`.

Cartão "📎 Anexos, PDF e e-mail" no detalhe do pedido:
- **Anexos**: CNH, documento de identidade, comprovante de endereço, comprovante de pagamento ou outro (foto JPG/PNG/WEBP ou PDF,
  até 15 MB). Guardados **cifrados** com a chave e na pasta dos documentos do CRM (`DATA_DIR/docs`, já no backup de arquivos).
  Ver: `reservas.ver` (cada visualização na auditoria `reserva.anexo_visualizado`); anexar e retirar (com motivo): `reservas.criar`.
  Retirar mantém o registro e o arquivo; **apagar o arquivo só o administrador**. Mesmo arquivo repetido é recusado. LGPD:
  anonimizar o cliente apaga os arquivos das reservas dele. Histórico do pedido (`anexo_incluido`, `anexo_retirado`, `anexo_apagado`).
- **🖨️ PDF da reserva**: cliente, veículo, período, tipo da reserva/carro separado (174), local de retirada/devolução (074) e os
  **mesmos valores e aviso da proposta do WhatsApp** (`proposalText`) — nenhuma regra comercial nova. Logo oficial SAL
  (`docs/MARCA-SAL.md`); emissor Pantanal (unidade do pedido) sai sem a marca. Empresa emissora = a da unidade do pedido (ou
  da loja de retirada); sem unidade, a padrão do grupo. Auditoria `reserva.pdf`.
- **✉️ Enviar ao cliente**: o PDF (e até 4 anexos escolhidos) pelo `sendMail` (texto + HTML com a marca, frente 173), para o
  e-mail do pedido ou o informado. **Só pessoa** com `reservas.criar`, clicando — nunca automático e nunca o Lion (que tem
  `reservas.criar`: a checagem de pessoa é explícita, com teste). Sem SMTP: 409 `SMTP_NAO_CONFIGURADO` ("O e-mail do sistema não
  está configurado… Nada foi enviado ao cliente."), nada registrado. Cada envio/falha em `reservation_emails`, no histórico
  (`email_enviado`) e na auditoria (`reserva.email_enviado` / `reserva.email_falhou`).
- Escopo de unidade: fora das suas unidades o pedido não existe (404); outra empresa: 404.

API `/api/reservas-175`: `GET /reservas/:id/documentos`, `GET|POST /reservas/:id/anexos` (multipart `file`, `type`),
`GET /anexos/:aid/arquivo`, `POST /anexos/:aid/retirar` `{ motivo, apagar_arquivo? }`, `GET /reservas/:id/pdf[?baixar=1]`,
`POST /reservas/:id/email` `{ to?, mensagem?, anexo_ids? }`.

Pendências: SMTP de produção (P-10, dono) para o envio por e-mail funcionar.

### PDF da reserva pelo WhatsApp (frente 176)
No cartão "📎 Anexos, PDF e e-mail" do pedido, o botão **📲 Enviar PDF pelo WhatsApp** manda o mesmo PDF do Imprimir, **como
documento**, na conversa ligada ao pedido ou no número informado (vem preenchido com o telefone do pedido).
- **Só por ação de uma pessoa** com "Reservas: criar", com confirmação na tela. O Lion e as automações nunca enviam.
- Sem WhatsApp conectado: 409 `WHATSAPP_DESCONECTADO` — "O WhatsApp não está conectado. Conecte o WhatsApp em Ajustes (leia o
  QR Code) e tente de novo. Nada foi enviado ao cliente." Número sem WhatsApp → `SEM_WHATSAPP`; falha do envio → 502.
- O WhatsApp é da empresa principal: empresa licenciada recebe 403 `WHATSAPP_DA_EMPRESA_PRINCIPAL` (usa o e-mail).
- Fica no histórico do pedido (quem, quando, para onde — número mascarado na lista) e na auditoria
  `reserva.whatsapp_pdf_enviado` / `reserva.whatsapp_pdf_falhou`; a mensagem aparece na conversa do atendimento.
- API `/api/frente-176`: `GET|POST /reservas/:id/whatsapp` `{ confirmo: true, phone? }`. Banco (migração
  `176_e_reserva_whatsapp`): `reservation_whatsapp_sends`. Arquivos: `src/reservas-176.js`, `public/frente176.js`.
  Testes: `test/176-acabamentos.test.js` (WhatsApp de mentira, sem rede).
