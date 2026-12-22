# 📸 Vistoria com fotos

Fica em **🚗 Frota**: abra o carro e clique em **📸 Fazer vistoria**. Funciona no celular: no menu **☰ Mais**, abra **🚗 Frota e vistoria**. Ver vistorias é para todos; fazer e enviar exige **Edita frota**.

## Na saída e na devolução

1. **Tipo**: Saída, Devolução ou Vistoria avulsa. O sistema sugere Devolução quando o carro está com alguém e Saída quando está na locadora.
   - Na saída e na devolução, a vistoria fica ligada à locação registrada na Frota.
2. **Km e combustível** (de Vazio a Cheio, em oitavos). O km do carro é atualizado se for maior.
3. **Checklist**: cada item é marcado como **OK**, **Avaria** ou **Falta**, com uma observação. O botão "marcar tudo OK" agiliza.
   - Itens padrão: lataria, vidros, faróis, retrovisores, pneus, estepe, ferramentas, bancos, tapetes, painel, ar, som, documento e limpeza. Cada empresa pode trocar a lista (veja "Checklist configurável").
4. **Fotos** por posição: frente, traseira, laterais, painel, interior, pneus, porta-malas, avaria e outra.
   - No celular, cada botão abre a câmera.
   - A foto é reduzida no aparelho antes de enviar (lado maior com 1.600 px), o que economiza internet.
   - Até 30 fotos por vistoria. Dá para acrescentar mais depois.

## Comparação

A vistoria de **devolução** é comparada com a de **saída** da mesma locação. Se não houver uma, é comparada com a última vistoria do carro. A comparação mostra:

- itens que pioraram desde a saída (ex.: Estepe: OK → **Falta**);
- km rodados;
- diferença de combustível (ex.: Cheio → 1/2);
- fotos da mesma posição lado a lado (saída × devolução).

## Enviar ao cliente

O botão **📲 Enviar ao cliente no WhatsApp** manda:

- o resumo: veículo, data, km, combustível, observações e, na devolução, km rodados e combustível;
- até 10 fotos.

Vai para o WhatsApp de quem está com o carro, ou para o número que você informar. Fica registrado na conversa e na vistoria ("enviada ao cliente em…").

## Checklist configurável por empresa (migração 101)

Em **🚗 Frota › 📋 Checklist**, quem tem a permissão **Configurar o checklist de vistoria** (`frota.checklist`, só pessoas; o administrador tem) monta a lista da empresa:

- renomear, reordenar, acrescentar e retirar itens; marcar **obrigatório** (a vistoria não salva sem resposta) e **motorista vê** (entra no checklist de retirada do portal);
- sem configuração, vale o **checklist padrão**. Ao salvar pela primeira vez, o padrão vira o modelo inicial com **as mesmas chaves** — por isso as vistorias já gravadas continuam legíveis e comparáveis;
- item retirado fica **inativo** (some das vistorias novas, nada é apagado); cada vistoria nova guarda o **nome do item no momento**, então renomear depois não muda as vistorias antigas;
- a comparação saída × devolução considera também os itens novos da empresa.

## Checklist de retirada pelo celular do motorista (SAL DRIVER, migração 101)

O motorista autorizado de um cliente de frota (site › Minha conta › 🪪 Motorista) marca o checklist da empresa (itens "motorista vê"), informa km e combustível e tira as fotos (frente, traseira, laterais, painel e avarias; até 12) do carro atribuído a ele. Isso grava uma **vistoria de saída "aguardando conferência"** ligada à locação atual:

- **não muda o km do carro, não abre nem fecha saída, não cobra nada e não abre sinistro**;
- um envio pendente por retirada (o segundo é recusado até a equipe conferir);
- aparece nas **pendências do carro** e na fila **📋 Checklist › Checklists enviados pelos motoristas**;
- na tela da vistoria, quem tem **Edita frota** marca **✅ Conferida** (o km passa a valer no carro) ou **⚠️ Com divergência** (com o que divergiu). Fica registrado quem conferiu e quando (auditoria `frota.vistoria_motorista_conferida`);
- na comparação da devolução, a vistoria de saída da equipe (ou a do motorista já conferida) tem preferência sobre a do motorista ainda sem conferência.

## Assinatura do cliente na tela (frente 184)

Na vistoria de **saída** e na de **devolução** aparece o bloco **Assinatura do cliente**:

