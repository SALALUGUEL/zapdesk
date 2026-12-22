# Frente 187 — as 16 lacunas restantes das telas do LOCAVIA

Tudo fica no módulo **Cadastros LOCAVIA** (o mesmo da frente 186), em abas novas, e nas telas naturais (cotação do
Comercial e Área do fornecedor do site). API: `/api/locavia-187/...`. Migrações `187_a` a `187_f`, só aditivas.

Regras que valem para tudo:

- **Só pessoas** gravam (o Lion e as rotinas recebem 403). Nenhuma permissão nova foi criada: cada função usa a permissão
  que já existia para o assunto.
- **Empresa e unidade**: registro de outra empresa ou de unidade fora do alcance de quem consulta responde 404.
- **Financeiro**: nada aqui lança, baixa ou cobra. Pagamentos de ordem de compra nascem em rascunho
  (`p170_fin_drafts`) e só entram no Financeiro quando uma pessoa aprova o rascunho.
- **Nada depende de terceiro**: não envia e-mail, não emite nota, não consulta órgão.
- Quem não tem a permissão de uma aba vê **"Sem acesso"** com o nome da permissão que falta.

| # | Função | Onde fica | Quem usa | Arquivo |
|---|---|---|---|---|
| 1 | Anexar o auto/notificação na multa | aba 📎 Multa: anexos e cartas | ver: `frota.ver`; anexar/retirar: `frota.editar` | `src/locavia-187.js` |
| 2 | Replicar taxa do veículo para outro ano ou outras placas | aba 🧾 Taxas e equipamentos | `frota.editar` | `src/locavia-187.js` |
| 3 | Imprimir a requisição antes de virar pedido | aba 📦 Requisições | quem vê a requisição | `src/locavia-187.js` |
| 4 | Canal de venda do vendedor e carteira de seminovos | aba 🤝 Vendedores | ver: `crm.ver`; definir: `crm.carteira` ou administrador | `src/locavia-187.js` |
| 5 | Observação livre no contrato já emitido | aba 📄 Contratos e encerramento | ver: `contratos.ver`; anotar: `contratos.emitir` | `src/locavia-187.js` |
| 6 | Forma de pagamento no encerramento da locação | aba 📄 Contratos e encerramento | `locacoes.fechar` | `src/locavia-187.js` |
| 7 | Reabrir OS concluída e desfazer cancelamento | aba 🔧 Ordens de serviço | `manutencao.aprovar` | `src/locavia-187-frota.js` |
| 8 | Equipamentos/acessórios do modelo ligados ao estoque | aba 🧾 Taxas e equipamentos | `frota.editar` ou `precos.gerenciar` | `src/locavia-187-frota.js` |
| 9 | Mapa de cotação com itens de várias requisições | aba 📦 Requisições | montar: `compras.gerenciar`; ver: também `compras.aprovar` | `src/locavia-187-compras.js` |
| 10 | Pagamento/estorno de várias ordens de compra de uma vez | aba 📦 Requisições | `compras.gerenciar` | `src/locavia-187-compras.js` |
| 11 | Etapas "orçamento solicitado / recebido" na OS | aba 🔧 Ordens de serviço | `manutencao.editar` | `src/locavia-187-frota.js` |
| 12 | Modelos editáveis de carta e e-mail de multa | aba 📎 Multa: anexos e cartas | usar: `frota.ver`; editar: `frota.editar` ou administrador | `src/locavia-187-docs.js` |
| 13 | Comparativo por cliente e relatório de medições | aba 📊 Comparativo e medições | `faturamento.ver` | `src/locavia-187-docs.js` |
| 14 | Implemento acompanha o trator sozinho | automático (opção da empresa) | opção: administrador | `src/locavia-187-frota.js` |
| 15 | Várias tarifas de balcão nomeadas, por canal | aba 💲 Tarifas de balcão + campo "Tarifa" da cotação | cadastrar: `precos.gerenciar`; escolher: `reservas.criar` | `src/locavia-187-tarifas.js` |
| 16 | Fornecedor lança requisição pelo portal | site › Área do fornecedor › Requisições; decisão na aba 📦 Requisições | decidir: `compras.gerenciar` (+ `compras.solicitar`) | `src/locavia-187-portal.js` |

## Escolhas de regra (padrão do LOCAVIA, registradas aqui)

