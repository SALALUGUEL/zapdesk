# 🛡️ Sinistros e seguros (Frota)

Missão M10. Fica no botão **🚗 Frota**, na aba **🛡️ Sinistros e seguros** (aparece só para quem tem permissão), e no detalhe de cada veículo (bloco **🛡️ Seguro e sinistros**, com **🚨 Registrar sinistro** e **📄 Nova apólice**). Código: `src/frota/sinistros.js` (migração `048_sinistros`), tela: `public/sinistros.js`, testes: `test/sinistros.test.js`.

**Não há integração com seguradoras** (nenhuma API disponível): apólices, avisos de sinistro, regulação e indenização são lançados à mão. Nenhuma seguradora ou apólice vem pré-cadastrada.

A solicitação "avaria, batida ou sinistro" da Área do cliente continua chegando como solicitação do site; o sinistro é o controle interno do caso.

## Permissões

| Permissão | O que libera |
|---|---|
| `sinistros.ver` | Ver sinistros e apólices (valores, terceiros, anexos, histórico) |
| `sinistros.editar` | Registrar e editar sinistros e apólices, anexar, mudar o andamento (análise, aguardando seguradora, encerrar), cancelar, imobilizar/liberar o carro e abrir a OS do conserto |
| `sinistros.decidir` | **Decisões com dinheiro:** registrar a aprovação ou a negativa da seguradora, a indenização recebida e **cobrar o cliente** |

As três são **só de pessoas** (`HUMAN_ONLY`): o **Lion (IA) nunca** vê, registra ou decide. O administrador tem todas. Em **Ajustes › Usuários** há duas colunas: **Sinistros** (ver + editar) e **Decide sinistros** (ver + decidir). Quem decide não precisa poder editar, e vice-versa.

Lançamentos no 💰 Financeiro (conta a pagar do prêmio, conta a receber do cliente) exigem também **`financeiro.editar`**. Abrir a OS do conserto exige também **`manutencao.editar`**.

## Apólices

Campos: **abrangência** (um veículo ou frota com vários veículos), **nº da apólice**, **seguradora** (+ CNPJ), **corretor** (+ CNPJ/CPF), **vigência** (início e fim), **coberturas** (texto, uma por linha), **franquia**, **prêmio** e **parcelas**, observações, anexos (PDF da apólice, boletos).

- **Vigência** calculada: ainda não começou, vigente, **vence em até 30 dias**, vencida, cancelada.
- **Alerta de vencimento:** a lista "Vencendo em 30 dias ou vencidas sem renovação" mostra as apólices que vencem nos próximos 30 dias (some quando todos os carros já têm outra apólice que vai além) e as que venceram há até 30 dias deixando algum carro ativo sem apólice vigente. O mesmo número aparece nos cartões da aba, no selo da aba e no 📊 Painel.
- **Vencimento do seguro na Frota:** ao salvar, o campo "vencimento do seguro" de cada carro passa a ser o fim da apólice ativa mais longa dele (só avança, nunca volta). Assim as pendências da Frota continuam valendo.
- **Retirar um carro** de uma apólice de frota não apaga o vínculo (fica marcado como retirado). **Cancelar** a apólice pede o motivo e não apaga nada.

### Prêmio: conta a pagar (opcional)

Na apólice, **💰 Lançar conta a pagar do prêmio** cria **uma** conta a pagar **em aberto** no Financeiro (para a seguradora ou o corretor, com o CNPJ informado na apólice; valor padrão = prêmio). **O sistema nunca paga:** alguém dá baixa no Financeiro quando pagar. Fica oculta na Minha conta (visível = não). Demais parcelas, lance no Financeiro: com a placa, o sistema sugere que é parcela desta apólice e a pessoa liga em **💰 Pagamentos do prêmio no Financeiro** (156; detalhes em docs/FROTA.md › "Parcela do prêmio lançada no Financeiro").

