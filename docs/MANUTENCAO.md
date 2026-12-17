# 🔧 Manutenção: ordens de serviço (Frota)

Missão M09. Fica no botão **🚗 Frota**, na aba **🔧 Ordens de serviço** (aparece só para quem tem permissão), e no detalhe de cada veículo (bloco **🔧 Ordens de serviço**, com o botão **➕ Abrir OS**). Código: `src/frota/ordens.js` (migração `047_manutencao`), tela: `public/manutencao.js`, testes: `test/manutencao-os.test.js`.

O agendamento de manutenção pelo robô do WhatsApp (protocolo MNT-) continua como antes (`src/manutencao.js`): ele recebe o pedido do cliente; a OS é o controle interno do serviço na oficina.

## Permissões

| Permissão | O que libera |
|---|---|
| `manutencao.ver` | Ver as ordens de serviço, orçamentos, custos e anexos |
| `manutencao.editar` | Abrir e editar OS, lançar o orçamento, anexar, mandar para a oficina, concluir e cancelar |
| `manutencao.aprovar` | **Aprovar ou reprovar o orçamento** |

As três são **só de pessoas** (`HUMAN_ONLY`): o **Lion (IA) nunca** vê, abre ou aprova OS. O administrador tem todas. Em **Ajustes › Usuários** há duas colunas: **Manutenção (OS)** (ver + editar) e **Aprova OS** (ver + aprovar). Quem aprova não precisa poder editar, e vice-versa.

Lançar a conta a pagar ao concluir exige também **`financeiro.editar`**.

## Campos da OS

Veículo da frota, **tipo** (preventiva, corretiva, sinistro, revisão), **km**, **oficina** (fornecedor cadastrado pelo site, ou nome + CNPJ digitados), **descrição do problema**, data de abertura, **previsão de retorno**, entrada na oficina, conclusão. A numeração é por empresa: **OS-00001**, OS-00002…

O km informado atualiza o km do carro na Frota (só sobe).

## Fluxo

```
aberta ──(enviar orçamento)──▶ orçamento ──(aprovar)──▶ aprovada ──(iniciar)──▶ em execução ──(concluir)──▶ concluída
   ▲                              │
   └────────(reprovar, com motivo)┘
qualquer situação em aberto ──(cancelar, com motivo)──▶ cancelada
```

1. **Aberta:** lance os itens do orçamento (peça ou serviço, quantidade, valor unitário). O total é a soma. Para enviar à aprovação precisa ter oficina e ao menos um item com valor.
2. **Orçamento (aguardando aprovação):** quem tem **Aprova OS** vê o botão **✅ Aprovar orçamento (R$ …)**. A aprovação grava **quem aprovou, quando e o total aprovado** (aparece na OS, no histórico e na auditoria `manutencao.orcamento_aprovado`). Se o orçamento mudou depois de a pessoa abrir a tela, a aprovação é recusada ("o orçamento mudou") e é preciso conferir de novo. **❌ Reprovar** pede o motivo e devolve a OS para "aberta".
3. **Aprovada:** o orçamento não muda mais, nem a oficina. **Iniciar execução** pede a data de entrada na oficina e a previsão de retorno. O carro fica **"Em manutenção" (indisponível)** na Frota. Se o carro estiver com cliente (saída em aberto), o sistema pede para registrar a devolução antes.
4. **Em execução:** passou da previsão de retorno, a OS aparece como atrasada (cartão e painel). **Concluir** pede a data, o km na saída da oficina, o **custo final** (vem preenchido com o aprovado; se passar do aprovado, a observação é obrigatória) e, opcionalmente, a **conta a pagar**.
5. **Concluída** ou **cancelada:** não se edita mais. O carro volta para a situação anterior (normalmente "Disponível"), a menos que exista outra OS em execução para ele ou que alguém tenha mudado a situação à mão.

**Nada é apagado:** itens retirados do orçamento ficam marcados como retirados; cancelar só muda a situação e guarda o motivo. Tudo fica no histórico da OS e na auditoria (`manutencao.*`).

## O que acontece ao concluir

- **Manutenção feita no carro:** vira um lançamento "feito" nas **Manutenções** do veículo (com o número da OS na descrição, a oficina, o km e o custo final), ligado à OS (`fleet_services.work_order_id`).
- **Rentabilidade por carro:** esse lançamento entra em **Manutenção** na 📈 Rentabilidade, pela data de conclusão.
- **Revisão:** OS do tipo revisão concluída passa a ser a "última revisão" do carro e a Frota recalcula a **próxima revisão** (por km e data).
- **Conta a pagar (opcional):** marcando a caixa, o sistema cria no 💰 Financeiro um pagamento a fornecedor **em aberto** (com o CNPJ da oficina, a placa, a referência da OS e o vencimento escolhido). **Nunca é marcada como paga automaticamente**: alguém dá baixa no Financeiro quando pagar. Fica **oculta na Minha conta** do fornecedor (visível = não); quem quiser mostra no Financeiro. Precisa de CNPJ da oficina (cadastro do fornecedor ou CNPJ digitado na OS).
- **Sem contar duas vezes:** a rentabilidade ignora as contas a pagar geradas pela OS (`fin_entries.source = 'manutencao'`), porque o custo já entrou como manutenção feita.

