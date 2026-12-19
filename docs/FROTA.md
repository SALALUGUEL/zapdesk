# 🚗 Frota e manutenção

Menu lateral **🚗 Frota**. Mostra cada veículo da locadora: com quem está, quando faz a próxima revisão, o que foi gasto com ele e o que está vencendo (IPVA, licenciamento, seguro).

## Quem pode o quê

| Permissão | Quem tem | O que libera |
|---|---|---|
| `frota.ver` | todo atendente | ver veículos, pendências, agenda e detalhes |
| `frota.editar` | administrador, ou quem tiver **Edita frota** ligado em Ajustes › Usuários | cadastrar e editar veículos, lançar manutenções, registrar saídas e devoluções, importar a planilha |

## Abas

- **Veículos**: lista com situação (Disponível, Locado, Reservado, Em manutenção, Sinistrado, Uso interno, Inativo, Vendido), com quem está, km, próxima revisão e pendências. Clique num cartão do alto para filtrar.
- **Pendências**: o que precisa de ação, com os vencidos primeiro:
  - revisão chegando (faltando 1.000 km ou 15 dias) ou já vencida;
  - IPVA, licenciamento ou seguro vencendo em até 30 dias, ou já vencidos;
  - devolução atrasada (a data prevista já passou e o carro não voltou).
- **Agenda**: saídas, devoluções previstas e manutenções agendadas dos próximos dias. Devoluções e manutenções atrasadas também aparecem.
- **🔧 Ordens de serviço** (só quem tem a permissão): OS de manutenção com oficina, orçamento, aprovação, execução e custo. Veja [MANUTENCAO.md](MANUTENCAO.md). O detalhe de cada veículo mostra as OS dele e o botão **➕ Abrir OS**.
- **🛡️ Sinistros e seguros** (só quem tem a permissão): apólices com alerta de vencimento e sinistros com andamento, decisões humanas e carro "Sinistrado". Veja [SINISTROS.md](SINISTROS.md). O detalhe de cada veículo mostra as apólices e os sinistros dele. O vencimento do seguro do carro acompanha a apólice ativa mais longa.
- **Importar planilha**: veja abaixo.

O selo vermelho no botão 🚗 do menu conta as pendências. Elas também aparecem no **📊 Painel** (Comercial), no grupo "Agora".

## Revisão

- Cada veículo tem "revisão a cada X km ou Y meses". Se o campo ficar vazio, vale **10.000 km ou 12 meses**.
- A próxima revisão é a última revisão mais esse intervalo, pelo que vencer primeiro: km ou data.
- Lançar uma manutenção do tipo **Revisão** como **Feita** atualiza a "última revisão" sozinho.
- Os outros tipos (preventiva, corretiva, pneus, funilaria) entram no histórico e no custo, mas não contam como revisão.

## Km

O km do veículo é atualizado na saída, na devolução, ao lançar uma manutenção e na importação da planilha. **O km só sobe**: um lançamento antigo com km menor não volta o hodômetro.

## Saída e devolução

- **Saída**: registra com quem o carro está. Os tipos são locação, carro reserva ou substituto, e uso interno. O carro passa a **Locado** ou **Uso interno**.
  - Não dá para registrar uma segunda saída antes da devolução.
- **Reserva**: com data futura, o carro fica **Reservado**. Quando ele sair de fato, registre a saída e a reserva é fechada sozinha.
- **Devolução**: informe o km (não pode ser menor que o da saída) e se o carro volta **Disponível** ou vai para **Manutenção**.
- Se informar o CPF/CNPJ de um cliente que já está no CRM, o registro fica ligado ao cadastro dele.

### Saída ligada à reserva (check-out / check-in)

- No formulário **🔑 Registrar saída** há o campo **Pedido de reserva / contrato**, com os pedidos **aprovados, aguardando pagamento ou confirmados** que ainda não tiveram saída de locação. ★ marca os da mesma categoria do carro; se houver um só da categoria começando hoje, ele já vem escolhido.
- Escolhido o pedido, o sistema preenche cliente, CPF/CNPJ, WhatsApp, devolução prevista e o nº do contrato (ou o código do pedido), e liga a saída ao pedido e ao contrato ativo dele. Dá também para ligar só pelo contrato (a API aceita `contract_id`; o pedido vem do contrato).
- Um pedido não sai em dois carros de **locação** ao mesmo tempo (registre a devolução antes); **carro reserva / substituto** pode ser ligado ao mesmo pedido.
- Uma **reserva de carro** (tipo "Reserva") ligada ao pedido passa o vínculo para a saída quando o carro sair.
- **Situação da locação:** o pedido de reserva **não** ganha estados novos (o fluxo comercial termina em "confirmada" e as vagas por categoria dependem disso). A situação é calculada pelas saídas ligadas: **aguardando retirada** → **em andamento** (carro com o cliente) → **concluída** (carro devolvido). Aparece no cartão do pedido, com km e vistorias (as vistorias se ligam à saída como sempre).
- **Obrigatório?** Por empresa, o administrador marca no próprio formulário "Exigir pedido de reserva ou contrato na saída de locação". **Padrão: não obrigatório** (a operação atual não trava). Ligado, a saída de **locação** sem pedido exige **justificativa** (mínimo 10 letras), que fica gravada na saída, aparece no histórico de uso e vai para a auditoria (`frota.saida_sem_reserva`). Uso interno, carro substituto e reserva de carro não exigem.
- Só funcionário registra saída; o Lion não.

