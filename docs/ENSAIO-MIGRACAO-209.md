# Ensaio da migração LOCAVIA → SAL com base grande (frente 209)

Ensaio de ponta a ponta, feito em 23/12/2026, com uma base de origem **100% fictícia** e grande: 3.000 clientes, 150
veículos e 10.293 linhas em 12 arquivos. Tudo foi feito pelas mesmas rotas que a tela **📥 Migração** usa, no servidor
de verdade. Depois da migração o ensaio **operou** em cima da base migrada (locação nova, devolução, recebimento, multa,
relatórios) e mediu pesquisa e listas.

Este documento continua o ensaio anterior, menor ([ENSAIO-MIGRACAO-177.md](ENSAIO-MIGRACAO-177.md)). A referência do
módulo é [MIGRACAO.md](MIGRACAO.md).

> **Importante.** O layout dos arquivos deste ensaio foi **inventado**. O layout real do LOCAVIA ainda não chegou
> (pendências P-23 e P-04). Tudo o que depende do arquivo real está marcado como **não confirmado** e listado na seção 9.

Como repetir o ensaio (ferramenta de quem desenvolve; não roda no `npm test` nem entra na imagem):

```
TMPDIR=/uma/pasta/temporaria node scripts/ensaio-migracao.mjs --relatorio=saida.md --arquivos=pasta-dos-csv
```

- `scripts/ensaio-migracao-dados.mjs` gera a base (sempre igual: mesma semente, mesmos arquivos byte a byte).
- `scripts/ensaio-migracao.mjs` sobe o servidor num banco temporário, migra, confere, opera e escreve a tabela de
  invariantes. Leva cerca de 1 minuto. `--arquivos=pasta` grava os 12 CSV para abrir no Excel ou subir pela tela.

## 1. O que o módulo importa hoje

Um arquivo por tipo de dado ("entidade"). Cada arquivo vira um **lote**. São 31 entidades:

| Grupo | Entidades | Para onde vai |
|---|---|---|
| Pessoas | clientes (PF e PJ), condutores, endereços, contatos, análises de crédito | cadastro de clientes (CRM) e Cadastros LOCAVIA |
| Frota | veículos, taxas do veículo (IPVA, licenciamento), manutenções, ordens de serviço e seus itens, sinistros, desmobilizações, multas | Frota |
| Preços | tarifas RAC por modelo, tarifas Acordo por cliente, tarifas CaaS/Fleet | Tabela de preços e Fleet |
| Fleet | contratos master, itens do master, serviços adicionais, contratinhos | Fleet (faturamento automático entra **desligado**) |
| Locações na rua | contratos RAC **abertos** | uso aberto na Frota + histórico |
| Financeiro em aberto | faturas em aberto (uma linha por parcela), contas a receber, contas a pagar, alienações e suas parcelas, NF de entrada | Financeiro (cobrança automática **pausada**, fora do portal do cliente) |
| Histórico | contratos encerrados, faturas pagas, recibos | só consulta (aba Histórico importado); trava a continuação da numeração |
| Reservas | reservas futuras | pedido aguardando análise |
| Anexos | arquivos soltos ou ZIP, ligados pelo nome do arquivo | documento do registro |

### Formato aceito

- Planilha **.xlsx** ou **.csv**. Planilha antiga **.xls não é lida** (salvar como .xlsx ou .csv).
- Limites por arquivo: 25 MB e 20.000 linhas. Arquivo maior: dividir.
- CSV separado por **ponto e vírgula, vírgula ou tab**; texto em **UTF-8 (com ou sem BOM) ou Latin-1**; valores entre
  aspas; linhas em branco no meio; até 2 linhas de cabeçalho do relatório antes dos títulos das colunas.
- Datas: `31/12/2026`, `31/12/26`, `31.12.2026`, `2026-12-31`, com ou sem hora, e número de série do Excel.
- Valores: `1.500,00`, `1500,00`, `R$ 1.500,00`, `1500.00`, `1500`. **`1.500` (ponto sem vírgula) é recusado**, porque
  pode ser mil e quinhentos ou um e meio (P-177b).
