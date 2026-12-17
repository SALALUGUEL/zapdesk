# 🗄️ Patrimônio (bens não veiculares)

Botão **🗄️ Patrimônio** na barra lateral (computador). Aparece para quem tem "Patrimônio: ver" (o administrador sempre). Cadastrar e alterar exige "Patrimônio: gerenciar". Os **veículos continuam na 🚗 Frota**: aqui ficam equipamentos, móveis, informática, imóveis/benfeitorias e ferramentas.

Código: `src/patrimonio.js` (migração `064_patrimonio`; a `073_assistencia_baixa_patrimonio`, registrada em `src/frota/assistencia.js`, só acrescenta as contas da baixa nas categorias e `pat_disposal_postings`), tela `public/patrimonio.js`, rotas `/api/patrimonio` (nova: `POST /bens/:id/baixa/lancamento`, com `dry=1` para a prévia e `received_account_id`), testes `test/patrimonio.test.js` e `test/patrimonio-baixa-escopo.test.js`.

**Nada vem pré-cadastrado.** Nem bens, nem categorias. As categorias sugeridas só entram quando uma pessoa clica em "✨ Usar categorias sugeridas".

## 1. Cadastro de bens

- **Código patrimonial** sequencial por empresa do sistema: `PAT-00001`, `PAT-00002`… Não se repete nem é reaproveitado.
- Dados do bem:
  - descrição e categoria;
  - **CNPJ dono**, entre as empresas do grupo (M07). Se ficar vazio, vale o CNPJ padrão;
  - unidade, responsável (um usuário do sistema ou um nome digitado) e localização;
  - data e valor de aquisição, fornecedor, nota fiscal (texto) e número de série;
  - vínculo opcional com um **pedido de compra** (Compras, só leitura);
  - observações.
- **Situação:** em uso, em manutenção, ociosa, baixada, vendida. "Em manutenção" e "ociosa" mudam pelos botões do bem. "Baixada" e "vendida" vêm só da baixa (seção 3).
- **Anexos cifrados** (foto, nota fiscal, termo assinado, comprovante da baixa, outro): PDF ou imagem de até 10 MB. Ficam em `DATA_DIR/patrimonio`, com a mesma chave dos documentos, e entram no backup dos arquivos no Dropbox. Quem tem "Patrimônio: ver" abre; quem gerencia pode **arquivar** um anexo, mas o arquivo nunca é apagado. Abrir um anexo fica registrado na auditoria.
- Unidade, responsável e localização **só mudam por transferência** (seção 4), para ficar no histórico.

## 2. Depreciação

- **Linear mensal**: (custo − valor residual) ÷ vida útil em meses. A última parcela ajusta os centavos, de modo que a soma fecha exatamente em custo − residual. Exemplos:
  - R$ 12.000,00 em 120 meses dá R$ 100,00 por mês;
  - R$ 1.000,00 em 3 meses dá 333,33 + 333,33 + 333,34.
- **Por bem:** vida útil, valor residual e início da depreciação (AAAA-MM). Sem informar:
  - a vida útil vem da categoria;
  - o residual é o % padrão da categoria;
  - o início é o **mês seguinte à aquisição**.
- **Fim:** a depreciação termina no último mês da vida útil ou no **mês anterior ao da baixa**.
- **Valor contábil em uma data** = custo − depreciação dos **meses completos anteriores** ao mês da data. O valor contábil "hoje" já desconta o mês passado.
- **Tabela mês a mês** no detalhe do bem: mês, parcela, acumulada, valor contábil e o lançamento na Contabilidade, quando houver.
- **Categorias** (aba 📉 Depreciação › Categorias): nome, tipo, vida útil padrão, residual padrão (%), referência da taxa e as duas contas contábeis (despesa de depreciação e depreciação acumulada). Uma categoria que não serve mais é **desativada**; nada é apagado.
- **Categorias sugeridas:** vida útil pelas taxas do **Anexo III da IN RFB 1.700/2017**, apenas como **referência**, com o aviso "conferir com o contador (P-18)". Nada é imposto: a equipe ajusta por categoria e por bem.

  | Categoria | Vida útil | Taxa de referência |
  |---|---|---|
  | Móveis e utensílios | 10 anos | 10% a.a. |
  | Máquinas e equipamentos | 10 anos | 10% a.a. |
  | Equipamentos de informática | 5 anos | 20% a.a. |
  | Aparelhos de telefonia | 5 anos | 20% a.a. |
  | Ferramentas | 5 anos | 20% a.a. |
  | Instalações | 10 anos | 10% a.a. |
  | Edificações | 25 anos | 4% a.a. |
  | Benfeitorias em imóvel de terceiros | 5 anos | o contrato de locação manda: ajustar |

### Lançamentos contábeis da depreciação (só por ação humana)