### Caução (pré-autorização no cartão ou manual)

No detalhe do carro, com o carro fora, aparece **🔒 Caução**: **Cartão** (gera o link de pré-autorização do Asaas para o
cliente; precisa de CPF/CNPJ na saída) ou **dinheiro / Pix / depósito** recebido no balcão (só registro). Depois da
devolução, o cartão continua mostrando a caução da última locação para o financeiro **capturar** (total ou parte, com
motivo) ou **liberar/devolver**. Capturar e liberar são decisões de pessoa com **Financeiro: editar** (o Lion nunca).
Autorização a 48 h ou menos de expirar (ou expirada) com o carro fora vira pendência do carro. Sem a chave do Asaas, o
cartão aparece "aguardando P-05". Detalhes: docs/PAGAMENTOS.md › "Caução no cartão".

## Importar a planilha do sistema de locação

1. No sistema de locação, exporte a listagem de veículos em **Excel (.xlsx)**.
2. Em 🚗 Frota › 📤 Importar planilha, escolha o arquivo.
3. Clique em **🔍 Conferir antes**. O sistema mostra quantos veículos seriam cadastrados ou completados, sem gravar nada.
4. Se estiver certo, clique em **📤 Importar**.

As colunas são reconhecidas pelo título, em qualquer ordem: **Placa** (obrigatória), Marca, Modelo, Versão, Ano (de "2022/2023" fica 2023), Cor, Renavam, Chassi, KM / Hodômetro, Categoria / Grupo, Situação / Status, Filial / Unidade, Vencimento IPVA, Licenciamento. A coluna Filial / Unidade vai para o campo de texto "Filial"; a **Unidade** do cadastro (usada para restringir funcionários às suas unidades, docs/EMPRESAS.md) é escolhida no formulário do carro.

O que acontece com cada placa:

- **Placa nova**: o veículo é cadastrado.
- **Placa que já existe**: só os campos vazios são preenchidos. Nada é apagado.
  - O km só é trocado se o da planilha for maior.
  - A situação segue a planilha, porque é o sistema de locação que sabe quem está com o carro. A exceção é um carro **Em manutenção** aqui, que não volta para Disponível pela planilha.
- **Linha sem placa válida**: é ignorada e listada no resultado.

## Combustível, pedágio e entregas (M12)

- **Aba ⛽ Combustível e pedágio**: abastecimentos com consumo (km/l entre tanques cheios) e alertas; pedágios ligados a quem estava com o carro, com "repassar ao cliente"; importação CSV/XLSX do arquivo da operadora, sem duplicar.
- **Aba 🚚 Entregas e retiradas**: agenda por dia, com motorista e situação (agendada → em rota → concluída / cancelada). Exige `logistica.ver`.
- **Km do carro**: abastecimentos e entregas/retiradas concluídas também sobem o km, só se for maior.
- **Capacidade do tanque**: campo opcional "Tanque (litros)" em Editar dados (`fleet_vehicles.tank_liters`, migração 054).
- **Detalhe do veículo**: bloco com consumo médio, último consumo, custo do mês e últimos abastecimentos.

Veja [COMBUSTIVEL-LOGISTICA.md](COMBUSTIVEL-LOGISTICA.md).

## Ligação com o resto do ZapDesk

O detalhe do veículo lista as solicitações do site (📥) e os pedidos de manutenção do robô do WhatsApp com a mesma placa.

## API

`/api/frota`, com login:

| Método | Caminho | Permissão |
|---|---|---|
| GET | `/meta`, `/resumo`, `/veiculos?q=&status=&alert=sim`, `/veiculos/:id`, `/agenda?from=&days=` | `frota.ver` |
| POST | `/veiculos` | `frota.editar` |
| PUT | `/veiculos/:id` | `frota.editar` |
| POST | `/veiculos/:id/servicos` | `frota.editar` |
| PUT | `/servicos/:id` | `frota.editar` |
| POST | `/veiculos/:id/saida` | `frota.editar` |
| POST | `/usos/:id/devolucao` | `frota.editar` |
| GET | `/checkout/config` | `frota.ver` |
| PUT | `/checkout/config` `{exige_reserva}` | administrador |
| GET | `/checkout/candidatos?vehicle_id=` (pedidos para escolher na saída) | `frota.editar` |
| GET | `/checkout/reserva/:id`, `/checkout/contrato/:id` (saídas, devoluções, km e vistorias) | `frota.ver`, `reservas.ver` ou `contratos.ver` |
| POST | `/importar` (multipart `file`, `dry_run=1` só confere) | `frota.editar` |

As tabelas são `fleet_vehicles`, `fleet_services` e `fleet_uses` (migração `030_frota`). A saída ligada à reserva usa `POST /veiculos/:id/saida` com `reservation_id`, `contract_id` e `link_justification` (colunas de `fleet_uses` da migração `070_contrato_emissor_checkout`, em `src/frota/checkout.js`).
