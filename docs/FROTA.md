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
| POST | `/importar` (multipart `file`, `dry_run=1` só confere) | `frota.editar` |

As tabelas são `fleet_vehicles`, `fleet_services` e `fleet_uses` (migração `030_frota`).