- CPF/CNPJ: com ou sem máscara. Zero à esquerda perdido pelo Excel é recolocado. Dígito verificador errado é recusado.
- Telefone: com ou sem DDI, com ou sem máscara. Fica guardado como 55 + DDD + número.

### Como funciona, em ordem

1. **Carregar** o arquivo, escolhendo a entidade. O sistema lê os títulos e sugere a ligação coluna → campo.
2. **Mapear**: conferir a ligação. O mapeamento pode ser salvo com nome e é reaproveitado no próximo arquivo igual.
   Coluna sem par **não se perde**: fica nos Dados de origem do registro.
3. **Simular** (obrigatório). É a prévia: roda a importação inteira e desfaz tudo no fim. Mostra, linha a linha, o que
   entraria, o que seria recusado e por quê.
4. **Importar**, digitando IMPORTAR. Ou entra o lote inteiro (as linhas boas), ou não entra nada. Se a base mudou
   desde a simulação, o sistema recusa e pede nova simulação.
5. **Conferir** nas abas Conferência e Conferência LOCAVIA.
6. **Desfazer** o lote, se preciso, com motivo. Apaga só o que aquele lote criou.

Ordem recomendada dos arquivos: clientes → condutores, endereços, contatos, crédito → veículos → tarifas e taxas →
contratos master → itens → serviços → contratinhos → contratos RAC abertos → faturas em aberto → contas a receber e a
pagar → alienações → OS → sinistros → desmobilizações → NF de entrada → multas → histórico → anexos.

### Validações e duplicados

- Campo obrigatório vazio, data impossível, valor inválido ou ambíguo, CPF/CNPJ inválido, e-mail, telefone ou UF
  inválidos: a **linha inteira é recusada**, com o motivo escrito.
- Cliente: um cadastro por CPF/CNPJ. Repetido no arquivo: a segunda linha é recusada. Já existe na SAL (ou veio em
  outro lote): a linha sai como **duplicada** e nada é alterado.
- Veículo: uma placa e um chassi por carro.
- Contrato, fatura, título, multa: quando o arquivo traz o número/código de origem, o mesmo número não entra duas vezes.
- Registro que depende de outro (contrato de cliente que não existe, multa de carro que não existe) é recusado. Por isso
  **cliente recusado derruba junto os contratos e títulos dele**.
- Situação do cliente: o importador reconhece "Em curso", "Aprovado", "Em débito" e "Bloqueado". Outra palavra **não
  recusa a linha**: gera aviso e o cliente entra sem bloqueio.

### O que o módulo NÃO importa

Não existe entidade para estes dados. Se forem necessários, são digitados à mão ou ficam como pendência:

- **Caução** (depósito de garantia) e **saldo a favor do cliente** (crédito, adiantamento).
- **Recebimentos parciais em detalhe**: a fatura em aberto traz só "valor" e "já recebido"; as baixas uma a uma não vêm.
- **Saldos de banco e de caixa**: o saldo inicial de cada conta é informado à mão em Contas e caixa.
- **Saldos contábeis de abertura** (balanço): é assunto do contador.
- **Notas fiscais emitidas** (NFS-e) como documento fiscal: só o histórico da fatura.
- **Estoque de peças, pneus, abastecimentos, pedágios, apólices de seguro, funcionários (RH), usuários e senhas.**
- **Vistorias, fotos e conversas** do sistema antigo (documentos entram só como anexo).
- **Contratos RAC encerrados como contrato operacional**: entram só como histórico de consulta.

Além disso, a importação **nunca** emite fatura, recibo ou nota, não movimenta o Caixa, não lança na Contabilidade e
não envia mensagem ao cliente.

## 2. A base fictícia do ensaio

