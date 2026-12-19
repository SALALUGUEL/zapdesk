# Locações — SAL RENT (migração 086)

Operação da locação depois da reserva aprovada: disponibilidade, bloqueios, prorrogação, lista de espera e fechamento na devolução.
Código: `src/rent/locacoes.js`, `src/rent/fechamento.js`, `src/rent/routes.js` (API `/api/rent`), tela `public/rent.js`. Testes: `test/rent-locacoes.test.js`.

## Onde fica
- **🦁 Comercial › 🗓️ Locações**, com as abas 🗺️ Disponibilidade, 🧾 Fechamento, ⏩ Prorrogações, ⏳ Lista de espera, ⛔ Bloqueios, ⚙️ Regras e 👥 Quem pode (só administrador).
- **Comercial › Pedidos › (pedido aprovado ou confirmado)**: cartão **🗓️ Locação**, com os botões ⏩ Prorrogar e 🧾 Conferir e fechar.

## Permissões
| Ação | Permissão |
|---|---|
| Ver mapa, bloqueios, prorrogações, fechamentos e lista de espera | `reservas.ver` |
| Pedir prorrogação, lista de espera (incluir, avisado, desistiu, converter) | `reservas.criar` |
| Decidir prorrogação | `reservas.aprovar` |
| Emitir o aditivo de prazo junto com a aprovação | `contratos.emitir` |
| Lançar a cobrança da prorrogação no Financeiro | `financeiro.editar` |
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
- Limitação: a frota é contada por empresa, não por unidade, porque os veículos da Tabela de preços não têm unidade. O bloqueio pode guardar a unidade só como informação.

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

## Banco (086, só acrescenta)
- `rent_rules`
- `rent_blocks`
- `rent_extensions`
- `rent_waitlist` (`086_rent_locacoes`)
- `rent_closings` (`086_rent_fechamento`)

## API (`/api/rent`)
- `GET /meta`
- `GET /disponibilidade?from=AAAA-MM-DD&days=N`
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
- **Tarifa semanal/mensal e temporada aplicadas na cotação:** hoje a cotação usa diária × dias com desconto progressivo (`docs/REGRAS-DE-PRECIFICACAO.md`). As temporadas da Precificação geram só sugestão. Aplicar automaticamente depende de decisão do dono sobre a regra de preço.
- **Disponibilidade por unidade:** depende de ligar os carros da Frota (que têm unidade) à capacidade da categoria.
- **Política de devolução antecipada** e **franquia de avaria por proteção:** dependem do jurídico/dono. Hoje a pessoa informa o valor.
