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

Site (sessão do portal): `POST /portal/api/me/motorista/checklist` (multipart: `driver_id`, `km`, `fuel` 0–8, `items` JSON, `notes`, `positions` JSON, `photos[]` até 12) — só motorista com acesso liberado e carro atribuído.

Tabelas: `fleet_inspections` e `fleet_inspection_photos` (migração `033_vistoria`); `fleet_checklist_items` e as colunas `source`, `driver_id`, `review_status`, `reviewed_by`, `reviewed_at`, `review_note` em `fleet_inspections` (migração `101_frota_checklist`). `/vistoria/meta` devolve em `items` o checklist ativo da empresa.