| Arquivo | Entidade | Formato | Linhas | Entraram | Recusadas | Duplicadas |
|---|---|---|---:|---:|---:|---:|
| 01-clientes-parte1.csv | clientes | Latin-1, `;`, 2 linhas de cabeçalho de relatório, linhas em branco | 1.658 | 1.590 | 68 | 0 |
| 02-clientes-parte2.csv | clientes | UTF-8 com BOM, `,`, aspas, menos colunas | 1.491 | 1.410 | 51 | 30 |
| 03-veiculos.csv | veículos | Latin-1, `;` | 156 | 150 | 6 | 0 |
| 04-contratos-abertos.csv | contratos RAC abertos | UTF-8, `;` | 51 | 48 | 3 | 0 |
| 05-faturas-em-aberto.csv | faturas em aberto | UTF-8 com BOM, `,` | 581 | 571 | 10 | 0 |
| 06-contas-a-receber.csv | contas a receber | Latin-1, `;` | 405 | 392 | 13 | 0 |
| 07-contas-a-pagar.csv | contas a pagar | UTF-8, `;` | 120 | 120 | 0 | 0 |
| 08-multas.csv | multas | Latin-1, `;` | 223 | 220 | 3 | 0 |
| 09-manutencoes.csv | manutenções | UTF-8, `,` | 300 | 300 | 0 | 0 |
| 10-contratos-encerrados.csv | contratos (histórico) | Latin-1, `;` | 2.405 | 2.392 | 12 | 1 |
| 11-faturas-pagas.csv | faturas (histórico) | UTF-8 com BOM, `;` | 2.403 | 2.394 | 8 | 1 |
| 12-recibos.csv | recibos (histórico) | Latin-1, `;` | 500 | 500 | 0 | 0 |
| **Total** | | | **10.293** | **10.087** | **174** | **32** |

Casos sujos colocados de propósito: CPF/CNPJ com e sem máscara, com zero à esquerda perdido e com dígito errado; nomes
com acento, apóstrofo, em MAIÚSCULAS e em minúsculas; telefone em 7 formatos; e-mail "não tem"; UF por extenso; datas
em 6 formatos; valores em 5 formatos e o ambíguo "1.500"; linha repetida no arquivo; cliente repetido entre os dois
arquivos; linha curta (faltando colunas); título de cliente que não existe; carro com contrato aberto que o arquivo de
veículos diz estar "Disponível"; situação escrita "Inadimplente" e "Ativo".

Motivos de recusa mais comuns nos clientes (somando os dois arquivos): e-mail inválido 26, telefone inválido 20, linha
repetida 20, CPF/CNPJ inválido 16, data de nascimento inválida 10, CPF/CNPJ vazio 8, UF inválida 6, limite de crédito
ambíguo 6, nome vazio 4, PJ com CPF 3.

## 3. Invariantes: a conta de cada um

