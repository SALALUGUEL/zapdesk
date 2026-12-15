# 📸 Vistoria com fotos

Fica em **🚗 Frota**: abra o carro e clique em **📸 Fazer vistoria**. Funciona no celular: no menu **☰ Mais**, abra **🚗 Frota e vistoria**. Ver vistorias é para todos; fazer e enviar exige **Edita frota**.

## Na saída e na devolução

1. **Tipo**: Saída, Devolução ou Vistoria avulsa. O sistema sugere Devolução quando o carro está com alguém e Saída quando está na locadora.
   - Na saída e na devolução, a vistoria fica ligada à locação registrada na Frota.
2. **Km e combustível** (de Vazio a Cheio, em oitavos). O km do carro é atualizado se for maior.
3. **Checklist**: cada item é marcado como **OK**, **Avaria** ou **Falta**, com uma observação. O botão "marcar tudo OK" agiliza.
   - Itens: lataria, vidros, faróis, retrovisores, pneus, estepe, ferramentas, bancos, tapetes, painel, ar, som, documento e limpeza.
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

Tabelas: `fleet_inspections` e `fleet_inspection_photos` (migração `033_vistoria`).