1. **Replicar taxa**: copia a taxa com os vencimentos deslocados para o novo ano e valores pendentes; nunca cria conta a
   pagar. Mesma taxa/placa/ano já existente = 409.
2. **Forma de pagamento no encerramento**: é só registro (a soma não passa do valor do fechamento). Não cobra, não baixa. Desde a frente 191 (P-187b) o mesmo formulário (`window.lv187FormaPagamento`, mesma rota `PUT /api/locavia-187/fechamentos/:id/pagamento`) também abre em **Comercial › Locações › Fechamento** (logo depois de confirmar um fechamento com valor a receber e no botão **💳 Forma de pagamento** da lista) e no cartão **🗓️ Locação** do pedido já fechado.
3. **Reabrir OS**: bloqueada se a conta a pagar da OS está paga **ou em aberto** (o Financeiro cancela a conta antes) —
   assim nunca há conta em dobro. A manutenção lançada na conclusão é cancelada e o carro volta para manutenção.
   **Desfazer cancelamento** devolve a OS para "aberta" ou "aprovada", nunca direto para execução.
4. **Etapas do orçamento**: ligadas por padrão (como no LOCAVIA) — sem "orçamento solicitado" e "orçamento recebido" a
   OS não gera a requisição de compra. O administrador desliga em 🔧 Ordens de serviço › Opções.
5. **Implemento com o trator**: ligado por padrão. Quando a situação do trator muda, o implemento engatado acompanha
   (gatilho no banco, com histórico). O administrador desliga na mesma tela de opções.
6. **Mapa de cotação**: "Aplicar" só cria cotações nas requisições de origem, e só para o fornecedor que deu preço em
   todos os itens daquela requisição. Escolher a cotação, aprovar e emitir o pedido continuam sendo de pessoas.
7. **Ordens de compra em lote**: usa a mesma geração de rascunhos da tela de uma ordem; uma ordem com erro não derruba as
   outras; pagamento já lançado no Financeiro não é estornado aqui.
8. **Cartas de multa**: o texto de partida é neutro (não cita lei). Campo desconhecido no modelo é recusado. O sistema
   gera o texto e o PDF; **não envia** (depende do servidor de e-mail).
9. **Tarifas de balcão** — aditivo:
   - a tabela da Precificação continua sendo a tarifa padrão; nenhum preço existente muda;
   - a tarifa nomeada só entra quando uma **pessoa** a escolhe na cotação (Lion e site nunca escolhem; a tarifa já
     gravada no pedido é mantida se o Lion só mexer em datas);
   - a **Tarifa Acordo** do cliente tem precedência; a **tarifa por calendário (183)** e a temporada somam por cima;
   - desconto progressivo, proteção e taxas seguem o motor de sempre; a tarifa semanal/mensal do modelo não se aplica;
   - "km livre incluído": quilometragem a R$ 0, sem franquia e sem o mínimo de 3 diárias;
   - tarifa sem preço para o veículo: vale a tabela padrão;
   - canal: a tarifa de um canal só é escolhida pelo vendedor daquele canal (ou por quem gerencia preços).
10. **Portal do fornecedor**: só fornecedor com cadastro **aprovado** lança; no máximo 10 pendentes. Aceitar cria uma
    requisição comum "aberta" em nome de quem aceitou; o preço informado entra como estimativa (não é cotação escolhida).
    A solicitação não tem unidade até ser aceita: quem aceita escolhe a unidade, pela regra das requisições.

## Dados pessoais (LGPD)

- Anexos da multa ficam no cofre cifrado dos anexos da frota (`DATA_DIR/patrimonio-170`, já no backup) e são apagados na
  anonimização do cliente da multa; a observação do contrato tem o texto apagado na anonimização do cliente.
- As cartas de multa são geradas na hora e não ficam guardadas.
- As solicitações do portal guardam só dados comerciais do fornecedor (itens, quantidades, preços).

## Testes

`test/187-a-registros.test.js`, `test/187-b-frota-manutencao.test.js`, `test/187-c-compras.test.js`,
`test/187-d-documentos.test.js`, `test/187-e-tarifas-balcao.test.js`, `test/187-f-portal-fornecedor.test.js`.

## Enviar por e-mail (frente 203)

A requisição de compra (ao fornecedor) e a carta de multa (ao condutor/cliente) ganharam o botão **✉️ Enviar por e-mail** ao lado do PDF. O texto da carta para copiar continua existindo. Regras, rotas e permissões: `docs/FRENTE-203.md`, seção 1.
