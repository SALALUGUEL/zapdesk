# Contratos (Missão 013)

Contrato de locação gerado a partir de uma **reserva aprovada**, com aceite eletrônico por link ou registro do papel assinado.

## Onde fica
- **Comercial › Pedidos › (pedido)**: cartão **📄 Contrato** com os botões emitir, ver/imprimir, enviar para aceite, copiar link, assinado em papel e cancelar.
- **Comercial › 📄 Contratos**:
  - lista de contratos emitidos;
  - **Modelo do contrato** (administrador);
  - **Dados da empresa** (administrador).

## Regras
1. **Só uma pessoa emite.** É preciso ter a permissão `contratos.emitir`, que vem junto com a chave "Aprova reservas" na lista de usuários. O Lion nunca emite, envia nem cancela. Atendentes veem os contratos, mas não emitem.
2. **Só de reserva aprovada:** a reserva precisa estar aprovada, aguardando pagamento ou confirmada, e na **mesma versão** que foi aprovada.
3. **Um contrato ativo por reserva.** Para emitir outro, cancele o atual com o motivo.
4. **O que impede emitir:**
   - falta razão social ou CNPJ da locadora;
   - a reserva não está ligada a um cliente do CRM;
   - falta CPF/CNPJ válido, endereço, CNH (pessoa física) ou representante legal (pessoa jurídica).
5. **O que exige justificativa:** documentos obrigatórios ainda não aprovados no LION DOCS, ou CNH que vence antes do fim da locação. A justificativa fica registrada com o nome de quem emitiu.
6. **Texto congelado:** o HTML do contrato e um código SHA-256 são gravados na emissão. Mudanças posteriores no modelo, no cadastro ou na tabela não alteram contratos já emitidos. A página mostra um aviso se o texto não conferir com o código.
7. **Reserva alterada depois da emissão:** o contrato fica **desatualizado**. Ele não pode mais ser aceito nem enviado, e é preciso cancelar e emitir outro.

## Aceite eletrônico (link)
- **Enviar para aceite** manda o link pela conversa da reserva. **Copiar link** serve para enviar por outro meio.
- O link é pessoal e vale **7 dias**. O banco guarda só o hash do link. Gerar um link novo invalida o anterior.
- **Na página do link, o cliente:**
  - lê o contrato;
  - digita o **CPF/CNPJ**, que precisa ser igual ao do contrato;
  - marca "li e aceito".
- **Tentativas erradas:** depois de 5 tentativas com documento diferente, o link é bloqueado e é preciso gerar outro.
- **Prova registrada:**
  - data e hora;
  - IP e navegador;
  - CPF/CNPJ mascarado;
  - código do texto aceito;
  - um código de prova que junta tudo isso.
- **Depois do aceite:**
  - a prova aparece no rodapé do contrato;
  - a conversa recebe uma nota;
  - o mesmo link passa a só mostrar o contrato aceito, até vencer.
- **Validade jurídica:** isto é uma **assinatura eletrônica simples** (Lei 14.063/2020). Não há certificado ICP-Brasil nem integração com plataforma de assinatura: isso depende de contrato com um fornecedor. Confirme com o jurídico se esse tipo de aceite atende ao que a empresa precisa.

## Assinado em papel
**Ver / imprimir** abre a página do contrato. Use "Imprimir / salvar PDF", colha as assinaturas e use **✍️ Assinado em papel** para anexar a foto ou o PDF. O arquivo vai para os documentos do cliente (tipo "Contrato assinado"), criptografado como os outros.

## Modelo
- É texto simples:
  - `# Título`;
  - `## Seção` (as linhas logo abaixo formam o parágrafo da seção);
  - `**negrito**`;
  - uma linha em branco separa parágrafos.