| Invariante | Conta | Fecha? | Causa / correção |
|---|---|---|---|
| Registros na origem = importados + recusados + duplicados | 10.293 = 10.087 + 174 + 32 (e arquivo por arquivo, tabela acima) | sim | |
| Cada linha teve o destino que o gerador previa | 12 arquivos, 0 linha diferente | sim | |
| Toda linha recusada ou duplicada tem motivo legível | 206 linhas fora, 0 sem motivo | sim | |
| Importação = prévia | 12 arquivos, mesmos números | sim | |
| Um cadastro por CPF/CNPJ | 3.000 CPF/CNPJ válidos e distintos na origem = 3.000 cadastros; repetidos no banco: 0 | sim | |
| Soma dos saldos em aberto na origem = contas a receber | 571 parcelas + 292 títulos = R$ 622.294,54 na origem; 863 títulos = R$ 622.294,54 na plataforma | sim | as linhas recusadas somam R$ 9.295,93 e ficaram de fora, cada uma com o motivo |
| Total "em aberto" da tela Conferência LOCAVIA = contas a receber | antes: R$ 549.269,28 (somava só os 500 clientes listados, e havia 698); depois: R$ 622.294,54 | **não → sim** | defeito 2, corrigido |
| Contas a pagar em aberto | 80 títulos = R$ 53.760,00 nos dois lados | sim | |
| Tela Conferência (arquivo × SAL) | 11 entidades, todas conferem | sim | |
| Reimportar é idempotente | os 12 arquivos carregados de novo: 0 linha entraria; 0 tabela de dados alterada; a tela avisa "este arquivo já foi importado" | sim | |
| Desfazer devolve o banco ao estado anterior | contagem e soma de todas as tabelas: 7 tabelas tocadas; depois de desfazer só diferem o registro do lote e a trilha de auditoria | sim | |
| Reimportar depois de desfazer dá o mesmo resultado | 1.590 clientes e 1.590 identidades nas duas vezes | sim | |
| Desfazer lote que já tem registros em cima | recusado (409) com a lista dos motivos | sim | |
| Desfazer lote com registro alterado no mesmo segundo da importação | antes: desfazia e apagava o que a pessoa tinha digitado; depois: recusado | **não → sim** | defeito 1 (P-179c), corrigido |
| Importação interrompida (servidor derrubado no meio) | conexão caiu; lote continuou "simulado"; 0 cliente gravado; 0 tabela diferente; depois importou normalmente | sim | a importação é uma transação só |
| "Em débito" e "Bloqueado" chegam com a mesma situação | 220 em débito e 45 bloqueados nos dois lados | sim | |
| Inadimplente chega bloqueado | devem estar bloqueados 437 (220 + 45 + 172 só por título vencido há mais de 3 dias); bloqueados 437; livres indevidamente 0; bloqueados sem motivo 0 | sim | os 172 são marcados pela conferência automática (roda de hora em hora) |
| Título vencido há 1 ou 2 dias não bloqueia | 11 clientes; 0 bloqueado | sim | tolerância de 3 dias |
| Cliente migrado em débito não tem reserva aprovada; atendente não desbloqueia | aprovar → recusado; atendente mudar a situação → 403 | sim | |
| Situação escrita "Inadimplente" | 12 clientes entraram livres, só com aviso | **depende do layout** | pendência P-209a |
| Carro com locação aberta chega indisponível | 48 contratos abertos = 48 usos abertos; dos 45 carros "Locado" no arquivo, 0 chegou disponível | sim | |
| Carro "Disponível" no arquivo de veículos com contrato aberto | 3 carros; antes entravam calados; agora 3 linhas com aviso na prévia; continuam "Disponível" | **aviso** | defeito 3 corrigido (aviso); mudar a situação sozinho é decisão do dono (P-209b) |
| Km e situação dos veículos | 150 carros; 0 diferença de km, situação, ano, compra e venda | sim | |
| Km de saída dos contratos abertos | 48 comparados; 0 diferente | sim | |
| Acentos e maiúsculas preservados | 3.000 nomes comparados letra a letra; 0 diferente | sim | |
| Telefone e documento no padrão | 2.770 telefones e 3.000 documentos; 0 fora do padrão; na tela aparecem com máscara | sim | conferido no navegador |
| Numeração continua a do sistema antigo | maior contrato da origem 22448; contrato novo saiu 22449/1; última fatura do CNPJ 5296; fatura nova 5297 | sim | |
| A importação não emite fatura nem mexe no Caixa | 0 fatura, 0 recibo, 0 movimento de caixa | sim | |
| Título importado entra com cobrança pausada e fora do portal | 0 com régua ligada ou visível | sim | |

### Depois da migração, operando

| Operação | Conta | Fecha? | Causa / correção |
|---|---|---|---|
| Locação nova para cliente migrado, em carro migrado | pedido → contrato 22449/1 → saída → devolução → fatura 5297 de R$ 1.007,70 → recebida | sim | o cadastro migrado não traz CNH: o contrato é recusado ("falta o número da CNH") até completar a ficha |
| Fechar locação que veio aberta | devolução na Frota (carro volta a disponível, km 7.731 → 8.051) + fatura 5298 de R$ 450,00 | sim | |
| Receber fatura que veio em aberto com recebimento parcial | R$ 600,13 − R$ 100,00 já recebidos no sistema antigo = R$ 500,13; entrou no Caixa R$ 500,13 | sim | |
| Quitou: cliente continua bloqueado até o administrador desbloquear | situação "em débito" depois de quitar; administrador desbloqueia com motivo | sim | decisão do dono |
| Multa nova em carro com contrato migrado aberto | o sistema achou o cliente do contrato antigo | sim | |
| Faturas da SAL = só as do mês novo | 2 faturas = R$ 1.457,70; as 2.334 faturas pagas importadas ficam só no histórico | sim | |
| Receita da Contabilidade (DRE) | dezembro R$ 0,00; janeiro R$ 1.457,70 | sim | o histórico importado não entra na Contabilidade |
| Caixa de janeiro = só o recebido em janeiro | R$ 1.507,83 = R$ 1.007,70 + R$ 500,13; os 100 títulos importados já pagos não têm movimento de caixa | sim | |
| A receber = abertura − recebido + novo | R$ 622.244,41 = R$ 622.294,54 − R$ 500,13 + R$ 450,00 | sim | |
| Manutenção de dezembro na rentabilidade = origem | R$ 2.067,66 nos dois lados | sim | |
| Rentabilidade: locação que veio aberta conta uma vez | contrato de R$ 450,00 → receita do carro R$ 900,00 (R$ 450,00 pelo contrato migrado + R$ 450,00 pela fatura) | **não** | pendência P-209c (regra de receita, não alterada) |

