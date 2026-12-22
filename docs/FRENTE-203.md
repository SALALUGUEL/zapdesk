# Frente 203 — documentos por e-mail, Assistência ligada ao cliente, migração e rentabilidade por unidade

Seis itens de "Abertas — desenvolvimento". Nada aqui muda regra de negócio aprovada: são telas e conferências novas
em cima do que já existia. O Lion (IA) não executa nenhuma das ações desta frente.

## 1. Enviar documento por e-mail (P-186h + P-187a)

Arquivos: `src/docs-email-203.js`, `public/frente-203.js`, `public/css/203.css`, `test/203-a-docs-email.test.js`.

Ao lado do botão de imprimir/baixar o PDF aparece **✉️ Enviar por e-mail**. Uma janela só para os cinco documentos:

| Documento | Onde fica o botão | Destinatário sugerido | Quem pode (a mesma permissão de ver o documento) |
|---|---|---|---|
| Ordem de serviço | Cadastros LOCAVIA › Impressos | e-mail da oficina/fornecedor da OS | `manutencao.ver` + unidade do carro |
| Fechamento da locação | Cadastros LOCAVIA › Impressos | e-mail do cliente da reserva | `reservas.ver` + unidade + carteira da reserva |
| Contrato | Locações › pedido › cartão do contrato | e-mail do cliente da reserva | `contratos.ver` + unidade + carteira |
| Carta de multa | Cadastros LOCAVIA (187) › Multas › ✉️ Carta | e-mail do condutor/cliente da multa | `frota.ver` + unidade do carro |
| Requisição / pedido de compra | Cadastros LOCAVIA (187) › Requisições | e-mail do fornecedor | a de ver o pedido de compra |

- **Sem permissão nova.** A rota de envio chama a MESMA função que gera o PDF do botão de imprimir; quem não consegue
  imprimir (permissão, unidade, carteira, outra empresa) não consegue enviar.
- O contrato não tinha PDF: o anexo é montado a partir do texto CONGELADO do contrato (o mesmo da tela "Ver / imprimir"),
  com o código de verificação (SHA-256) e os dados do aceite. Contrato cancelado não é enviado.
- Destinatário vem do cadastro e pode ser trocado; o endereço é validado. Assunto e mensagem têm texto padrão editável;
  o e-mail sai com a marca da empresa (`src/core/mailer-marca.js`, docs/MARCA-SAL.md).
- **Sem SMTP configurado** a janela abre, explica o que falta e deixa o botão Enviar desligado (o servidor responde 409
  `SMTP_NAO_CONFIGURADO` se alguém chamar a rota direto).
- **Duplo clique / envio repetido:** um envio por documento e destinatário de cada vez (`ENVIO_EM_ANDAMENTO`); o mesmo
  documento para o mesmo endereço em menos de 2 minutos pede confirmação (`ENVIO_REPETIDO` → `confirmar_reenvio`).
- **Anexo:** um PDF, limite de 10 MB (`ANEXO_GRANDE`, 413).
- **Registro:** tabela `doc_emails` (migração aditiva `203_docs_email`): quem, para quem, qual documento, tamanho, se
  deu certo. Auditoria `documento.email_enviado` / `documento.email_falhou`. Também entra no histórico do registro
  (OS, pedido de compra, reserva, contrato). A multa não tem tabela de histórico: a ficha dela (Frota › Multas) mostra o
  quadro **✉️ Cartas enviadas por e-mail**, lido de `doc_emails` (`GET /api/docs-email/multa/:id/envios`, frente 204).
- **Frente 204 (homologação pela tela, ver docs/FRENTE-204.md):** assunto e assinatura levam o nome fantasia do CNPJ padrão
  (nunca o nome técnico "Empresa principal"); a requisição/pedido de compra enviado ao fornecedor sai sem as cotações dos
  concorrentes e sem as assinaturas internas; o fechamento sai sem as orientações internas de quem fecha.
- Só por ação de uma pessoa logada. O Lion é recusado (403). Nenhum e-mail automático novo.

Rotas (todas com login):

| Rota | O que faz | Permissão |
|---|---|---|
| `GET /api/docs-email/situacao` | diz se o e-mail do sistema está configurado | qualquer pessoa logada |
| `GET /api/docs-email/:tipo/:id/envios` | envios já feitos do documento (ficha da multa; frente 204) | a de ver o documento |
| `GET /api/docs-email/:tipo/:id` | dados da janela (destinatário, assunto, mensagem, envios anteriores) | a de ver o documento |
| `POST /api/docs-email/:tipo/:id` | envia (`to`, `subject`, `message`, `modelo` na multa, `confirmar_reenvio`) | a de ver o documento |