**Sem contar duas vezes:** desde a 150 (P-64) o **prêmio é dividido automaticamente entre os carros** cobertos (quadro **🧮 Divisão do prêmio por carro** na apólice, com CSV) e essa divisão é o custo do seguro de cada carro na Rentabilidade, TCO, BI e Precificação. A conta a pagar do prêmio é só o **pagamento** da apólice: vai **sem placa**, com `source = 'seguro'`, e nunca entra no custo do carro, mesmo que alguém ponha a placa depois. Regras em docs/FROTA.md › "Apólice coletiva dividida entre os carros".

## Sinistros

Campos: veículo, **tipo** (colisão, roubo/furto, avaria, danos a terceiros, vidros, outro), **data, hora e local**, descrição, **nº do B.O.**, **nº do sinistro na seguradora**, **condutor** (nome e CPF), **cliente** (nome; com CPF/CNPJ do CRM fica ligado ao cadastro), **contrato** (pelo número; liga também a reserva do contrato), **apólice acionada**, **terceiros envolvidos** (nome, documento, telefone, placa, veículo, seguradora, observação; até 10), **franquia**, **valor estimado**, anexos e histórico. Numeração por empresa: **SIN-00001**, SIN-00002…

Ao registrar, o sistema **sugere** (e a pessoa pode trocar): quem estava com o carro na data (saída da Frota → cliente e CRM), os contratos desse cliente e a apólice vigente na data (com a franquia dela).

### Fluxo

```
aberto ─▶ em análise / regulação ─▶ aguardando seguradora ─▶ [aprovado] ─▶ [indenizado] ─▶ encerrado
                 ▲                          │
                 └──── (recurso) ◀── [negado] ─▶ encerrado
aberto / em análise ─▶ encerrado (resolvido sem seguradora)
qualquer situação em aberto ─(cancelar, com motivo)─▶ cancelado
```

- Entre colchetes: **decisões** — só com `sinistros.decidir`, pela caixa **⚖️ Decisão da seguradora**. **Aprovado** pede o valor aprovado; **negado** pede o motivo; **indenizado** pede o valor e a data recebidos (pede para conferir de novo se o valor mudou). Fica registrado **quem e quando** (no sinistro, no histórico e na auditoria `sinistros.decisao_*`). A troca de situação comum recusa essas três (`DECISAO_HUMANA`).
- Registrar a indenização **não lança nada** no Financeiro (entrada de dinheiro é conferida e lançada pelo financeiro).
- **Encerrado** ou **cancelado:** não se edita mais. Nada é apagado.

### Cobrar o cliente

**🧾 Cobrar o cliente (franquia / avaria)**, só com `sinistros.decidir`: registra o valor cobrado, quem decidiu e quando. Opcionalmente (com `financeiro.editar`) cria **uma** conta a receber **em aberto** no Financeiro, com o CPF/CNPJ do cliente (CRM, informado ou do condutor), a placa e a referência SIN-…, **oculta na Minha conta** até alguém decidir mostrar. **Nada é enviado ao cliente nem cobrado automaticamente.** Essa conta tem a placa, então entra como receita do carro na rentabilidade (compensa o conserto, que entra como manutenção pela OS).

### Carro "Sinistrado"

A Frota ganhou a situação **Sinistrado** (indisponível). O carro fica assim:
- sempre em **roubo/furto**;
- quando se marca **"Carro parado"** no registro ou **🚧 Carro parado (Sinistrado)** no sinistro.

**✅ Liberar carro na Frota** devolve a situação anterior (se ninguém mudou à mão e se nenhum outro sinistro ainda o imobiliza). **Cancelar** o sinistro libera; **encerrar** pergunta se libera (em perda total, deixe sinistrado e depois marque inativo/vendido na Frota). Se o carro entrar em uma OS em execução, a OS assume ("Em manutenção") e, ao concluir, o carro volta a Disponível.

### OS do conserto (M09)

**🔧 Abrir OS de sinistro** (precisa também de `manutencao.editar`) abre uma ordem de serviço do tipo **sinistro** para o carro, com o nº SIN na descrição, e liga ao sinistro. A OS segue o fluxo normal (orçamento, aprovação humana, execução, conclusão) e o custo entra na rentabilidade pela OS. Também dá para ligar uma OS já existente do mesmo carro.

## Anexos

