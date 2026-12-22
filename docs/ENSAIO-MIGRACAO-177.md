# Ensaio geral da migração do LOCAVIA (frente 177)

Ensaio de ponta a ponta do importador (docs/MIGRACAO.md) com um conjunto **100% fictício**, para achar e corrigir
defeitos antes da migração real. Nenhum dado real foi usado; o LOCAVIA não foi tocado.

- Conjunto: `test/fixtures/177/` (31 planilhas, 3 pacotes ZIP de anexos, `mapa.json`). Gerado por
  `node test/fixtures/177/_gerar.mjs`. CPFs/CNPJs só têm dígito verificador válido; placas `TST…` inventadas.
- Teste: `test/177-ensaio-migracao.test.js` (roda no `npm test`, em pasta de dados temporária, sem rede).

## O que foi ensaiado

1. **Pré-cadastros** que o importador exige (CNPJs da empresa, unidades, grupos e pacotes de km da tabela de preços,
   tipos de taxa, tipo de alienação, tipo de sinistro, grupo econômico).
2. **Todas as entidades do importador** (o teste falha se surgir entidade nova sem arquivo no ensaio), pelas rotas
   reais: carregar → mapear → simular → conferir → importar digitando IMPORTAR.
3. **Casos difíceis:** acentos em arquivo Latin-1, campos vazios, datas em 5 formatos (inclusive número de série do
   Excel e ano com 2 dígitos), valores com vírgula/ponto/R$, CPF que perdeu o zero da frente, aspas e quebra de linha
   dentro do campo, duplicados, chave repetida, inadimplente, veículo vendido, mesma fatura em dois CNPJs,
   recebimento parcial, planilha XLSX com números.
4. **Conferência:** quantidade e soma em centavos de cada arquivo × banco; a receber em aberto por cliente; a pagar;
   faturas por CNPJ; linha inteira de cada registro guardada em `migr_raw` (inclusive colunas sem par).
5. **Nada automático na importação:** só mudam as tabelas previstas; nenhuma fatura, recibo, mensagem ou baixa; com a
   régua de cobrança ligada, o robô não cobra título importado (cobra um título de controle lançado à mão).
6. **Reimportação** dos mesmos arquivos: nada entra duas vezes.
7. **Anexos em ZIP** ligados pela chave de origem; segunda carga não duplica; arquivo volta inteiro.
8. **Operação sobre os dados importados:** ciclo do master (calcular, fechar, faturar, renovar), encerrar contratinho,
   encerrar RAC aberto e faturar, bloqueio do inadimplente, receber conta, abrir OS, substituir fatura.
   **Frente 179:** o cálculo do ciclo cobra o serviço adicional do item importado, e um contratinho novo é gerado a
   partir do item importado (ver "Itens do contrato master" abaixo).
9. **Voltar atrás** (desfazer lote), permissões (403), outra empresa (404), Lion sem acesso.

## Defeitos achados e corrigidos

| # | Achado | Correção | Teste |
|---|--------|----------|-------|
| 1 | Situação **"A pagar" / "A receber" / "Não pago" / "Em aberto"** era lida como PAGO (a palavra contém "pag"): a linha era recusada ("pago sem data") ou, com data, o título aberto entrava quitado. Taxa "A pagar" entrava como já paga. | `NOT_PAID` conferido antes das palavras de pago (`src/migracao.js`, `src/migracao-locavia.js`). | `177 regressão: "A pagar"…` |
| 2 | Valor **"1.500"** (um ponto, três casas, sem vírgula) entrava calado como **R$ 1,50**. | A linha é **recusada** com o motivo (valor ambíguo). Dinheiro não se adivinha. | `177 regressão: valor ambíguo…` |
| 3 | Km **"45300.0"** (número do Excel com decimal) entrava como **453.000 km**. | Um ponto seguido de 1–2 casas no fim é decimal (`T.int`). | idem |
| 4 | **Linhas de cabeçalho do relatório** (2–3 células) antes dos títulos eram lidas como a linha de títulos. | São puladas quando logo abaixo há linha bem mais larga (`readSheet`). | idem |
| 5 | **Anexo de contrato com barra no número** ("9001/1") nunca ligava: dentro do ZIP a barra vira pasta; com hífen ("9001-1") também não achava. | Chaves candidatas (`keysOfFile`): caminho inteiro até `__`, chave de sempre, hífen/sublinhado no lugar da barra. | `177 ensaio: anexos em ZIP…` |
| 6 | **Numeração de fatura/recibo:** se a aba Numeração fosse esquecida, a SAL emitia a **fatura nº 1** num CNPJ cujo histórico importado ia até a 7002. A tela também mostrava "próximo: 1". | O maior número usado passa a contar o histórico importado do CNPJ (`src/faturamento.js`); a tela mostra o número real. | `177 operação: ciclo do master…`, `177 regressão: sem passar pela aba Numeração…` |
| 7 | **Fatura de RAC importado** era recusada: "Contrato 9001/1 não encontrado" (o contrato do LOCAVIA fica no histórico importado, não na tabela de contratos). | A fatura aceita o número de contrato que está no histórico importado (`contractOf`). | `177 operação: encerrar um RAC aberto…` |
| 8 | **Km no encerramento** de contratinho importado somava os carros do mesmo master (cobrou R$ 12.240,00 no lugar de R$ 425,00 no ensaio). Só aparece com "km no encerramento" ligado no master. | A cadeia de km é a do mesmo carro quando o contratinho não tem veículo de item (`src/fleet-master/store.js`). | `177 regressão: km no encerramento…` |
| 9 | **Conferência lado a lado** nunca "batia" em 12 entidades (crédito, tarifas, taxas, contratinhos, alienação, OS, itens, sinistro, desmobilização, NF): a soma do lado SAL ficava zero. | Cada entidade informa a coluna somada (`amountCol`). | `177 ensaio: financeiro em aberto…` |