`:tipo` = `os`, `fechamento`, `contrato`, `multa`, `requisicao`.

## 2. Assistência 24h ligada ao cadastro do cliente (P-200g)

Arquivos: `src/frota/assistencia.js`, `public/assistencia.js`, `test/203-b-assistencia-reservado.test.js`.
A coluna `ass_calls.customer_id` já existia; não houve migração.

- Na abertura e em **✏️ Carro / local / cliente** há o campo opcional **Cliente do cadastro**, com busca (a do CRM, que
  já respeita a carteira). A sugestão por placa/contrato/telefone agora devolve também o cadastro achado.
- **Carteira (mesma conferência das frentes 197/199):** vínculo NOVO com cliente de outra carteira é recusado dizendo
  de quem é (`CARTEIRA_DE_OUTRO`, 403). O chamado **sem vínculo continua abrindo** — é socorro. Quando o carro está com
  cliente de outra carteira, o chamado abre sem o vínculo e a linha do tempo diz por quê; a gerência liga depois.
- Rotas: as mesmas (`POST /api/assistencia/chamados`, `PUT /api/assistencia/chamados/:id`, `GET /api/assistencia/sugestao`),
  com `customer_id`. Permissão: `assistencia.atender` (ver: `assistencia.ver`).

## 3. Migração: dias de débito e débito automático (P-182e)

Arquivos: `src/migracao.js`, `src/migracao-locavia.js`, `test/203-c-migracao-rentabilidade.test.js`.

Os campos de cliente "dias de tolerância para em débito" e "em débito automático" seguem na importação a mesma regra
do cadastro (decisão do dono de 22/12/2026, seção 9): só com `crm.desbloquear`.

- **Sem a permissão:** a linha é importada, os dois campos ficam no padrão e o lote registra o que deixou de aplicar
  (aviso na linha; `campos_nao_aplicados` no resumo da simulação, da importação e na auditoria do lote). O dado de
  origem continua guardado.
- **Com a permissão:** grava e audita `crm.regra_debito_alterada` por cliente, com o motivo "migração lote N".
- Dias fora de 0 a 365 não são gravados (aviso "não reconhecido").

## 4. Rentabilidade com a unidade de quem pede (P-183l)

Arquivos: `src/diretoria.js`, `src/bi.js`.

**O que foi achado:** o painel de indicadores (BI) e a Diretoria chamavam a rentabilidade sem informar as unidades.
Para quem é restrito a unidades (ou escolheu uma unidade no filtro) o "adiantamento de clientes" vinha zerado; nunca
vazou o de outra unidade. **Correção:** os dois passam as unidades de quem pede. A Diretoria mostra o adiantamento na
linha de fonte do bloco Frota (só para quem vê valores). Só alinha: quem vê tudo continua vendo o total; o restrito vê
o da própria unidade.

## 5. E-mails sem empresa informada (P-179b)

Arquivos: `src/core/email-empresa-203.js`, `src/portal/accounts.js`, `src/portal/acesso.js`, `src/portal/routes.js`.

`comEmpresa(companyId, msg)` põe a empresa no e-mail quando o contexto sabe qual é: código e aviso de entrada da área
do cliente, pedidos de acesso dos portais e o teste de e-mail. Empresa principal ou sem contexto: fica como estava.

## 6. Carro reservado para cliente (P-199f)

Arquivos: `src/frota/reservado-203.js`, `public/frente-203.js`, `test/203-b-assistencia-reservado.test.js`.

Quadro **🔖 Carro reservado para cliente** na ficha do carro (Frota), com busca de cliente. É uma marcação do cadastro
(campo `fleet_vehicles.reserved_customer_id`, que já existia): não bloqueia a disponibilidade nem cria reserva.

| Rota | O que faz | Permissão |
|---|---|---|
| `GET /api/frota-203/veiculos/:id/cliente-reservado` | mostra para quem está reservado | `frota.ver` + unidade do carro |
| `PUT /api/frota-203/veiculos/:id/cliente-reservado` | marca (`customer_id`) ou retira (vazio) | `frota.editar` + unidade + carteira |

Quem é restrito à própria carteira não reserva para cliente de outra carteira, não vê o nome quando o carro está
reservado para cliente de outra carteira e não desfaz essa marcação. Auditoria: `frota.carro_reservado_cliente` e
`frota.carro_reserva_cliente_retirada`.