- **Campos:** `{{cliente.nome}}`, `{{valores.tabela}}` e outros. A lista completa está no editor. Campos desconhecidos impedem salvar.
- **Segurança:** HTML digitado no modelo aparece como texto, e todo valor do cadastro é escapado.
- **Versões:** cada vez que o modelo é salvo, vira uma versão nova, com quem salvou, quando e a descrição. Dá para carregar versões anteriores ou o modelo padrão.
- **O modelo padrão é só um ponto de partida e precisa ser revisado pelo jurídico** (multas, caução, franquia da proteção, combustível, limpeza etc.).

## Regras e valores
Ficam em **Comercial › 📄 Contratos › Dados da empresa e valores** (administrador) e entram no texto pelos campos `{{regras.*}}`. Os valores sugeridos são comuns no mercado; ajuste à realidade da empresa. Ao emitir, os valores são congelados no contrato.

| Regra | Sugerido |
|---|---|
| Caução (pré-autorização no cartão) | R$ 1.000,00 |
| Tolerância na devolução | 1 hora (depois: 1/6 da diária por hora, até 6 h; acima, diária cheia) |
| Combustível faltante | R$ 9,90 por litro |
| Limpeza simples / especial | R$ 60,00 / R$ 300,00 |
| Taxa administrativa por multa de trânsito | R$ 50,00 |
| Idade mínima / tempo de CNH | 21 anos / 2 anos |
| Área de circulação | Mato Grosso e Mato Grosso do Sul |
| Perda da chave ou do documento | R$ 600,00 |
| Cancelamento sem custo | até 48 h antes; depois, retenção de uma diária |
| Franquia Bronze / Prata / Ouro | R$ 6.000,00 / R$ 4.000,00 / R$ 2.000,00 |

A franquia escrita no plano (Tabela de preços › Proteções) tem prioridade sobre o valor desta tabela. Sem proteção, o cliente responde pelo dano até o valor FIPE.

O modelo padrão tem 17 cláusulas:
1. objeto e vistoria;
2. período, atraso e prorrogação;
3. condutores;
4. quilometragem;
5. valores e pagamento (multa de 2% e juros de 1% ao mês);
6. caução;
7. combustível;
8. limpeza;
9. proteção e danos;
10. acidente, roubo ou furto;
11. multas, pedágios e despesas;
12. uso do veículo;
13. manutenção e panes;
14. rastreamento e LGPD;
15. cancelamento;
16. rescisão;
17. aceite eletrônico e foro.

## LGPD
Na anonimização de um cliente:
- contratos **emitidos e não aceitos** são cancelados e têm o texto apagado;
- contratos **aceitos ou assinados** ficam guardados, porque são execução de contrato e servem de defesa em processo (LGPD art. 7º, V e VI, e art. 16).

## Variáveis de ambiente
- Os dados da SAL (razão social, CNPJ, endereço, telefone, e-mail, site e foro) são preenchidos automaticamente na atualização (migração `010_sal_dados_contrato`), só nos campos vazios. Podem ser alterados no painel.
- `PUBLIC_URL` (opcional): endereço público do painel usado nos links, por exemplo `https://atendimento.exemplo.com.br`. Sem ela, o sistema usa o endereço do próprio pedido.

## Numeração e renovação (padrão SAL)

Fica em **Comercial › Contratos › Dados da empresa e valores › Numeração dos contratos** (só o administrador muda).

- **CT-AAAA-00001:** formato antigo, que continua como padrão.
- **Número-base/renovação:** o primeiro contrato de uma locação sai como `3218/1`. Cada renovação é um **contrato novo** (novo período, nova reserva) com a mesma base e o próximo sufixo: `3218/2`, `3218/3`…
  - Renovação **não é aditivo contratual**: o aditivo altera o contrato vigente e é um documento próprio (veja "Aditivos" abaixo).
- "Próximo número-base": para continuar a sequência do sistema anterior. Não aceita número já usado.
- Ao emitir, se o cliente tiver contrato **aceito ou assinado**, o sistema pergunta se é renovação. Só o último contrato de cada série pode ser renovado.
- O modelo de contrato pode usar `{{contrato.renova}}` (número do contrato renovado).
- API:
  - `PUT /api/contracts/numbering` `{mode: 'ct'|'base', next_base}`
  - `GET /api/contracts/renewals/:reservationId`
  - `POST /api/contracts` com `renews_contract_id`
  - `GET /api/contracts/:id/series`