## Peças do estoque (M11)

No detalhe da OS (enquanto em aberto) há a caixa **📦 Peças do estoque**: lança a saída da peça do estoque ligada à OS e ao carro, pelo custo médio, e registra no histórico da OS; dá para devolver a peça não usada. Exige `estoque.movimentar` + `manutencao.editar`. Esse custo entra na rentabilidade **pela saída do estoque**, separado do custo final da OS (que é só a conta da oficina): não inclua no orçamento da oficina as peças que saem do estoque. Veja docs/COMPRAS-ESTOQUE.md.

## Avaliação da oficina

Com a OS **concluída**, o detalhe mostra **⭐ Avaliação do fornecedor**: notas de 1 a 5 em prazo, qualidade, preço e atendimento (quem tem `manutencao.editar` ou o comprador). Uma avaliação válida por OS; anular exige motivo e não apaga. A média da oficina aparece em 📦 Compras › ⭐ Avaliação de fornecedores e na ficha do fornecedor. Veja docs/COMPRAS-ESTOQUE.md (Avaliação de fornecedores).

## Anexos

Orçamento em PDF, nota fiscal/recibo, fotos (PDF, JPG, PNG ou WEBP; até 10 MB cada, 30 por OS). Gravados **cifrados** em `DATA_DIR/manutencao` (mesma chave dos documentos) e incluídos no **backup dos arquivos** para o Dropbox (pasta `manutencao`). Anexo não se apaga.

## Revisões chegando

A aba mostra os carros com revisão chegando (faltando 1.000 km ou 15 dias) ou vencida, pelo mesmo cálculo da Frota (última revisão + intervalo de km/meses do carro), e se o carro já tem OS em aberto. O botão **➕ Abrir OS de revisão** já abre a OS com o tipo revisão.

## Painel

No 📊 Painel (Agora): **Manutenção: ordens de serviço abertas**, com quantas aguardam aprovação (e o valor), quantas estão na oficina, quantas passaram da previsão de retorno e o custo das concluídas no mês. Só aparece para empresas que já abriram alguma OS.

## API (`/api/manutencao`, login da equipe)

| Método e rota | O que faz | Permissão |
|---|---|---|
| `GET /meta` | tipos, situações, oficinas (fornecedores não bloqueados), veículos, o que o usuário pode | ver |
| `GET /resumo` | contadores (abertas, aguardando aprovação, em execução, atrasadas, custo do mês, revisões) | ver |
| `GET /revisoes` | revisões chegando/vencidas e se há OS em aberto | ver |
| `GET /os?status=&vehicle_id=&q=` | lista (`status`: `abertas` padrão, `atrasadas`, uma situação ou vazio = todas) | ver |
| `POST /os` | abrir | editar |
| `GET /os/:id` | detalhe com itens, anexos, histórico e conta a pagar | ver |
| `PUT /os/:id` | editar dados | editar |
| `PUT /os/:id/itens` | `{ items: [{ kind, description, qty, unit }] }` substitui o orçamento | editar |
| `POST /os/:id/enviar` | aberta → orçamento | editar |
| `POST /os/:id/aprovar` | `{ total_cents }` (confere o valor visto) | **aprovar** |
| `POST /os/:id/reprovar` | `{ reason }` | **aprovar** |
| `POST /os/:id/iniciar` | `{ started_date, expected_return }` | editar |
| `POST /os/:id/concluir` | `{ finished_date, km, final_cost, final_note, conta_pagar, due_date }` | editar (+ `financeiro.editar` para a conta a pagar) |
| `POST /os/:id/cancelar` | `{ reason }` | editar |
| `POST /os/:id/anexos` | multipart `file` + `kind` (orcamento, nota, foto, outro) | editar |
| `GET /os/:id/anexos/:fileId` | baixa o anexo (decifrado) | ver |

Tudo é isolado por empresa (`company_id`): OS, veículo e fornecedor de outra empresa não aparecem nem podem ser usados.

## Tabelas (migração 047)

`fleet_work_orders` (a OS), `fleet_work_order_items` (itens do orçamento, com `removed_at`), `fleet_work_order_files` (anexos), `fleet_work_order_events` (histórico) e a coluna `fleet_services.work_order_id`. O tipo de manutenção **sinistro** foi acrescentado às manutenções da Frota.