- Na aba 📉 Depreciação, escolha o mês e clique em **"⚙️ Gerar lançamentos do mês"**. Aparece primeiro uma **prévia**: por CNPJ, os bens que entram, os que já têm lançamento e os pendentes, cada um com o motivo. Depois, **"✅ Criar os rascunhos na Contabilidade"**.
- O lançamento é criado pela função pública `createEntry` de `src/contabilidade.js`, a mesma do lançamento manual:
  - **um rascunho por CNPJ e mês**;
  - data no último dia do mês;
  - documento `PAT-DEP-AAAA-MM`;
  - **D despesa de depreciação / C depreciação acumulada**, com as contas da categoria somadas por conta;
  - o histórico lista os códigos dos bens.
- O lançamento nasce **rascunho**. Uma pessoa confere e lança na 📒 Contabilidade. Nada é lançado sozinho.
- **Quem pode:** quem tem "Patrimônio: gerenciar" **e** "Contabilidade: lançar". Mês futuro é recusado.
- **Idempotente por bem e mês** (`pat_depr_postings`): um bem que já tem rascunho ou lançamento válido naquele mês não entra de novo.
- Se o rascunho for **descartado**, ou o lançamento **estornado**, na Contabilidade, o bem fica livre para gerar de novo. O vínculo antigo continua guardado.
- **Pendências**, que não entram:
  - bem sem CNPJ dono;
  - categoria sem as duas contas;
  - mês fechado na Contabilidade para o CNPJ.
- Enquanto o bem tiver lançamento válido, **valor, data de aquisição, vida útil, residual e início da depreciação ficam travados**. Para mudar, descarte o rascunho ou estorne o lançamento antes.
- O **plano de contas sugerido** da Contabilidade tem "(−) Depreciação acumulada — outros bens" (1.2.2.92), mas **não tem** conta de despesa de depreciação de outros bens. Cadastre uma conta de despesa analítica para isso (confirmar com o contador, P-18).

## 3. Baixa e venda

- Botão **"⬇️ Dar baixa / vender"**. Campos:
  - **motivo** (venda, perda, furto/roubo, doação, sucata) e **data**;
  - **valor de venda**, aceito só em venda e sucata (venda exige valor);
  - comprador, observação e comprovante anexado (cifrado). A observação é obrigatória em perda e furto: o que houve e o número do B.O.
- O sistema grava o **valor contábil na data da baixa** e o **ganho/perda de capital = valor de venda − valor contábil**. Exemplo: um bem de R$ 12.000,00 comprado em janeiro e vendido em 10/07 por R$ 11.000,00 depreciou de fevereiro a junho (5 × R$ 100,00). O valor contábil é R$ 11.500,00, e a venda dá **perda de R$ 500,00**.
- **Nunca apaga:**
  - o bem fica "vendido" (motivo venda) ou "baixado" (os demais motivos), com todo o histórico;
  - não pode mais ser editado, transferido ou baixado de novo;
  - sai da lista de ativos (filtro "Baixados e vendidos").
- O ganho/perda está no relatório "Baixas e vendas". O lançamento contábil da baixa é gerado à parte, por uma pessoa (seção 3.1).

### 3.1 Lançamento contábil da baixa/venda (só por ação humana)

- No bem baixado ou vendido aparece **"📒 Gerar lançamento da baixa"**. Só para quem tem **"Patrimônio: gerenciar" E "Contabilidade: lançar"**; o Lion nunca gera.
- Primeiro sai uma **prévia** com as partidas e o que falta; ao confirmar, vira **um RASCUNHO** na 📒 Contabilidade pela função pública `createEntry` (data = data da baixa, CNPJ = dono do bem, documento `PAT-BX-PAT-00001`). Uma pessoa confere e lança lá.
- Partidas (linhas com valor zero não entram):

| Partida | Valor | Conta |
|---|---|---|
| C baixa do custo do bem | valor de aquisição | **Conta do bem (custo)** da categoria |
| D baixa da depreciação acumulada | custo − valor contábil na data | Depreciação acumulada da categoria |
| D valor recebido | valor de venda | escolhida na hora (caixa, banco ou cliente a receber) |
| D perda na baixa/venda | valor contábil − venda (se positivo) | **Perda** da categoria |
| C ganho na baixa/venda | venda − valor contábil (se positivo) | **Ganho** da categoria |

- As três contas novas da categoria (**conta do bem, ganho e perda**) ficam em 📉 Depreciação › Categorias, **vazias por padrão** — referência, **conferir com o contador (P-18)**. Sem elas (ou sem a conta do valor recebido, quando houve venda, ou sem CNPJ dono, ou com o mês fechado) a prévia lista o que falta e nada é criado.
- **Idempotente por bem** (`pat_disposal_postings`): com rascunho ou lançamento válido não cria outro. Rascunho **descartado** ou lançamento **estornado** na Contabilidade libera gerar de novo.
- A depreciação acumulada usada é a calculada até o mês anterior ao da baixa. Se os lançamentos mensais de depreciação não foram todos gerados, o contador ajusta (o histórico do rascunho avisa: P-18).
- Fica no histórico do bem e na auditoria (`patrimonio.baixa_lancamento`).

## 4. Transferências e termo de responsabilidade

