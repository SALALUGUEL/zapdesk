# Frente 204 — homologação pela tela do envio de documentos por e-mail e fichas no celular

Data: 22/12/2026. Nenhuma regra de negócio mudou, nenhuma dependência nova, nenhuma migração.

## 1. Como foi homologado

- Servidor local com banco temporário e dados fictícios (`node scripts/manual-capturas.mjs --servidor`).
- Receptor de e-mail falso em `127.0.0.1`, escrito só com os módulos `net`/`tls` do Node, guardando cada mensagem em
  arquivo. Nenhum e-mail saiu para a internet. O e-mail do sistema foi configurado pela própria tela
  (Ajustes › Portal do site › E-mail) apontando para esse receptor.
- Navegador automatizado (Chrome) no computador (1366 px) e no celular (390 px e 360 px), tema claro e escuro.
- Cada mensagem recebida foi aberta: remetente, destinatário, assunto, corpo, logo e anexo; o PDF anexado teve o
  texto extraído e lido.

## 2. Resultado por fluxo (frente 203)

| Fluxo | Resultado | Defeito achado e correção |
|---|---|---|
| Janela "Enviar por e-mail" sem o e-mail do sistema configurado | Certo: abre, explica o que falta e deixa o botão Enviar desligado | — |
| Ordem de serviço (para a oficina) | Certo: chega com remetente dos Ajustes, logo, PDF da OS | Assunto e assinatura saíam com "Empresa principal" (nome interno) → agora o nome fantasia do CNPJ padrão |
| Fechamento da locação (para o cliente) | Certo depois da correção | O PDF trazia orientações internas ("informe o valor", "ponha 0"…) e "→" virava "?" → filtradas na via do cliente; setas e sinal de menos escritos |
| Contrato (no pedido) | Certo: composição do preço confere, inclusive o acréscimo de calendário | — |
| Carta de multa | Certo depois da correção | "{{empresa}}" saía "Empresa principal"; o envio não aparecia na multa → quadro "Cartas enviadas por e-mail" na ficha da multa (P-203b) |
| Requisição / pedido de compra (para o fornecedor) | Certo depois da correção | O PDF levava as cotações dos concorrentes e as assinaturas internas → via do fornecedor sem as duas; histórico dizia "enviado(a)" → concordância certa |
| Reenvio em menos de 2 minutos | Certo: pede confirmação; Cancelar não envia | — |
| Usuária restrita por unidade | Certo: não vê nem envia documento de outra unidade (não encontrado; nada chega ao receptor) | — |
| Usuário restrito por carteira | Certo: sem a permissão não envia; cadastro de outra carteira não é sugerido como destinatário | — |
| Histórico e Auditoria em leitura comum | Certo depois da correção | A Auditoria mostrava "Doc multa", "Ass call" → nomes comuns |
| Assistência 24h: trocar o cliente ligado a um chamado | Certo: buscar, escolher, salvar e retirar; outra carteira é recusada com aviso | — |
| Quadro "Carro reservado para cliente" | Certo: marcar e desmarcar; cliente de outra carteira recusado | — |
| E-mail de empresa que não é a principal | Certo depois da correção (conferido por script contra o receptor falso, não pela tela: o servidor de exemplo tem uma empresa só) | O documento saía com o NOME do remetente da empresa principal → agora sai com o nome da empresa do documento, sem a marca SAL |
| PDF e e-mail da reserva (P-193e) | Certo depois da correção | No PDF o desconto saía "?R$ 69,00" → "-R$ 69,00" |

Composição conferida no PDF e no e-mail da reserva e no contrato (pedido de exemplo, 25 a 29/12): locação 4 × R$ 165,00 =
R$ 660,00; acréscimo de calendário "Natal e final de ano +50%" em 4 diárias = R$ 330,00; quilometragem R$ 160,00;
desconto de 6% = R$ 69,00; proteção R$ 450,80; total R$ 1.531,80. As somas batem com a tela do pedido.

## 3. Celular: transbordo (P-203c)

Causa: a seção do DS (`.ds-section`) é uma grade de uma coluna. Coluna implícita de grade cresce até o conteúdo
mínimo do filho; com uma tabela larga dentro, a coluna ficava com 579 px e a ficha do carro inteira passava da tela
(591 px em 390 px). Correção em `public/css/204.css`: filho direto de `.ds-section`, `.ds-page` e `.ds-dlg-body` com
largura mínima zero — a tabela passa a rolar dentro do próprio bloco.