Fotos, B.O., laudos, orçamentos, cartas da seguradora, PDF da apólice e boletos (PDF, JPG, PNG ou WEBP; até 10 MB cada, 40 por sinistro/apólice). Gravados **cifrados** em `DATA_DIR/sinistros` e incluídos no **backup dos arquivos** (pasta `sinistros`). Anexo não se apaga.

## Painel

No 📊 Painel (Agora): **Sinistros e seguros** — sinistros abertos, aguardando seguradora, carros sinistrados, apólices vigentes, vencendo em 30 dias e vencidas sem renovação. Só aparece para empresas que já cadastraram alguma apólice ou sinistro.

## API (`/api/sinistros`, login da equipe)

| Método e rota | O que faz | Permissão |
|---|---|---|
| `GET /meta` | tipos, situações, fluxo, veículos, o que o usuário pode | ver |
| `GET /resumo` | contadores | ver |
| `GET /vencendo` | apólices vencendo / vencidas sem renovação | ver |
| `GET /sugestao?vehicle_id=&date=` | quem estava com o carro, contratos do cliente, apólice vigente | ver |
| `GET /apolices?vigencia=&vehicle_id=&q=` | lista (`vigencia`: `ativas` padrão, `vencendo`, `vencidas`, `canceladas`, vazio = todas) | ver |
| `POST /apolices` · `PUT /apolices/:id` | cadastrar / editar (`vehicle_ids: [..]`) | editar |
| `GET /apolices/:id` | detalhe com veículos, sinistros, anexos, histórico | ver |
| `POST /apolices/:id/cancelar` | `{ reason }` | editar |
| `POST /apolices/:id/conta-pagar` | `{ payee, amount, due_date }` | editar + `financeiro.editar` |
| `POST /apolices/:id/anexos` · `GET /apolices/:id/anexos/:fileId` | anexo | editar / ver |
| `GET /sinistros?status=&vehicle_id=&q=` | lista (`status`: `abertos` padrão, uma situação ou vazio = todos) | ver |
| `POST /sinistros` · `PUT /sinistros/:id` | registrar / editar | editar |
| `GET /sinistros/:id` | detalhe | ver |
| `POST /sinistros/:id/situacao` | `{ status, note, liberar_carro }` (sem dinheiro) | editar |
| `POST /sinistros/:id/decisao` | `{ decision: aprovado\|negado\|indenizado, amount, date, note }` | **decidir** |
| `POST /sinistros/:id/cobrar` | `{ amount, note, lancamento, doc, due_date }` | **decidir** (+ `financeiro.editar` para o lançamento) |
| `POST /sinistros/:id/cancelar` | `{ reason }` | editar |
| `POST /sinistros/:id/imobilizar` · `/liberar-carro` | situação "Sinistrado" na Frota | editar |
| `POST /sinistros/:id/os` | abre OS de sinistro (M09) | editar + `manutencao.editar` |
| `POST /sinistros/:id/anexos` · `GET /sinistros/:id/anexos/:fileId` | anexo | editar / ver |

Tudo é isolado por empresa (`company_id`): sinistro, apólice, veículo, cliente, contrato, reserva e OS de outra empresa não aparecem nem podem ser usados.

## Tabelas (migração 048)

`fleet_insurance_policies` (apólice), `fleet_insurance_policy_vehicles` (veículos da apólice, com `removed_at`), `fleet_claims` (sinistro), `fleet_insurance_files` (anexos de apólice e sinistro), `fleet_insurance_events` (histórico). A situação **sinistrado** foi acrescentada aos veículos da Frota (`src/frota/store.js`); na importação de planilha, "sinistrado" passa a virar essa situação (antes virava "inativo").

## O que não faz (ainda)

- Integração com seguradoras/corretoras (aviso de sinistro, acompanhamento, boletos): nenhuma API disponível.
- Conta a receber da indenização da seguradora no Financeiro (lançar à mão).
- Parcelamento automático do prêmio (uma conta por apólice; as demais parcelas vão no Financeiro).
- Devolução do prêmio na apólice cancelada (o custo conta até o cancelamento; o reembolso da seguradora, se houver, se lança à mão no Financeiro).