- A frase mostrada ao cliente é neutra — *“Declaro que acompanhei a vistoria e confiro o estado do veículo descrito acima.”* — e pode ser trocada em **Frota › Checklist › Texto da assinatura** (quem tem `frota.checklist`). **O texto precisa ser revisto pelo jurídico** (pendência registrada); o sistema não traz nenhum texto legal próprio.
- O atendente informa o **nome de quem assina** (obrigatório) e o **CPF/documento** (opcional); o cliente assina no quadro com o dedo ou com o mouse. **Limpar** apaga o quadro.
- A assinatura é guardada como imagem PNG, **criptografada**, na mesma pasta `vistorias` das fotos (já entra no backup), com data, hora e quem registrou. Só aceita PNG de até 300 KB; quadro em branco é recusado.
- Assinar é opcional: **Cliente não assinou** registra a recusa com o motivo. Uma recusa pode ser trocada depois pela assinatura; uma assinatura não pode ser trocada.
- **Depois da assinatura a vistoria não muda.** Fotos enviadas depois ficam marcadas *“após a assinatura”*, e as **observações posteriores** ficam em lista separada, com data e autor.
- Só pessoa registra assinatura, recusa ou observação (o Lion não).
- **LGPD:** ao anonimizar o cliente, a imagem da assinatura é apagada, o nome vira “Cliente anonimizado” e o documento e o motivo são limpos. Fica pendente a decisão sobre prazo legal de guarda (o restante da vistoria — fotos e nome do condutor — continua como era antes).

## Laudo em PDF

**Baixar PDF** gera o laudo com a marca da empresa (o mesmo cabeçalho dos outros PDFs): veículo e placa, tipo, data e hora, km, combustível, quem fez, cliente que acompanhou, checklist item por item, miniaturas das fotos e a assinatura (ou “cliente não assinou”, com o motivo). O laudo da **devolução** traz a comparação com a saída (o que piorou, km rodados, combustível).

**Enviar PDF pelo WhatsApp** só aparece quando a empresa tem o WhatsApp dela conectado, e só envia quando uma pessoa aperta o botão e confirma o número. Cada envio fica registrado na vistoria.

Fotos: até 30 por laudo. As miniaturas são reduzidas quando a biblioteca de imagens está disponível no servidor; sem ela, JPEG e PNG entram como estão (até o limite de tamanho) e as demais são citadas como “não incluídas”.

## Rascunho de cobrança de avaria

Na vistoria de **devolução** com diferenças em relação à saída, **Gerar rascunho de cobrança de avaria** cria um rascunho com **uma linha por item que piorou e o valor em branco**. O sistema nunca sugere valor.

- Nada é cobrado, faturado ou enviado ao cliente sozinho. Quem tem a permissão financeira (`faturamento.emitir`) informa o valor de cada linha (0 = não cobrar) e confirma; cada linha com valor vira uma **cobrança avulsa de avaria** em Faturamento › A faturar — o mesmo caminho que já existia, sem caminho paralelo.
- Só pessoa gera, confirma ou descarta (o Lion não gera nem confirma).
- **Um rascunho por vistoria**: tentar gerar de novo devolve aviso (409). Um rascunho descartado (com motivo) libera gerar outro.
- O rascunho fica ligado à vistoria, ao veículo e à locação/cliente.
- **Locação do balcão (RAC) com reserva/contrato:** as avarias já entram no **fechamento da locação**; nesse caso o botão não gera rascunho e aponta para o fechamento, para não cobrar duas vezes.
- **Carro de contrato Fleet (frente 191, P-184d):** a avaria é cobrada por um caminho só, e quem chega depois recebe **409** dizendo onde está a cobrança. A ligação é a locação da Frota (`fleet_uses.id` = `use_id` do rascunho = `fleet_use_id` do contratinho). (a) Vistoria com rascunho pendente, ou confirmado com cobrança avulsa não cancelada → **Simular/Encerrar contrato** do Fleet com avaria é recusado (`AVARIA_JA_COBRADA`); encerrar sem avaria continua normal; rascunho descartado ou cobranças canceladas liberam. (b) Contratinho encerrado (ou faturado) com avaria → a vistoria não gera nem confirma rascunho; reabrir o contratinho libera. (c) O fechamento da locação do balcão recusa linha de avaria **com valor** quando a vistoria daquela saída já tem rascunho (com 0 fecha). Código: `src/frota/avaria-trava-191.js`; teste: `test/191-avaria-trava.test.js`.
- Os rascunhos pendentes aparecem em **Frota › Checklist**.
- **Abrir sinistro** só abre o formulário de sinistro com o carro preenchido; nada é criado sozinho.