## CNPJ emissor (Multiempresa)

Ao emitir um contrato **novo**, o sistema pergunta qual empresa do grupo (CNPJ cadastrado em Ajustes › Empresas e unidades) é a LOCADORA.

- **Padrão = como sempre:** a opção "0" (ou não escolher nada) usa os dados de **Ajustes do contrato** (Comercial › Contratos › Dados da empresa). Se só existe a empresa com o mesmo CNPJ de Ajustes, a pergunta nem aparece. Escolher a empresa com o mesmo CNPJ de Ajustes também dá o texto de sempre.
- **Outra empresa:** razão social, CNPJ e endereço (endereço, cidade/UF e CEP) do texto vêm do cadastro dela; telefone e e-mail dela quando preenchidos (senão, os de Ajustes); site e foro continuam os de Ajustes do contrato.
- **Dados incompletos:** se a empresa escolhida não tiver razão, CNPJ ou endereço, o sistema avisa e o contrato sai com os dados de Ajustes do contrato (o aviso fica no histórico do contrato).
- O contrato grava a empresa em `contracts.entity_id` (a que de fato está no texto) e o histórico registra "Emissor: razão (CNPJ)". A lista e o cartão do contrato mostram o emissor (lido do texto congelado, vale também para contratos antigos).
- **Renovação herda o CNPJ** do contrato renovado (não aceita outro). Renovação de contrato antigo, sem empresa gravada, sai com Ajustes do contrato, como antes.
- **Aditivo** usa as partes congeladas do contrato, então sai sempre com o mesmo CNPJ.
- **Numeração não muda:** é uma sequência só por empresa do sistema (CT-AAAA-00001 ou 3218/1, 3218/2…), qualquer que seja o CNPJ emissor. Sequência separada por CNPJ só com ordem do dono.
- **Contratos já emitidos não mudam:** a migração `070_contrato_emissor_checkout` só acrescenta a coluna `entity_id` (vazia nos contratos antigos); texto, código SHA-256, número e dados congelados ficam como estavam. Mudar o cadastro da empresa ou os Ajustes depois só vale para contratos novos.
- Inativa ou de outra empresa do sistema: recusada.
- API: `GET /api/contracts/emissores` (empresas ativas, com `complete`/`missing` e qual tem o CNPJ de Ajustes); `GET /api/contracts/precheck/:reservationId?entity_id=` (traz `issuer_warning`); `POST /api/contracts` com `entity_id` (opcional; a resposta traz `issuer_warning`).

## Retirada e devolução do carro

No cartão do pedido de reserva aparece **🔑 Retirada e devolução**: a situação da locação (aguardando retirada, em andamento, concluída), as saídas ligadas ao pedido ou ao contrato, com placa, datas, km de saída e de devolução, km rodados e as vistorias. A saída é registrada na Frota (veja docs/FROTA.md › "Saída ligada à reserva"). API: `GET /api/frota/checkout/reserva/:id` e `GET /api/frota/checkout/contrato/:id`.

**Caução:** o valor da regra "Caução (pré-autorização no cartão)" é o padrão da caução registrada na saída do carro
(Frota › carro › 🔒 Caução: link de pré-autorização no cartão pelo Asaas ou caução manual). O cartão do pedido mostra a
situação (aguardando, autorizada com a data de expiração, capturada total/parcial, liberada, expirada). Capturar e
liberar são decisões de pessoa do financeiro. Veja docs/PAGAMENTOS.md › "Caução no cartão". API:
`GET /api/frota/caucao/reserva/:id` e `GET /api/frota/caucao/contrato/:id`.

## Contratos a vencer e renovação (Missão M05)

Fica em **Comercial › 📄 Contratos › ⏰ A vencer** (todos que veem contratos).