O que da base migrada **entra** nos relatórios por carro (Rentabilidade, "Receita da frota" do BI e da Diretoria):
o valor previsto dos contratos abertos, repartido pelos dias; os títulos a receber importados que têm placa, no mês do
vencimento; as manutenções e multas importadas, na data delas. No ensaio, janeiro começou com R$ 12.609,13 de "receita
da frota" antes de qualquer operação nova. Isso é regra a confirmar (P-209d). O **faturado**, o **recebido**, a
**inadimplência** do BI e a **DRE** olham só as faturas emitidas pela SAL: o histórico importado não entra.

## 4. Pesquisa, listas e exportações com 3.000 clientes

| Pesquisa | Tempo | Resultado |
|---|---:|---|
| CRM por nome | 14 ms | acha |
| CRM por nome em minúsculas (cadastro em MAIÚSCULAS, com acento) | 12 ms | antes **não achava**; agora acha (defeito 5) |
| CRM por nome sem acento | 12 ms | antes **não achava**; agora acha |
| CRM por CPF, com e sem máscara | 14 ms | acha, 1 resultado |
| CRM por telefone com máscara | 13 ms | acha |
| Busca geral por nome sem acento / por placa | 38 ms / 19 ms | acha |
| Frota por placa / lista inteira (150) | 3 ms / 5 ms | completa |
| Financeiro: títulos de clientes (965) | 14 ms | completa (o limite da lista é 1.000) |
| Multas (221) | 5 ms | completa |
| Histórico importado por placa | 5 ms | acha |

- **Lista de clientes**: mostra os 200 mais recentes. Antes não dizia que havia mais; agora diz "Mostrando os 200 mais
  recentes de 3.000 clientes" (defeito 5). Não há paginação: o resto é achado pela busca (P-209e).
- **Exportações**: relatório por linha do lote (CSV) saiu com as 1.658 linhas; faturas do mês (CSV) com as 2 faturas.
  Não existe exportação da lista inteira de clientes; só a de um Segmento (P-209e).
- **Lista do Financeiro**: limite de 1.000 títulos por consulta, sem aviso. No ensaio havia 965. Com a base real pode
  passar (P-209e).

## 5. Tempos medidos

Máquina de desenvolvimento, banco novo. O servidor de produção pode ser mais lento, mas a ordem de grandeza é esta.

| O quê | Tempo |
|---|---:|
| Carregar o arquivo de 1.658 clientes (303 KB) | 0,03 s |
| Simular 1.658 clientes | 0,5 s |
| Importar 1.590 clientes | 0,5 s |
| **3.000 clientes, do carregar ao importar (2 arquivos)** | **cerca de 2 s** |
| Desfazer o lote de 1.590 clientes | 0,2 s |
| Simular / importar 2.405 contratos do histórico | 0,36 s / 0,37 s |
| Simular / importar 581 parcelas em aberto | 0,27 s / 0,27 s |
| Conferência automática de inadimplentes (3.000 clientes, 863 títulos) | 0,33 s |
| Relatórios de janeiro (BI, DRE, rentabilidade, Diretoria, balancete) | 2 a 27 ms cada |
| O ensaio inteiro (12 arquivos, 2 vezes, mais a operação) | cerca de 1 minuto |

A tela não trava: enquanto o servidor trabalha, o botão mostra **Carregando…**, **Simulando…**, **Importando…** ou
**Desfazendo…**. Não há barra de porcentagem; com estes tempos não fez falta.

## 6. Defeitos encontrados e corrigidos

Cada um tem teste que falhava antes, em `test/209-migracao.test.js`.