## No celular

Em telas estreitas (390 px), a tabela de itens em Frota › Checklist e a lista de vistorias na ficha do carro viram cartões, sem rolagem lateral. No computador nada muda.

## Segurança

As fotos ficam no servidor, **criptografadas** (como os documentos dos clientes), na pasta `vistorias` dos dados do ZapDesk. Só são abertas por quem está logado e é da mesma empresa.

## API

Rotas em `/api/frota`, com login:

| Método | Caminho | Permissão |
|---|---|---|
| GET | `/vistoria/meta` | `frota.ver` |
| GET | `/veiculos/:id/vistorias` | `frota.ver` |
| GET | `/vistorias/:id` (com a comparação) | `frota.ver` |
| GET | `/fotos/:id` | `frota.ver` |
| POST | `/veiculos/:id/vistorias` (multipart: `kind`, `km`, `fuel` 0–8, `items` JSON, `positions` JSON, `photos[]`) | `frota.editar` |
| POST | `/vistorias/:id/fotos` | `frota.editar` |
| POST | `/vistorias/:id/enviar` | `frota.editar` |
| GET | `/checklist` (itens da empresa, `can_config`), `/checklist/pendentes` (enviados pelos motoristas) | `frota.ver` |
| PUT | `/checklist` `{items:[{k?, label, active, required, for_driver}]}` | `frota.checklist` |
| POST | `/vistorias/:id/conferir` `{result: conferida\|divergente, note}` | `frota.editar` |
| GET | `/vistorias/:id/extras` (assinatura, observações, envios do PDF, rascunho de cobrança e o que a pessoa pode fazer) | `frota.ver` |
| GET / PUT | `/vistoria/declaracao` `{statement}` (frase da assinatura) | `frota.ver` / `frota.checklist` |
| POST | `/vistorias/:id/assinatura` (multipart: `signer_name`, `signer_doc`, `assinatura` PNG) | `frota.editar` |
| POST | `/vistorias/:id/assinatura/recusa` `{reason, signer_name?}` | `frota.editar` |
| GET | `/vistorias/:id/assinatura.png` | `frota.ver` |
| POST | `/vistorias/:id/adendos` `{text}` | `frota.editar` |
| GET | `/vistorias/:id/laudo.pdf` | `frota.ver` |
| POST | `/vistorias/:id/laudo/whatsapp` `{phone, confirmo: true}` | `frota.editar` |
| POST | `/vistorias/:id/cobranca` (gera o rascunho) | `frota.editar` |
| GET | `/vistoria-cobrancas` (rascunhos) | `frota.ver` |
| POST | `/vistoria-cobrancas/:id/confirmar` `{lines:[{id, amount}], customer_name, customer_doc}` | `faturamento.emitir` |
| POST | `/vistoria-cobrancas/:id/descartar` `{reason}` | `frota.editar` ou `faturamento.emitir` |

Site (sessão do portal): `POST /portal/api/me/motorista/checklist` (multipart: `driver_id`, `km`, `fuel` 0–8, `items` JSON, `notes`, `positions` JSON, `photos[]` até 12) — só motorista com acesso liberado e carro atribuído.

Tabelas: `fleet_inspections` e `fleet_inspection_photos` (migração `033_vistoria`); `fleet_checklist_items` e as colunas `source`, `driver_id`, `review_status`, `reviewed_by`, `reviewed_at`, `review_note` em `fleet_inspections` (migração `101_frota_checklist`). `/vistoria/meta` devolve em `items` o checklist ativo da empresa.

Frente 184 (migração `184_vistoria_assinatura`, só acrescenta): `fleet_inspection_signatures`, `fleet_inspection_settings`, `fleet_inspection_addenda`, `fleet_inspection_pdf_sends`, `fleet_inspection_charge_drafts`, `fleet_inspection_charge_lines` e a coluna `after_signature` em `fleet_inspection_photos`. Todas as rotas respeitam empresa e unidade (fora do alcance: 404).
