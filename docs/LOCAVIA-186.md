# Cadastros LOCAVIA (frente 186)

Funções das telas do LOCAVIA que ainda não tinham lugar na SAL, levantadas na reauditoria linha a linha de
`docs/COMPARATIVO-LOCAVIA-SAL.md`. Tudo aqui é cadastro, registro e relatório: **nada gera cobrança, conta a pagar,
fatura ou mensagem ao cliente, e nada muda preço ou regra comercial.**

Código: `src/locavia-186.js` (API `/api/locavia-186`), tela `public/locavia-186.js`, migração
`186_locavia_complementos` (só cria tabelas e duas colunas), teste `test/186-locavia-complementos.test.js`.

## Onde fica

Menu de módulos › Operação › **🗂️ Cadastros LOCAVIA**. O aviso de feriado, a origem e o voucher também aparecem
dentro do pedido de reserva, em Comercial (bloco de documentos do pedido).

| Aba | O que faz | Quem vê | Quem altera |
|---|---|---|---|
| 🧭 Reservas | Origem comercial e voucher da reserva; aviso quando a retirada ou a devolução cai em feriado; ocorrências negativas (cancelamento, desistência, sem carro, preço) com relatório por motivo, CSV e PDF | Ver pedidos de reserva | Criar cotações e pedidos |
| 👥 Pessoas | Relatório de clientes, condutores e fornecedores com filtros, CSV e PDF; condutor principal do cliente; fornecedor novo (pessoa física ou jurídica) com dados fiscais e "Gerar cliente" | Ver clientes (CRM); fornecedores: Aprovar fornecedores ou Compras | Editar clientes; Aprovar fornecedores |
| 🚦 Multas | Tabela de infrações (código, descrição, gravidade, pontos, valor); recurso da multa (instância, entrada, limite, protocolo, resultado); órgão autuador ligado a um fornecedor | Ver a frota | Editar a frota |
| 🚗 Frota | Km em lote, histórico de km de cada carro, restrição aplicada ou removida em vários carros | Ver a frota | Editar a frota |
| 🛒 Compras | Itens do contrato com fornecedor (material/serviço, unidade, quantidade, valor unitário); pagamentos abertos por fornecedor com CSV e PDF | Ver o Jurídico (contratos); Ver o financeiro (pagamentos) | Gerenciar o Jurídico |
| 🖨️ Impressos | Fechamento da locação em PDF; OS em PDF (para a oficina) e listagem de OS em PDF/CSV; manutenção preventiva e planos em PDF; lista de notas de entrada em CSV/PDF | Ver pedidos de reserva; Ver manutenção; Ver a frota; Notas de entrada/Compras/Financeiro | — (só leitura) |
| 🗂️ Tabelas | Origens da reserva e motivos de ocorrência negativa | Ver pedidos de reserva | Gerenciar locações |

## Regras

- Só pessoas escrevem. O Lion e as rotinas não cadastram nem exportam nada aqui.
- Toda consulta é da empresa do usuário. Funcionário restrito a unidades só vê reservas, carros, multas e contas a
  pagar das unidades dele (fora disso a resposta é "não encontrado").
- Nada é apagado: itens de tabela, infrações e itens de contrato são desativados.
- **Km em lote** (comportamento do LOCAVIA adotado como padrão): só carro *Disponível* entra, porque carro na rua
  recebe o km na devolução; o km nunca desce; se um carro do lote tiver erro, nenhum é alterado.
- **Recurso da multa** é registro: não muda a situação nem a cobrança da multa (isso continua em Frota › Multas e no
  Faturamento).
- **Tabela de infrações**: os valores são os que a empresa digita. O sistema não traz a tabela oficial do CTB.
- **Dados fiscais do fornecedor** (inscrições, regime tributário) são só registro: o sistema não calcula nem retém
  imposto por eles — regra fiscal é do contador.
- **Fornecedor cadastrado pela equipe** já nasce "aprovado" (quem cadastra precisa da permissão de aprovar
  fornecedores). "Gerar cliente" cria o cliente no CRM ou liga ao que já existe com o mesmo CPF/CNPJ.
- **Aviso de feriado** usa o calendário de Ajustes › Horas úteis (feriados nacionais e de Cuiabá, quando ligados) e
  os feriados cadastrados pela empresa. Só avisa: não impede a reserva.
- **Pagamentos nos próximos 5 dias** (aba Multas): multas ainda não pagas ao órgão com vencimento em até 5 dias; as
  já vencidas também aparecem, marcadas.
- **Impressos** são só leitura e usam a mesma permissão e a mesma unidade da tela de origem. O fechamento impresso
  não é nota fiscal nem recibo. A lista de notas de entrada **não** é o "Excel Contábil" (layout do contador). Envio
  por e-mail não existe aqui (depende do SMTP, P-10).
- CSV com separador `;` e fórmulas neutralizadas; PDF com a marca da empresa.

## No celular (frente 191, P-185f)

Em telas de até 720 px o módulo não depende mais de rolagem lateral: a barra de abas dá lugar a um seletor **Aba**
(`#lv191TabSel`, uma opção por aba, inclusive as acrescentadas por `window.lv186.addTab`) e toda tabela do módulo
(`table.p170-table` dentro de `#lv186Body`) vira uma lista de cartões — `public/locavia-186.js` copia o cabeçalho de
cada coluna para `data-l` da célula e `public/css/191.css` desenha o cartão (mesmo padrão de `fr-mcards` da Frota). No
computador nada muda. O despachante de abas tem teste de tela com DOM simulado (`test/191-locavia-abas.test.js`): aba
própria é chamada sem argumento; aba de `addTab` recebe a área.

## Rotas

`GET /meta` · `GET|POST /tabelas/:kind`, `PUT /tabelas/:kind/:id` · `GET|PUT /reservas/:id` (id ou código) ·
`GET|POST /ocorrencias`, `GET /ocorrencias.csv|.pdf` · `GET /clientes/:id/condutores`,
`POST /clientes/:id/condutores/:did/principal` · `POST /fornecedores`, `GET|PUT /fornecedores/:id`,
`POST /fornecedores/:id/gerar-cliente` · `GET /pessoas`, `GET /pessoas.csv|.pdf` · `GET|POST /infracoes`,
`PUT /infracoes/:id` · `GET /multas/:id`, `PUT /multas/:id/orgao`, `POST /multas/:id/recursos`,
`PUT /multas/:id/recursos/:aid` · `GET /frota/carros`, `GET /frota/carros/:id/km`, `POST /frota/km-lote`,
`POST /frota/restricao-lote` · `GET /contratos-fornecedor`, `GET|POST /contratos-fornecedor/:id/itens`,
`PUT /contratos-fornecedor/:id/itens/:iid` · `GET /pagamentos-abertos`, `GET /pagamentos-abertos.csv|.pdf` · `GET /multas-a-vencer` ·
`GET /impressos/fechamento/:id.pdf`, `/impressos/os/:id.pdf`, `/impressos/os.csv|.pdf`, `/impressos/nf-entrada.csv|.pdf`,
`/impressos/preventiva.pdf`, `/impressos/planos-preventiva.pdf`.

## Enviar por e-mail (frente 203)

A ordem de serviço e o fechamento da locação ganharam o botão **✉️ Enviar por e-mail** ao lado de **🖨️ Imprimir** (aba Impressos). Regras, rotas e permissões: `docs/FRENTE-203.md`, seção 1.