1. **Desfazer apagava registro editado no mesmo segundo da importação (P-179c).** A trava compara o horário da última
   alteração, em segundos, com o carimbo da importação. Edição no mesmo segundo ficava invisível e o desfazer apagava o
   cadastro com o que a pessoa tinha acabado de digitar. Agora, ao terminar, a importação recua em 1 segundo o horário
   e o carimbo do que foi gravado naquele último segundo. Daí em diante qualquer alteração fica com horário diferente
   do carimbo e a trava enxerga. Sem coluna nova e sem espera. `src/migracao.js`.
2. **Conferência LOCAVIA mostrava o total em aberto menor que o real.** O total era a soma só dos 500 clientes
   listados. Com 698 devedores, faltavam R$ 73.025,26. Agora o total é de todos, e a tela diz quantos títulos e
   clientes são e que a lista mostra os 500 maiores. `src/migracao-locavia.js`, `public/migracao-locavia.js`.
3. **Contrato aberto de carro "Disponível" entrava calado.** O carro ficava disponível na Frota com uma locação
   aberta, sem nenhum aviso. Agora a linha sai com aviso na prévia e no relatório do lote. A situação do carro continua
   vindo só do arquivo de veículos (regra documentada). Vale também para contratinho aberto do Fleet, quando o carro
   está "Disponível" (carro do Fleet na oficina com contrato aberto é normal e não gera aviso). `src/migracao-locavia.js`.
4. **CSV com vírgula na linha de cabeçalho do relatório era lido como uma coluna só.** O separador era escolhido só
   pela primeira linha. "Relatório de clientes, emitido em …" fazia um arquivo separado por ponto e vírgula ser lido
   com vírgula, e a simulação recusava com "ligue as colunas". Agora o separador sai das 20 primeiras linhas.
   `src/caixa.js` (o mesmo leitor do extrato bancário em CSV).
5. **Lista de clientes do CRM.** (a) Nome gravado em MAIÚSCULAS com acento não era achado em minúsculas nem sem acento.
   (b) A lista de 200 não dizia que havia mais. (c) Um número solto no termo ("3 irmãos") trazia todo mundo com esse
   dígito no CPF. Corrigidos os três. `src/crm/customers.js`, `src/crm/routes.js`, `public/app.js`.
6. **Tela da Migração sem sinal de andamento** ao carregar, importar e desfazer: dava para clicar duas vezes. Agora o
   botão trava e mostra o que está fazendo. `public/migracao.js`.

7. **(Frente 224, P-222b) O roteiro parava com "EPIPE" ou "fetch failed" num pedido qualquer** quando a conexão ficava
   parada mais de 5 s (tempo em que o roteiro gera arquivos ou confere o banco sem conversar com o servidor): o servidor
   fecha a conexão ociosa e o pedido seguinte ia por ela. Defeito do roteiro, não do sistema. Agora o roteiro dá uma
   volta pelo laço de eventos antes de cada pedido (o Node descarta a conexão já fechada) e, se ainda assim a conexão
   cair, repete **uma vez**: consulta (GET) sempre; envio só quando a queda foi antes de o pedido sair (EPIPE). Queda
   no meio de um envio não é repetida — o caso "servidor derrubado no meio" continua valendo como estava.
   `scripts/ambiente-local.mjs` (`comUmaNovaTentativa`, `podeRepetir`), `scripts/ensaio-mes-apoio.mjs` (`chamar`).

O Manual foi atualizado nos capítulos Migração › Lotes, Migração › Conferência LOCAVIA e Clientes › cadastro.

## 7. Dúvidas para o dono (nada foi mudado)

- **P-209a. Palavras da situação do cliente.** O importador só conhece "Em curso", "Aprovado", "Em débito" e
  "Bloqueado". No ensaio, 12 clientes com "Inadimplente" entraram **livres**, com aviso. Só ficam bloqueados se também
  vier um título vencido há mais de 3 dias. Quando o arquivo real chegar: quais palavras o LOCAVIA usa, e quais devem
  bloquear?
- **P-209b. Carro com contrato aberto que o cadastro diz "Disponível".** Hoje a prévia avisa e alguém corrige. O
  sistema deve mudar para "Locado" sozinho na importação? Exemplo do ensaio: placas LCY6Q46, TPM2739 e AAA8A48. O carro
  não sai duas vezes (a segunda saída é recusada), mas aparece como disponível nas listas.