- **Quem aparece:** contratos **aceitos ou assinados**, não cancelados e que são o **último da série** (se já existe um contrato mais novo com a mesma base, por exemplo 3218/2 emitido, o 3218/1 sai da lista).
  - Locação terminando em até **7, 15 (padrão), 30 ou 60 dias**.
  - Locação que **já terminou há até 30 dias** sem renovação aparece marcada como "venceu há N dias".
  - O fim da locação vem do texto congelado do contrato (período da proposta aprovada).
- **Colunas:** contrato e reserva, cliente e telefone, veículo, fim da locação, dias que faltam e se já existe pedido de renovação (com o link para ele).
- **🔁 Renovar:** cria um **pedido de reserva novo** copiado do anterior:
  - mesmo cliente (ligado ao mesmo cadastro do CRM e à mesma conversa), mesmo modelo, pacote de km, proteção e adicionais;
  - retirada no fim do período atual e devolução pela **mesma duração**;
  - **o preço é recalculado** pela tabela atual no servidor;
  - o pedido entra como "Aguardando análise" e passa pela **aprovação humana normal** (nada é aprovado sozinho). A equipe pode alterar a proposta antes de aprovar;
  - o pedido guarda o contrato que está renovando. Ao emitir o contrato desse pedido, a opção "renovar o contrato X" já vem escolhida e o número sai com a mesma base e o próximo sufixo (3218/1 → 3218/2). Dá para escolher "0 — contrato novo" se não for renovação;
  - não deixa criar dois pedidos de renovação para o mesmo contrato (a não ser que o anterior tenha sido cancelado, rejeitado ou expirado).
  - Quem pode: funcionário que cria pedidos de reserva. O Lion não prepara renovação.
- **Painel:** o cartão "Contratos terminando em até 15 dias" mostra quantos estão terminando, quantos já venceram sem renovação e quantos não têm pedido de renovação (só para empresas que já têm contratos).
- **Aviso automático (opcional, vem desligado):** em 🔔 Ajustes › Avisos automáticos, "Contrato terminando: oferecer renovação" manda ao cliente, N dias antes do fim (padrão 5), uma mensagem oferecendo a renovação. Vai uma vez por contrato e data de fim, e não vai se já houver pedido de renovação.

## Aditivos contratuais (Missão M05)

O aditivo é um **documento próprio que altera o contrato vigente**. Não confunda com renovação (contrato novo para um novo período).

- **Onde:** Comercial › Pedidos › (pedido) › cartão **📄 Contrato** › seção **📎 Aditivos** (aparece quando o contrato está aceito ou assinado).
- **Tipos:** troca de veículo, inclusão de condutor, exclusão de condutor, alteração de valor, alteração de prazo, outro assunto.
- **➕ Aditivo:** tipo, data em que passa a valer, **texto do aditivo** (obrigatório: o que muda no contrato) e, se houver, a diferença de valor (positiva para acréscimo, negativa para redução; obrigatória em "alteração de valor").
- **Numeração por contrato:** "3218/2 — Aditivo nº 1", "3218/2 — Aditivo nº 2"… O número nunca é reaproveitado: aditivo cancelado mantém o número.
- **Só de contrato vigente:** aceito ou assinado e não cancelado.
- **Texto congelado:** HTML e código SHA-256 gravados na emissão, com as partes (locadora e locatário) iguais às do contrato. Todo texto digitado é escapado.
- **Aceite:** igual ao do contrato.
  - **📲 Enviar para aceite** (pela conversa da reserva) ou **🔗 Copiar link de aceite**. Link pessoal, guardado só como hash, vale 7 dias; gerar outro invalida o anterior.
  - Na página `/aditivo/…` o cliente lê, confirma o **CPF/CNPJ** do contrato e marca "li e aceito". Depois de 5 tentativas com documento diferente, o link é bloqueado.
  - Prova registrada: data e hora, IP, navegador, documento mascarado, código do texto e código da prova.
  - **✍️ Assinado em papel:** o arquivo vai para os documentos do cliente (tipo "Contrato assinado"), criptografado.