- **"🔁 Transferir"** muda a unidade, o responsável (usuário ou nome) e/ou a localização, com data e observação. Cada transferência fica no histórico do bem e na aba 🔁 Movimentações: de/para, quem fez e quando.
- **Termo de responsabilidade** imprimível (HTML, com o botão "Imprimir / salvar em PDF"). Traz código, descrição, série, unidade, local, responsável (e o anterior, na transferência), data e espaço para as assinaturas.
  - Abre sozinho ao transferir com um responsável.
  - Também sai do bem ("📄 Termo de responsabilidade", com o responsável atual) e de cada transferência no histórico.
  - Depois de assinado, anexe ao bem como "Termo assinado".
- Mudanças de situação (em uso, em manutenção, ocioso), edições, baixas e resultados de inventário também ficam no histórico.

## 5. Inventário e etiquetas

- Aba **📋 Inventário** › "Abrir inventário" de uma unidade, ou de todas. A lista conferível são os **bens ativos daquela unidade no momento da abertura**.
- Cada bem é marcado **✅ Conferido** ou **❌ Não encontrado**, com data e quem marcou, mais uma observação opcional. A marcação pode ser desfeita enquanto o inventário estiver aberto.
- **Encerrar** congela o inventário e grava o resultado no histórico de cada bem. O CSV do inventário fica disponível depois.
- Bens não encontrados em inventário aberto aparecem no selo do botão e no cartão do Painel.
- **Etiquetas** (HTML para imprimir): o **código patrimonial em texto grande** e um **QR Code** com o código, gerado em SVG pelo pacote `qrcode`, que já é usado no projeto. Saem de um bem ("🏷️ Etiqueta") ou de todos os bens ativos de uma unidade ("🏷️ Etiquetas").

## 6. Relatórios (CSV)

Aba **⬇️ Relatórios**. CSV com `;` e vírgula decimal, protegido contra fórmulas; cada exportação fica na auditoria.

- **Bens:** cadastro, valores, depreciação mensal, acumulada e valor contábil.
- **Depreciação do mês:** por bem e CNPJ, com o lançamento contábil e o total.
- **Movimentações.**
- **Baixas e vendas:** valor contábil, venda e ganho/perda.
- **Inventário:** resultado de cada bem.

## 7. Permissões, auditoria e isolamento

| Quem | O quê |
|---|---|
| "Patrimônio: ver" | Ver bens, detalhes, anexos, tabela de depreciação, movimentações, inventários, termos, etiquetas e relatórios |
| "Patrimônio: gerenciar" (só pessoas, `HUMAN_ONLY`) | Cadastrar e editar bens e categorias, anexar e arquivar anexos, mudar a situação, transferir, abrir, marcar e encerrar inventários, **dar baixa/vender** e **gerar os lançamentos** (estes exigem também "Contabilidade: lançar") |
| Administrador | Tudo |
| Lion (IA) | **Só consulta**: lista resumida de bens (código, descrição, categoria, unidade, situação, valores) e contadores. Não vê responsável, fornecedor, anexos nem detalhe; nunca cadastra, transfere, baixa, vende nem gera lançamento |

- As permissões são marcadas em Ajustes › Usuários (colunas "Patrimônio (ver)" e "Patrimônio (gerenciar)").
- Toda mudança chama `audit()`, com ações `patrimonio.*`.
- Tudo é isolado por `company_id`: outra empresa não vê, não altera e não referencia bens, categorias, CNPJs, unidades, usuários ou pedidos de compra que não sejam dela. A sequência do código também é por empresa.

### Escopo por unidade (M07)

Vale a mesma regra dos carros (`src/core/escopo.js`, docs/EMPRESAS.md): o funcionário marcado como **"restrito às suas unidades"**

- só vê na lista, no detalhe, nas movimentações, nos relatórios CSV, nas etiquetas, no resumo e no selo os **bens das suas unidades** (bem **sem unidade** não aparece para ele);
- bem de outra unidade responde "não encontrado" (não revela que existe), também para editar, transferir, dar baixa, anexar e gerar lançamentos;
- cadastra e transfere **só para uma das suas unidades** (com uma unidade só, ela é usada no cadastro);
- abre e confere inventário **só das suas unidades** (o inventário "todas as unidades" fica fora do alcance dele);
- ao gerar os lançamentos de depreciação do mês, entram só os bens das suas unidades.

Para quem não é restrito, para o administrador e para o Lion **nada muda**.

## 8. Painel

Cartão "Patrimônio", que aparece só depois do primeiro bem cadastrado:

- bens ativos;
- valor contábil e custo;
- bens em manutenção;
- não encontrados em inventário aberto;
- bens sem lançamento de depreciação no mês anterior.

## 9. O que ficou de fora (por enquanto)

- **Lançamento da baixa sem a conta escolhida por pessoa:** as contas de ganho, perda e do bem não têm padrão de propósito (P-18).
- **Depreciação acelerada, por turnos ou com reavaliação/impairment:** só a linear.
- **Leitura do QR pela câmera** para conferir o inventário: a etiqueta traz o código, e a conferência é feita na lista.
- **Lançamento automático:** é proposital. Os lançamentos só são criados por uma pessoa e só são lançados por uma pessoa.