- **P-209c. Receita em dobro na rentabilidade do contrato que veio aberto.** O contrato aberto entra com o valor
  previsto (R$ 450,00 no exemplo). Quando a locação é fechada e faturada na SAL com a placa, a fatura soma outros
  R$ 450,00 na receita do carro. Opções: o contrato migrado não contar como receita (só a fatura), ou a fatura desse
  contrato não contar. Enquanto não se decide: ao faturar contrato que veio aberto, **não preencher a placa** na fatura.
- **P-209d. Títulos migrados contam como receita do carro?** Os títulos a receber importados que têm placa entram na
  rentabilidade no mês do vencimento, mesmo sendo de locações antigas. Janeiro começou com R$ 12.609,13 assim.
- **P-209e. Listas grandes.** Clientes: 200 por vez, sem paginação nem exportação da lista inteira. Financeiro: 1.000
  títulos por consulta, sem aviso. Vale criar paginação e exportação completa?
- **P-209f. Cliente recusado por detalhe.** E-mail "não tem", telefone com dígito a menos ou UF por extenso recusam o
  **cliente inteiro**, e junto vão os contratos e títulos dele. No ensaio, 99 linhas de clientes foram recusadas por
  dado inválido, e 29 contratos, faturas e títulos foram recusados porque o cliente não existia na SAL. Prefere que o
  cliente entre sem aquele campo, com aviso?
- **P-209g. O que não é importado** (seção 1): caução, saldo a favor do cliente, saldo de banco. Como tratar no dia?
- **P-209h. CNH.** O cadastro migrado não traz CNH (a não ser que venha o arquivo de condutores). Na primeira locação
  de cada cliente o balcão terá de completar a ficha.
- **P-209i. Inadimplência do BI** olha só faturas emitidas pela SAL. Os R$ 622 mil em aberto migrados aparecem no
  Financeiro, mas não nesse indicador.

## 8. Roteiro do dia da migração

Linguagem simples, para o administrador. Quem faz: uma pessoa com perfil de administrador (só ele grava os campos de
débito do cliente e desbloqueia).

### Antes (dias antes)

1. Peça a exportação do LOCAVIA e confira que veio em .xlsx ou .csv (não .xls).
2. Faça um **ensaio numa base de teste** com os arquivos reais: carregar, simular e importar tudo, na ordem do passo 12.
   Guarde os mapeamentos com nome.
3. Leia as linhas recusadas de cada simulação (botão do relatório em CSV). Corrija no sistema antigo ou na planilha.
4. Cadastre na SAL o que a migração não cria: as empresas (CNPJs), as unidades, as categorias e modelos da Tabela de
   preços com os pacotes de km, os tipos de taxa, as contas bancárias com o saldo inicial.
5. Anote do LOCAVIA: último número de contrato e última fatura de cada CNPJ; total a receber em aberto; quantos
   clientes, veículos e contratos abertos.
6. Combine o dia e o horário com a equipe. Escolha um horário sem movimento.

### No dia

7. **Pare de usar o LOCAVIA.** Ninguém lança mais nada lá.
8. Tire a exportação final.
9. Faça um **backup da SAL** (Ajustes › Backup) e confirme que terminou.
10. Avise a equipe para não cadastrar nem editar nada na SAL até você liberar.
11. Abra **📥 Migração**.
12. Para cada arquivo, nesta ordem: clientes → condutores, endereços e contatos → veículos → tarifas e taxas →
    contratos master, itens e contratinhos → contratos RAC abertos → faturas em aberto → contas a receber → contas a
    pagar → multas → manutenções e OS → histórico (contratos, faturas, recibos) → anexos:
    1. Escolha a entidade e o arquivo. Clique em **Carregar**.
    2. Confira a ligação das colunas (ou escolha o mapeamento salvo no ensaio).
    3. Clique em **Simular**. Leia os números: entram, recusadas, duplicadas, avisos.
    4. Se os números forem os do ensaio, clique em **Importar** e digite IMPORTAR.
    5. Se aparecer recusa nova, **pare** e veja o motivo antes de seguir.