Nenhuma regra comercial aprovada foi alterada.

## Itens do contrato master e serviços adicionais (frente 179, P-177c)

Entraram no importador duas entidades — **itens do master** e **serviços adicionais do item** — e a coluna opcional
"nº do item" no arquivo de contratinhos. O conjunto fictício ganhou `11a-master-itens.csv` e `11b-master-servicos.csv`.

O que o ensaio confere:

1. Itens importados com modelo, quantidade, valores, franquia, hora extra, cor, local de retirada e equipamentos;
   coluna sem par ("Prazo Entrega") guardada na observação e em `migr_raw`.
2. Serviços no item certo: valor fixo (R$ 45,00), percentual (1,5% do período) e "incluído na tarifa" (não cobrado).
3. Contratinhos ligados ao item: pelo **modelo** quando o master tem um só item do modelo (501/7 e 501/8) e pelo
   **nº do item** quando há dois itens iguais (502/3 e 502/4). Com dúvida, não liga.
4. **Calcular o ciclo 501/7 cobra os serviços do item**: R$ 3.200,00 + km excedente R$ 340,00 + R$ 45,00 + R$ 48,00 =
   R$ 3.633,00 (antes, R$ 3.540,00). O ciclo renovado continua no mesmo item.
5. **Contratinho novo a partir do item importado**: o item veio com quantidade 3 e duas placas; inclui-se a terceira
   placa e gera-se o contratinho 501/10 com os valores do item, que já calcula com os serviços. A 4ª placa é recusada.
6. Itens importados **depois** dos contratinhos ligam os que já estavam na SAL; a cadeia de km por placa (defeito 8)
   continua certa com o item; desfazer o lote de itens solta a ligação.
7. Simulação não grava nem liga nada; reimportar não duplica; sem permissão, Lion e outra empresa ficam de fora.
8. A importação de itens e serviços não cobra nem envia nada.

Defeito achado e corrigido: **o lote de contratinhos nunca podia ser desfeito** — a linha de histórico que a própria
importação escrevia no master ficava "apontando" para o contratinho. Ela passou a levar o id do lote e sai junto.

## O que continua NÃO CONFIRMADO

1. **Formato real da exportação do LOCAVIA / InfoSistemas.** Nomes das colunas, codificação, formato de data e de
   valor, linhas antes dos títulos, um arquivo por entidade ou não. O ensaio usa um layout provável. O mapeamento é
   feito na tela, então nome de coluna diferente não impede; estrutura diferente (ex.: cliente e endereço no mesmo
   arquivo, contrato e parcelas juntos) pede novo ensaio com uma amostra real.
2. **Planilha `.xls` (Excel antigo)** não é lida: precisa ser salva como `.xlsx` ou `.csv`.
3. **Como o LOCAVIA exporta anexos** (nome dos arquivos, se exporta). O importador pede `CHAVE__arquivo` ou pasta `CHAVE/`.
4. **Valores sem vírgula com ponto de milhar** ("1.500"): são recusados. Se a exportação real vier assim em massa, é
   preciso decidir a leitura com a amostra em mãos.