- **Cancelar:** exige motivo. O registro (texto, código e prova de aceite) fica guardado; nada é apagado. Se o contrato for cancelado, o link de um aditivo pendente deixa de funcionar.
- **Histórico:** emissão, link, aceite, tentativas erradas, papel assinado e cancelamento entram no histórico do contrato e na auditoria.
- **Quem pode:** só funcionário com `contratos.emitir` emite, envia, registra papel ou cancela. O Lion nunca. Quem vê contratos vê os aditivos.
- **LGPD:** na anonimização, aditivos não aceitos/assinados têm o texto apagado; aceitos ou assinados ficam guardados (mesma regra do contrato).

## API (Missão M05)

- `GET /api/contracts/vencendo?dias=15` — contratos a vencer (`dias` de 1 a 365; a tela usa 7, 15, 30 ou 60).
- `POST /api/contracts/:id/renovar` — cria o pedido de reserva de renovação (opcional `{start_at, end_at}` em segundos). Erro `RENOVACAO_EXISTE` traz `reservation_id` do pedido que já existe.
- `POST /api/contracts` — sem o campo `renews_contract_id`, usa o contrato indicado no pedido de renovação; com `renews_contract_id: null`, emite como contrato novo.
- `GET /api/contracts/aditivos/meta` — tipos e situações.
- `GET /api/contracts/:id/aditivos` · `POST /api/contracts/:id/aditivos` `{type, effective_date: 'AAAA-MM-DD', description, value_delta_cents}`
- `GET /api/contracts/:id/aditivos/:aid` · `GET /api/contracts/:id/aditivos/:aid/print`
- `POST /api/contracts/:id/aditivos/:aid/link` · `POST …/send` · `POST …/signed` (arquivo `file`) · `POST …/cancel` `{reason}`
- Página pública: `GET /aditivo/:token` e `POST /api/public/aditivos/:token/accept` `{doc, agree: true}`.
- Migrações: `044_contratos_renovacao` (coluna `reservation_requests.renews_contract_id`) e `045_contratos_aditivos` (tabela `contract_amendments`).

## Prorrogação e fechamento da locação (SAL RENT, migração 086)
- **Prorrogar** fica no cartão **🗓️ Locação** do pedido. Quem aprova reservas decide e, se quiser, emite junto o **aditivo de prazo** (`alteracao_prazo`) deste contrato.
- **Fechar a locação** confere atraso, km excedente, combustível e avarias, registra `locacao_fechada` no histórico do contrato e lança a conta a receber em aberto no Financeiro.
- O texto congelado do contrato não muda em nenhum dos dois casos. Detalhes em `docs/LOCACOES.md`.

## Enviar o contrato por e-mail (frente 203)

O cartão do contrato tem **✉️ Enviar por e-mail**: manda ao cliente um PDF montado a partir do texto congelado do contrato (com o código de verificação). Não substitui o aceite. Contrato cancelado não é enviado. Detalhes: `docs/FRENTE-203.md`, seção 1.

## Faturas do contrato (frente 226)

No cartão do contrato do pedido, logo abaixo dos botões do contrato e dos aditivos, o quadro **🧾 Faturas deste contrato** lista as faturas
ligadas ao contrato: número, documento (fatura, nota de débito…), meio (por exemplo "Antecipada"), emissão, vencimento,
situação e total; clicar no número abre a fatura no 🧾 Faturamento. A fatura é achada pelo contrato, pelo número do
contrato ou pelo pedido de reserva dele; a cancelada aparece e não entra no total.

- Rota: `GET /api/locavia-226/contratos/:id/faturas` (`src/locavia-226.js`, `faturasDoContrato`); tela em
  `public/contratos-extra.js` (`renderFaturas226`), chamada pelo cartão do contrato em `public/app.js`. Só leitura.
- Precisa de "ver contratos" **e** "ver faturas". Contrato de outra unidade (para quem é restrito) ou de outra empresa
  responde 404; fatura de outra unidade não entra na lista.
- Testes: `test/226-b-relatorios-faturas.test.js`.