13. Aba **🧮 Conferência LOCAVIA**: compare com o que você anotou no passo 5. O total em aberto tem de bater com o
    relatório do LOCAVIA, menos as linhas recusadas.
14. Aba **🔢 Numeração**: informe o último contrato do LOCAVIA e confira a próxima fatura de cada CNPJ.
15. Espere até uma hora: a conferência de inadimplentes roda sozinha de hora em hora (não há botão na tela; ela também
    roda na hora em que alguém tenta aprovar reserva ou emitir contrato para o cliente). Depois confira alguns clientes
    devedores: têm de estar "Em débito".
16. Na **Frota**, confira os carros que estão na rua: têm de estar "Locado". Corrija os que a prévia avisou.
17. Faça um teste real: ache um cliente pelo CPF, abra a ficha, veja um título em aberto.
18. Libere a equipe.

### Depois (primeiros dias)

19. Na primeira locação de cada cliente migrado, complete a ficha (CNH, documentos).
20. Quando um carro que veio na rua voltar: registre a devolução na Frota e fature pelo 🧾 Faturamento.
21. A cobrança automática dos títulos migrados está **pausada**. Tirar a pausa é título a título, quando decidir.
22. O faturamento automático dos contratos master está **desligado**. Religue depois de conferir o primeiro ciclo.
23. Guarde os arquivos de origem e o backup do passo 9.

### Se der errado

- **A simulação mostra recusas que não apareceram no ensaio**: não importe. Baixe o relatório por linha, corrija o
  arquivo e carregue de novo. Simular não grava nada.
- **A importação parou no meio** (queda de energia, servidor reiniciou): nada daquele lote foi gravado. Abra o lote e
  importe de novo.
- **Importou o arquivo errado ou com o mapeamento errado**: abra o lote e clique em **Desfazer**, com o motivo. Só
  funciona enquanto ninguém mexeu nos registros e nada foi importado em cima. Por isso desfaça **na ordem inversa**:
  primeiro o que foi importado por último.
- **O desfazer é recusado**: a tela diz por quê (registro alterado, ou outro lote aponta para ele). Desfaça antes o
  lote que aponta.
- **Os totais não batem e você não acha o motivo**: volte o backup do passo 9, religue o LOCAVIA e remarque o dia.
  Nenhum cliente recebe mensagem e nenhuma fatura é emitida pela importação, então voltar atrás não deixa rastro fora.
- **Carregar o mesmo arquivo duas vezes** não duplica: a tela avisa e as linhas saem como duplicadas.

## 9. O que confirmar quando o arquivo real chegar

Tudo abaixo está **não confirmado** (depende de P-23 e P-04):

1. Formato: .xlsx, .csv ou .xls? Qual separador e qual codificação (acentos)?
2. Há linhas de cabeçalho do relatório, rodapé com totais ou subtotais no meio? Rodapé com total seria lido como linha.
3. Um arquivo por tipo de dado, ou tudo num arquivo só? Mais de 20.000 linhas em algum?
4. Nomes das colunas de cada arquivo, para montar e salvar os mapeamentos.
5. Formato das datas e dos valores. Há valor escrito como "1.500" (P-177b)?
6. CPF/CNPJ vêm com máscara? Vêm como número (perdendo o zero à esquerda)?
7. Palavras usadas na situação do cliente e do veículo, e quais significam bloqueio (P-209a).
8. O cliente tem código próprio no LOCAVIA? Os contratos e títulos apontam para o código ou para o CPF/CNPJ?
9. Há clientes sem CPF/CNPJ, ou com o mesmo CPF em dois cadastros?
10. Contratos abertos: vêm com placa, km de saída e valor previsto? O arquivo de veículos traz a situação coerente?
11. Faturas em aberto: uma linha por parcela? Vem o valor já recebido? Vem a placa?
12. Existe caução, saldo a favor do cliente ou adiantamento a migrar?
13. Multas: vêm com o condutor e o contrato, ou só com a placa e a data?
14. Histórico: quantos anos vêm? Entra tudo ou só os últimos anos?
15. Último número de contrato e de fatura por CNPJ (P-04).
16. Anexos (contratos assinados, CNH): vêm? Com que nome de arquivo?