5. **Como o LOCAVIA exporta os itens do contrato master e os serviços adicionais** (se exporta; em que arquivo; com
   que colunas; se há um "nº do item" que também venha no contratinho). O importador (frente 179) usa um layout
   provável com os campos da tela da SAL. Sem o nº do item nos dois arquivos, a ligação é pelo modelo e só acontece
   quando o master tem um item daquele modelo; o que ficar sem item é ligado à mão (aba Veículos do item).
6. **RAC aberto importado** vira uso aberto na Frota + histórico. Não vira registro no módulo Contratos (sem
   renovação/aditivo por lá); devolução pela Frota e fatura pelo Faturamento, com o número do contrato.
7. **Numeração de contratos novos** (modo base/renovação e último número) continua sendo passo manual do administrador.
8. **Faturamento automático do master** entra desligado, com anotação. Religar é decisão de pessoa, contrato a contrato.

## Roteiro do dia do corte

### Antes (dias anteriores)

1. Pedir à InfoSistemas uma **amostra** de cada exportação e rodar a simulação no painel de homologação. Nada é gravado na simulação.
2. Conferir os **pré-cadastros** na SAL: empresas do grupo (CNPJs), unidades, grupos de veículo com diária e os 4 pacotes de km, tipos de taxa, tipos de alienação, tipos de sinistro, grupos econômicos. Os nomes precisam ser iguais aos do LOCAVIA.
3. Salvar o **mapeamento** de cada arquivo na simulação (ele volta sozinho na carga real).
4. Definir quem importa (permissão `migracao.importar`) e quem confere (`migracao.ver`).
5. Combinar o horário do corte: a partir dele **ninguém lança mais nada no LOCAVIA**.
6. Deixar a **régua de cobrança desligada** até o fim da conferência.

### Durante (no dia)

7. Fazer o **backup completo** da SAL (docs/BACKUP.md) e guardar a cópia fora do servidor.
8. Exportar tudo do LOCAVIA depois do último lançamento. Guardar os arquivos originais sem editar.
9. Importar **nesta ordem**, sempre simular → ler o relatório → importar: clientes → condutores, endereços, contatos, crédito → veículos → tarifas RAC, acordo, CaaS → taxas → contratos master → itens do master → serviços adicionais do item → contratinhos → RAC abertos → faturas em aberto → contas a receber → contas a pagar → alienações → parcelas → OS → itens de OS → sinistros → desmobilizações → NF de entrada → multas → manutenções → reservas futuras → histórico (contratos, faturas, recibos) → anexos.
10. Em cada lote: **zero linha recusada sem explicação**. Linha recusada se corrige no arquivo e se carrega de novo (o que já entrou não duplica).
11. Aba **Conferência** e **Conferência LOCAVIA**: quantidade e soma por entidade, a receber em aberto por cliente e a pagar têm de bater com os relatórios do LOCAVIA. Diferença se resolve antes de seguir.
12. Aba **Numeração**: informar o último contrato do LOCAVIA. Fatura e recibo já continuam do histórico importado; conferir o "próximo" de cada CNPJ.

### Depois (mesmo dia e dia seguinte)

13. Conferir por amostragem 10 clientes, 10 carros e todos os contratos master: ficha na SAL × tela do LOCAVIA (botão "Dados de origem").
14. Conferir a lista de **bloqueados por inadimplência**: tem de ser a mesma do LOCAVIA.
15. Fazer uma operação real de cada tipo com acompanhamento: uma devolução, uma fatura, um recebimento, uma OS.
16. Analisar as **reservas futuras** importadas (entram como pedido aguardando análise).
17. Decidir, contrato a contrato, se religa o faturamento automático dos masters. Antes, conferir em cada master a aba
    Itens: quantidade, placas ligadas e serviços adicionais (o serviço passa a ser cobrado no próximo cálculo do ciclo).
18. Só então religar a régua de cobrança. Os títulos importados continuam pausados; tirar a pausa é título a título.
19. Manter o LOCAVIA **somente para consulta**. Não desligar.

### Como voltar atrás

20. **Lote errado, ainda sem uso:** Migração → lote → Desfazer (pede o motivo). Remove só o que o lote criou; o arquivo corrigido pode entrar de novo.
21. **Lote já usado** (tem contrato, título ou fatura em cima): o sistema recusa desfazer e diz o que impede. Corrigir o registro à mão ou desfazer antes os lotes que dependem dele, na ordem inversa da importação.
22. **Desistir do corte no mesmo dia:** restaurar o backup do passo 7 (docs/BACKUP-RECUPERACAO.md) e voltar a operar no LOCAVIA, que não foi alterado. O que tiver sido lançado na SAL depois do backup se perde e precisa ser relançado no LOCAVIA: por isso a decisão de voltar tem de sair antes de a operação normal começar na SAL.