Pedido à frente 129 (dona do `ds.css`): levar a regra `.ds-section > *, .ds-page > *, .ds-dlg-body > * { min-width: 0 }`
para o `ds.css` e, se quiser, o alvo de 42 px do ✕ das janelas `.ds-dlg`.

Medido depois da correção, a 390 px e a 360 px, sem transbordo: lista e ficha do carro (abas Uso, Vistorias,
Manutenção, Documentos, Histórico), vistoria, multa (ficha e edição), OS, sinistro, chamado da Assistência, ficha do
cliente (todas as abas), pedido, contrato (ver/imprimir), contratos, fatura (ficha e nova), contrato master do Fleet
(todas as sub-abas), requisição, pedido de compra, lançamento (ficha e novo), janela Enviar por e-mail, as 15 abas dos
Cadastros LOCAVIA, financiamento da frota, Auditoria, Carteira, Equipe e capítulo do Manual.

Alvo de toque corrigido (para 40 px ou mais): ✕ da janela Enviar por e-mail e da Carteira; títulos de abrir/fechar
"Informar local de entrega/retirada", "Campos disponíveis", "Ver os números do gráfico"; liga/desliga da Equipe.
Ficou: links de texto dentro de janelas com 32 px (P-204a).

### Passos propostos para o roteiro de QA

Em cada passo, com a janela aberta, conferir no console:
`document.querySelector('dialog[open]:last-of-type').scrollWidth <= innerWidth` e
`document.documentElement.scrollWidth <= innerWidth`. Largura da tela: 390 px e depois 360 px.

1. Frota (`#btnFrota`) › Veículos › tocar em um carro (`#frotaDlg [data-id]`) › passar pelas abas da ficha.
2. Frota › Multas › tocar numa multa › conferir o quadro `[data-f204-envios]` › Editar (`[data-fm-edit]`).
3. Frota › Ordens de serviço › tocar numa OS › "Enviar por e-mail" (`[data-email203^="os:"]`) › janela `.f203-dlg`.
4. Frota › Assistência 24h › tocar num chamado (`#assTable tr`) › "Carro / local / cliente".
5. Frota › Sinistros › tocar num sinistro (`[data-sn-id]`).
6. Clientes (`#btnCrm`) › tocar num cliente › passar pelas abas da ficha.
7. Locações (`#btnCom`) › Pedidos › tocar num pedido (`tr[data-resv]`) › "Ver / imprimir".
8. Faturamento (`#btnFat`) › tocar numa fatura (`tr[data-ft]`) › Nova fatura (`#ftNew`).
9. Fleet (`#btnFleet`) › Contratos master › abrir um (`[data-open]`) › passar pelas sub-abas (`[data-sub]`).
10. Compras (`#btnCompras`) › Pedidos › tocar numa requisição (`tr[data-ce-p]`).
11. Financeiro (`#btnFin`) › tocar num lançamento › Novo (`#finNew`).
12. Cadastros LOCAVIA (`#btnLv186`) › trocar de aba pelo seletor `#lv191TabSel` (no celular as abas viram lista).
13. Contabilidade › Balancete › Imprimir: o relatório abre na largura da tela e a tabela rola no próprio quadro.

## 4. Demais itens

- P-203b: envios da carta na ficha da multa, lidos de `doc_emails` (sem migração). Rota `GET /api/docs-email/:kind/:id/envios`.
- P-179d: relatório da contabilidade com `viewport`, margens de celular e tabela em bloco rolável; na impressão sai inteira.
- P-193e: PDF e e-mail da reserva abertos e lidos (acima).
- P-184e: "sharp" não está em `package.json`; aparece no `package-lock.json` só como dependência opcional de outro
  componente. Nada foi instalado; a pendência continua, porque declarar é dependência nova.
- P-198b: sete imagens novas no Manual (Funil, Rascunhos do Fleet, A faturar, Auditoria, Assistência 24h, Impressos,
  janela Enviar por e-mail). Os dados de exemplo ganharam um chamado da Assistência e um e-mail de sistema fictício
  (domínio `.example`, que não existe) só para a janela de envio aparecer pronta.

## 5. Testes

- `test/204-a-envio-documentos.test.js`: nome da empresa, via do fornecedor, via do cliente, caracteres do PDF,
  histórico, auditoria, envios na multa, remetente da empresa do documento.
- `test/204-b-celular.test.js`: folha de estilo do celular e relatório da contabilidade.
