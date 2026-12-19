# 🧾 Multas e indicação de condutor

Fica em **🚗 Frota › 🧾 Multas**. Com as mesmas permissões da frota: todos veem, e quem tem **Edita frota** lança e altera.

## Passo a passo

1. **Lançar a multa** (➕ Lançar multa). Informe:
   - placa e data da infração;
   - se tiver: hora, nº do auto (AIT), órgão, local, infração, pontos, valor, data em que a notificação chegou, prazo para indicar e vencimento do boleto.
   
   Pela placa e pela data, o sistema procura nas saídas da Frota **quem estava com o carro** e preenche nome, CPF/CNPJ e WhatsApp do cliente.
   
   Se o prazo para indicar ficar vazio, vale **30 dias depois da notificação**.
2. **Avisar o cliente** (📲 Avisar o cliente e pedir o condutor):
   - abre a solicitação **"Multa e indicação de condutor"** para o cliente, com os dados da multa;
   - manda o protocolo e a chave no WhatsApp dele.
   
   Ele responde pelo site com nome, CPF e foto da CNH de quem dirigia. A multa fica **"Aguardando o cliente indicar o condutor"**.
3. **Condutor informado.** Quando o cliente preencher o condutor no formulário, aparece o botão **Usar estes dados**. Também dá para preencher à mão em ✏️ Editar. A multa passa para **"Condutor informado (falta indicar ao órgão)"**.
4. **Indicar ao órgão** no site do órgão autuador e clicar em **✅ Marcar como indicada ao órgão**. A data da indicação fica registrada.
5. **Repasse**: em ✏️ Editar, escolha a cobrança e, se for diferente da multa, o valor a cobrar.
   - Opções de cobrança: A definir, Cobrar do cliente, Cobrada, Cliente pagou, Não cobrar.
   - O cartão "A cobrar" soma o que falta receber.

## Situações

| Situação | Quer dizer |
|---|---|
| Recebida | falta avisar o cliente |
| Aguardando o cliente indicar o condutor | cliente avisado |
| Condutor informado | falta indicar ao órgão |
| Condutor indicado ao órgão | indicação feita |
| Em recurso | multa contestada |
| Encerrada | caso finalizado |
| Cancelada / anulada | multa sem efeito |

## Prazos e lembretes

- Multa em aberto com prazo de indicação **em até 7 dias** (ou vencido):
  - aparece em destaque na lista;
  - entra no selo do botão 🚗 Frota;
  - aparece no **📊 Painel** ("Multas com prazo de indicação em até 7 dias").
- **Aviso automático** (Ajustes › 🔔 Avisos automáticos › "Multa: lembrete do prazo para indicar o condutor"):
  - manda uma vez no WhatsApp do cliente, N dias antes do prazo (padrão: 5);
  - vale para multas que ainda esperam o cliente;
  - leva o protocolo e o link da solicitação.
- O detalhe de cada veículo lista as multas da placa.

## API

Rotas em `/api/frota`, com login:

| Método | Caminho | Permissão |
|---|---|---|
| GET | `/multas?q=&status=abertas\|<situação>\|cobrar&alert=sim` | `frota.ver` |
| GET | `/multas/quem?plate=&date=AAAA-MM-DD` (quem estava com o carro) | `frota.ver` |
| GET | `/multas/:id` | `frota.ver` |
| POST | `/multas` | `frota.editar` |
| PUT | `/multas/:id` | `frota.editar` |
| POST | `/multas/:id/avisar` (abre a solicitação e avisa no WhatsApp) | `frota.editar` |

Tabela: `fleet_fines` (migração `032_multas`).

## Ligações entre módulos (107)

Ver [LIGACOES.md](LIGACOES.md): carros do contrato público, nota → fatura, requisição da OS, pneus pelo Compras, conta a receber da venda do carro e defesa/recurso de multa com modelo do Jurídico.
