# Manual — conferência das imagens, uma a uma (frente 217, P-206e)

Registro da conferência das imagens de `public/manual/img/` contra o capítulo onde cada uma aparece. Cada imagem foi
aberta em tamanho real (não por roteiro nem por miniatura) e comparada com o texto: mostra a tela descrita? a legenda
e o texto alternativo dizem o que está na imagem (nomes de abas, quadros, campos e botões como aparecem)? há dado que
pareça de verdade? está vazia, cortada, com erro ou é a tela errada?

## Resumo

- Imagens na pasta e no Manual: **300** (nenhuma solta). Todas as 300 foram abertas.
- **certa**: 177 · **legenda corrigida**: 49 · **recapturada**: 52 · **problema que ficou**: 22.
- As 52 recapturadas foram abertas de novo depois da recaptura.
- Pasta depois da frente: 8.229.794 bytes (limite 12 MB); maior arquivo: `manual-inicio.webp`, 57.492 bytes.(limite
  120 KB por imagem).
- **Frente 218 (P-217c):** os defeitos de tela anotados abaixo foram corrigidos e as 16 imagens dessas telas foram
  refeitas e abertas de novo. Contagem depois da frente 218: certa 165 · legenda corrigida 46 · recapturada 67 ·
  problema que ficou 22. Pasta: 8.248.398 bytes; maior arquivo: `manual-inicio.webp`, 57.492 bytes.
- **Frente 223 (P-217a, P-217b):** as 17 telas que apareciam vazias ganharam dado fictício no roteiro
  (`scripts/manual-capturas-dados.mjs`, bloco "frente 223") e imagem nova; os dois capítulos do Site ganharam imagem
  (`site-minha-conta` e `site-area-do-fornecedor`); outras 13 imagens foram refeitas porque o dado novo ou a tela
  atual mudou o que elas mostram (lista na seção "Frente 223", abaixo). As 32 foram abertas depois de refeitas.
  Contagem depois da frente 223: **302 imagens** — certa 159 · legenda corrigida 41 · recapturada 97 · problema que
  ficou 5. Pasta: 8.429.074 bytes; maior arquivo: `manual-inicio.webp`, 57.492 bytes.

O que cada veredito quer dizer:

- **certa** — a imagem mostra a tela do capítulo e o texto descreve o que está nela. Defeito da própria tela, quando
  há, está anotado na observação e na lista "Defeitos de tela".
- **legenda corrigida** — a imagem está certa; o texto alternativo e/ou a legenda foram corrigidos (nome de campo ou
  botão diferente do da tela, "botão" que era uma marca ou um número de reserva, valor colado ao nome do campo, nome
  da janela diferente do título que aparece).
- **recapturada** — a imagem foi refeita (`node scripts/manual-capturas.mjs <arquivo>`): a tela estava vazia e ganhou
  dados fictícios, ou mostrava dado que parecia de verdade.
- **problema que ficou** — ver a seção seguinte.

## Problemas que ficaram

1. ~~17 telas continuam vazias na imagem~~ — **resolvido na frente 223**: cada uma recebeu dado fictício pelo roteiro
   (prorrogação e troca aguardando decisão, contrato assinado a vencer, disparo agendado, saída rateada, conta vencida
   com notificação em rascunho, licenciado ativo com território, lote de migração importado como histórico, NF de
   entrada lançada à mão, carro à venda e dois fornecedores cadastrados pelo formulário do site). O licenciado de
   exemplo cria outra empresa no banco, mas a comparação das 300 imagens antes e depois do dado novo mostrou que só
   as telas do próprio módulo mudam.
2. **5 imagens mostram texto fixo da própria tela que cita a empresa de verdade** (não é dado de pessoa):
   `email-contas-da-equipe` e `email-minhas-contas` (endereço de exemplo com o domínio da empresa e o nome do
   provedor), `inicio-entrar` (marca e logotipos na tela de entrada), `inicio-aparencia` e `marketing-indicacoes`
   (sigla da empresa em rótulo fixo). O mesmo acontece em texto fixo de `solicitacoes-ajustes-do-portal` e de
   `licenciados-planos` (recapturadas). Só muda alterando a tela.
   Na frente 223 o mesmo texto fixo aparece em `site-area-do-fornecedor` (a página do site diz "pedido de compra da
   SAL" e "Aguardando a análise da SAL") e em `licenciados-regras`. Segue como decisão do dono (P-217d).

## Frente 228 — passada geral: 163 imagens refeitas (P-227a)

**Como as divergentes foram achadas.** Não há em `scripts/` um conferidor de imagens próprio (`manual-conferir.mjs`
confere os nomes em negrito do texto). Foi usado o método da frente 223: uma captura completa de hoje
(`node scripts/manual-capturas.mjs`, gravando numa pasta de ensaio com `MANUAL_IMG_DEST`) comparada, ponto a ponto, com as
305 imagens publicadas. Resultado: **100 idênticas**; nas outras 205, as regiões que mudaram foram lidas (OCR) nas duas
versões, descartando datas, horas e dias da semana (a tela mostra "hoje"; isso muda todo dia). Em **42** só a data ou a
hora mudou — não foram refeitas. Em **163** a leitura acusou mais alguma coisa — foram refeitas. A regra pende para
refazer: a leitura automática erra em letra pequena, então parte dessas 163 difere só em data, no contorno de foco de um
botão ou em poucos pontos.

**Por que tantas.** Os dois carros vendidos da frente 227 mudam poucas telas: uma captura de controle do mesmo dia, sem
esses dois carros, mostrou os dois carros em `locavia-vendedores` e `patfrota-rascunhos` e nas contagens de linhas do banco e
do registro de auditoria (`ajustes-backup`, `ajustes-sistema`, `compliance-auditoria`); as outras diferenças entre as duas
capturas (horários, ordem das linhas em `comercial-pedidos` e `governanca-minhas-decisoes`) não foram investigadas uma a
uma. (Frente 229: a ordem das linhas dessas duas capturas ficou fixa — as duas telas ordenam pela hora, em segundos, e os
cadastros de exemplo entram no mesmo minuto; o roteiro de dados agora regrava essas horas, só no banco temporário das
capturas, com um segundo de diferença e numa ordem que não depende do relógio: `fixarOrdem` em
`scripts/manual-capturas-dados.mjs`, `test/229-b-ordem.test.js`. Duas semeaduras seguidas deram a mesma ordem. As imagens
não foram refeitas.) `bi-relatorio-seminovos` não sai sem os dois carros (o relatório fica sem linhas). O grosso vem do que as
frentes 223 e 227 anotaram como "não refeito": dado de exemplo acrescentado depois de 23/12 e mudanças de tela — o selo de
pendências nas abas da Frota (sem selo → 2) e do Financeiro (2 → 3), "Na frota" 8 → 9, "A receber vencido" R$ 620,00 →
R$ 1.100,00, saldo de caixa R$ 25.000,00 → R$ 23.900,00, backup feito e conferido, a aba marcada do Cadastros LOCAVIA
levada à vista, o endereço de exemplo do E-mail.

**O que foi conferido.** As 163 imagens novas foram abertas depois de feitas (em folhas de seis, a 71% do tamanho): só dado
de exemplo, nenhuma com erro, nenhuma vazia que antes tivesse dado, mesmo enquadramento de antes. Legenda e texto
alternativo foram relidos contra a imagem nova nos trechos que descrevem conteúdo (quantidades, situações, avisos); três
textos precisaram de ajuste (`ajustes-sistema`, `patfrota-rascunhos`, `locavia-vendedores`). O único texto que cita valores
(`bi-relatorio-seminovos`: R$ 40,5 mil e R$ 37,9 mil, de 01/01/2026 a 25/12/2026) continua igual à imagem.

**Roteiro.** `comercial-reajuste-lote` ganhou um passo `depois` que volta para a sub-aba Categorias; sem ele, numa captura
completa, `comercial-precificacao` saía na sub-aba Sugestões.

**Ficou como estava.** As 42 imagens em que só a data mudou e as 100 idênticas. Texto fixo de tela que cita a empresa
(P-217d) continua em `inicio-entrar`, `inicio-aparencia`, `marketing-indicacoes`, `solicitacoes-ajustes-do-portal`,
`licenciados-planos`, `licenciados-regras` e `site-area-do-fornecedor` (não refeitas), e aparece também em `ajustes-backup`
(nome sugerido para o aplicativo do Dropbox) e em `locavia-contratos-encerramento` (exemplo de número de contrato no campo).

Contagem depois da frente 228: **305 imagens** — certa 75 · legenda corrigida 20 · recapturada 207 · problema que ficou
3. Pasta: 8.512.868 bytes (limite 12 MB); maior arquivo: `manual-inicio.webp`, 57.492 bytes (limite 120 KB).

## Frente 224 — o que foi refeito e por quê

Sete imagens, todas abertas depois de refeitas, porque a tela mudou (P-223a e P-223b): `financeiro-aging` e
`patfrota-nf-entrada` (CPF/CNPJ com pontuação), `licenciados-regras` ("registro de auditoria"), `frota-pendencias`
(texto do alto), `marketing-origem` (botão na linha dos filtros), `site-area-do-fornecedor` ("6 jogos") e
`locavia-frota` (conferência da correção da aba). Contagem depois da frente 224: 302 imagens — certa 158 · legenda
corrigida 41 · recapturada 98 · problema que ficou 5. Pasta: 8.435.880 bytes; maior arquivo: `manual-inicio.webp`.

## Frente 227 — duas imagens novas (P-226b)

Duas imagens novas, abertas depois de feitas:

- `comercial-contrato-faturas` (🦁 Comercial › Pedidos › pedido › cartão **📄 Contrato**, com o quadro **🧾 Faturas deste
  contrato**), 25.392 bytes — citada na tarefa "Ver as faturas de um contrato" do capítulo Contratos emitidos;
- `bi-relatorio-seminovos` (📊 Orçamento e BI › 📈 Relatórios, relatório "Seminovos: vendas aprovadas por vendedor"),
  33.714 bytes — citada no capítulo Relatórios.

Dado fictício acrescentado ao roteiro (`scripts/manual-capturas-dados.mjs`, bloco "227"): dois carros de exemplo
(EXE9K10 e EXE9L11) liberados para venda e vendidos, com vendedor e tipo de mídia, para os relatórios por vendedor e por
tipo de mídia terem linhas. As duas imagens foram feitas DEPOIS das correções de tela da frente (gráfico em reais, e
não em centésimos; coluna Total do quadro de faturas à vista). **Não foi refeita** nenhuma das imagens antigas: as
telas que listam carros ou vendas de veículos (Frota, Patrimônio frota) passam a ter dois carros vendidos e duas
vendas a mais nos dados de exemplo do que as imagens atuais mostram — refazer na próxima passada de imagens.
Pasta depois da frente: 305 arquivos, 8.525.600 bytes.

## Frente 226 — imagem nova

Uma imagem nova, aberta depois de feita: `comercial-reajuste-lote` (🦁 Comercial › 💡 Precificação › Sugestões ›
📦 Reajuste em lote, com a prévia). As demais imagens não mudaram: a aba Categorias da Precificação, a lista de
contratos e o hub de relatórios continuam iguais ao que as imagens mostram. Pasta depois da frente: 303 arquivos,
8.466.494 bytes; a imagem nova tem 30.614 bytes.

## Frente 223 — o que foi refeito e por quê

- **Telas que estavam vazias (17):** as da lista acima.
- **Site (2 imagens novas):** a página `site-aluguenasal/html/minha-conta.html` é servida dentro do navegador das
  capturas, no endereço do servidor temporário, apontada para o portal desse servidor; todo pedido para fora de
  127.0.0.1 (fontes, chat, redes sociais) é bloqueado. A sessão de exemplo é gravada direto no banco temporário (o
  site só abre sessão com código enviado por WhatsApp ou e-mail, e a captura não envia nada). O recorte é só a área da
  conta: o cabeçalho e o rodapé do site, com a marca e os contatos de verdade, ficam fora.
- **Mudaram por causa do dado novo (6):** `licenciados-planos`, `migracao-numeracao`, `solicitacoes-atender-solicitacao`,
  `solicitacoes-acessos`, `solicitacoes-ajustes-do-portal` e `frota-renovacao-venda`.
- **Estavam desatualizadas em relação à tela e aos dados de hoje (7):** `frota-pendencias`, `qualidade-minhas-trilhas`,
  `alcadas-historico`, `compliance-sistema`, `compliance-integridade`, `compliance-perfis` e `marketing-origem`.
- **Não foram refeitas, embora o dado novo mude números nelas:** as listas e os painéis que ganham uma linha ou um
  contador a mais (por exemplo `financeiro-lancamentos`, `financeiro-aging`, `frota-veiculos`, `comercial-pedidos`,
  `governanca-minhas-decisoes`, `compliance-auditoria`). A legenda e o texto alternativo delas citam nomes, não
  números, e continuam verdadeiros; uma captura nova mostraria um carro, uma conta e alguns registros a mais.
- **Cuidado ao refazer `locavia-frota` junto com todas as outras:** em duas capturas completas a foto saiu com a fila de
  abas rolada (a aba Frota fora da vista) e, numa delas, com o conteúdo de outra aba. Sozinha, a imagem publicada está
  certa; ela não foi refeita.
  **Frente 224 (P-223b): era defeito da tela, corrigido.** A resposta atrasada de uma aba era desenhada na área da aba
  aberta depois, e a fila de abas não levava à vista a aba marcada (`public/locavia-186.js`: cada abertura de aba ganha
  a sua área e a aba marcada rola para a vista). O roteiro de capturas também passou a reconhecer a aba marcada desta
  janela (`aria-selected`). Refeita numa rodada com as 16 imagens `locavia-*`, a foto saiu certa.

## Defeitos de tela vistos nas imagens (anotados na frente 217; situação depois da frente 218)

| Imagem | O que se via | Frente 218 |
|---|---|---|
| bi-relatorios.webp | o campo Relatório passa por cima do campo De (a seta da escolha fica sobre a data) | corrigido: a caixa de escolha fica do tamanho da coluna dela (`public/css/relatorios.css`); imagem refeita |
| compliance-auditoria.webp | o detalhe da auditoria mostra nomes técnicos em inglês ("Department (nº)", "Chaves: Enabled, Origins") | corrigido: "Ajustes alterados" com o nome de tela de cada ajuste (`src/core/auditoria-rotulos-218.js`); "Department" já tinha saído na frente 214; imagem refeita |
| compliance-retencao.webp | na coluna Prazo, os campos de anos e meses ficam espremidos e o rótulo aparece cortado | corrigido: campos mais largos, com "anos" e "meses" escritos ao lado, numa linha só; imagem refeita |
| compliance-sessoes.webp | a caixa "Avisar a pessoa pelo WhatsApp…" fica numa coluna estreita, com a caixa em cima e o texto quebrado embaixo | corrigido: a caixa de marcar ocupa a linha inteira, com o texto ao lado; imagem refeita |
| frota-multa-ficha.webp | barra vermelha solta (borda de um quadro sem conteúdo) antes de "Defesa / recurso (Jurídico)" | corrigido: o quadro usava a classe da caixa da tela de entrada; agora é o quadro padrão (`public/ligacoes.js`, os seis quadros do arquivo); imagem refeita |
| comercial-precificacao.webp | coluna Situação estreita demais para o texto | corrigido: os títulos compridos quebram e a coluna Situação tem largura mínima; imagem refeita |
| ajustes-minha-senha.webp, inicio-trocar-senha.webp | a frase "A nova senha precisa ter uma letra, um número." junta as exigências só com vírgula e parece incompleta | corrigido: "uma letra e um número." (`public/frente176.js`); imagens refeitas |
| ajustes-webhooks.webp, comercial-loc-opcoes.webp | o texto da tela manda ler um arquivo `docs/*.md`, que o usuário não tem | corrigido: atalho que abre o capítulo do Manual; o mesmo texto saiu de Contabilidade › Fechamento (lote ao escritório); imagens refeitas |
| fleet-faturar.webp | a caixa "Só pendentes de faturar" fica acima do texto, desalinhada dos outros campos | corrigido (`public/css/fleet-master.css`); imagem refeita |
| faturamento-fatura.webp, faturamento-nova-fatura.webp | a fila de abas aparece cortada (a tela é fotografada rolada) | era defeito de tela, não só da foto: ao rolar, o cabeçalho da janela (65 px) cobria a barra de abas, presa a 49 px. Corrigido: a barra gruda abaixo do cabeçalho medido (`public/caixa.js`, `public/css/financeiro.css`). As imagens continuam fotografadas com a tela rolada; refeitas |
| locavia-frota.webp | a coluna Situação mostra "disponivel" e "manutencao", sem acento | corrigido: "Disponível", "Em manutenção" (também nos carros do modelo e nos implementos); imagem refeita |
| patfrota-rascunhos.webp | o CNPJ do favorecido aparece sem pontuação | corrigido; imagem refeita |
| rh-contabilidade.webp | a linha da tabela fica muito alta e quase toda em branco | corrigido: a coluna Observações tem largura mínima; imagem refeita |
| patfrota-alienacao-parcelas.webp | a tela é fotografada rolada e o cabeçalho da tabela fica de fora | efeito da captura (a foto rola a janela até a simulação); a tela não tem defeito. Não mexido |
| várias de Ajustes | um item da lista aparece realçado, como se o ponteiro estivesse sobre ele (efeito da captura) | efeito da captura. Não mexido |
| compliance-*.webp | a janela se chama "Compliance e riscos" e o módulo, no Manual, "Compliance e segurança" | o Manual passou a chamar o módulo de "Compliance e riscos" (o nome da janela), com a outra forma citada uma vez no resumo (P-217f) |

## Imagem por imagem

| Arquivo | Capítulo | Veredito | Observação |
|---|---|---|---|
| ajustes-acessos.webp | ajustes/acessos | certa |  |
| ajustes-avisos.webp | ajustes/avisos | certa |  |
| ajustes-backup.webp | ajustes/backup | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| ajustes-canal-oficial.webp | ajustes/canal-oficial | certa |  |
| ajustes-chat-do-site.webp | ajustes/chat-do-site | certa |  |
| ajustes-empresas.webp | ajustes/empresas | recapturada | botão é "Nova empresa (CNPJ)"; quadros Empresas (CNPJs) e Unidades / filiais. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| ajustes-fiscalizacao.webp | ajustes/fiscalizacao | certa |  |
| ajustes-ia-geral.webp | ajustes/ia-geral | legenda corrigida | campos são "Chave da API da Claude" e "Modelo da IA". Texto ajustado: alt. |
| ajustes-lgpd.webp | ajustes/lgpd | certa |  |
| ajustes-lion.webp | ajustes/lion | legenda corrigida | "Setor para Financeiro…" não aparece escrito; as linhas são Financeiro, Frota / Assistência, Comercial e Jurídico. Texto ajustado: alt. |
| ajustes-minha-senha.webp | ajustes/minha-senha | recapturada | Refeita na frente 218 depois da correção da tela: a regra da senha diz "uma letra e um número." Antes: a frase juntava as exigências só com vírgula. |
| ajustes-relatorios.webp | ajustes/relatorios | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| ajustes-respostas-rapidas.webp | ajustes/respostas-rapidas | certa | lista vazia, a legenda diz |
| ajustes-setores-robo.webp | ajustes/setores-robo | certa |  |
| ajustes-sistema.webp | ajustes/sistema | recapturada | mostra "Há problemas que precisam de atenção" (WhatsApp desconectado no ambiente de exemplo) Frente 228: refeita; a lista ganhou o item "Teste de restauração do backup" e o Backup aparece feito e conferido. Texto ajustado: alt. Antes: "certa". |
| ajustes-sla-filas.webp | ajustes/sla-filas | recapturada | coluna é "SLA 1ª resp."; as listas de baixo aparecem recolhidas. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| ajustes-usuarios-permissoes.webp | ajustes/usuarios | certa |  |
| ajustes-usuarios.webp | ajustes/usuarios, por-perfil/administrador | certa |  |
| ajustes-webhooks.webp | ajustes/webhooks | recapturada | Refeita na frente 218: o texto da tela traz o atalho para o capítulo do Manual. Antes: citava "docs/WEBHOOKS.md". |
| ajustes-whatsapp.webp | ajustes/whatsapp | recapturada | a linha de situação mostra "a conexão caiu (código 428)", próprio do ambiente de exemplo sem WhatsApp Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| alcadas-fila.webp | alcadas/fila | certa | fila vazia, a legenda diz |
| alcadas-historico.webp | alcadas/historico | recapturada | Frente 223: a imagem estava desatualizada (os dados de exemplo ganharam mais uma decisão). Imagem refeita e aberta; alt completado. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| alcadas-niveis.webp | alcadas/niveis | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt lista as pessoas como "campos" e não diz que não há nível cadastrado. Texto ajustado: alt. |
| alcadas-regras.webp | alcadas/regras | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: sem regra (depende de nível). Texto ajustado: alt. |
| bi-centros-de-custo.webp | orcamento-bi/centros-de-custo | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que a lista está vazia. Texto ajustado: alt. |
| bi-indicadores.webp | orcamento-bi/indicadores, por-perfil/diretoria | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| bi-lion.webp | orcamento-bi/lion | recapturada | sem cotação do Lion, a legenda diz Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| bi-metas.webp | orcamento-bi/metas | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há meta. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| bi-orcado-realizado.webp | orcamento-bi/orcado-realizado | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: sem orçamento, a legenda diz. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| bi-orcamento.webp | orcamento-bi/orcamento | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há orçamento. Texto ajustado: alt. |
| bi-relatorio-seminovos.webp | orcamento-bi/relatorios | recapturada | Frente 227: imagem nova. Relatório de seminovos por vendedor com duas vendas aprovadas de exemplo; aberta depois de feita. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| bi-relatorios-salvos.webp | orcamento-bi/relatorios-salvos | certa | listas vazias, a legenda diz |
| bi-relatorios.webp | orcamento-bi/relatorios | recapturada | Refeita na frente 218 depois da correção da tela. Antes: o campo Relatório passava por cima do campo De. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| clientes-carteira-restricao.webp | clientes/carteira-restricao | certa |  |
| clientes-carteira.webp | clientes/carteira | certa |  |
| clientes-ficha.webp | clientes/cadastro | recapturada | CPF de teste e e-mail .example Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| clientes-funil.webp | clientes/funil | certa |  |
| clientes-lembretes.webp | clientes/lembretes | certa |  |
| clientes-lista.webp | clientes/cadastro | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| clientes-relacionamento.webp | clientes/relacionamento | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há restrição nem cita Mesclagens e Configurar. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| clientes-segmentos.webp | clientes/segmentos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há segmento. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| comercial-contrato-faturas.webp | comercial/contratos | recapturada | Frente 227: imagem nova. Cartão do contrato com o quadro Faturas deste contrato (uma fatura de exemplo); aberta depois de feita. |
| comercial-contratos-a-vencer.webp | comercial/contratos-a-vencer | recapturada | Frente 223: a tela deixou de estar vazia — o contrato da locação em andamento recebe a via assinada de exemplo e aparece em A vencer, com os botões Abrir, Renovar e Tarefa. Imagem refeita e aberta; alt reescrito. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| comercial-contratos-dados-empresa.webp | comercial/contratos-dados-empresa | certa |  |
| comercial-contratos-modelo.webp | comercial/contratos-modelo | certa |  |
| comercial-contratos.webp | comercial/contratos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-cotar-composicao.webp | comercial/cotar | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-cotar.webp | comercial/cotar, por-perfil/comercial | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-disponibilidade.webp | comercial/loc-disponibilidade | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-fechamento-conferir.webp | comercial/loc-fechamento | recapturada | o dado de exemplo tem devolução em data futura (09/01/2027) Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-fechamento-pagamento.webp | comercial/loc-fechamento | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-fechamento.webp | comercial/loc-fechamento | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-kanban.webp | comercial/loc-kanban | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-loc-bloqueios.webp | comercial/loc-bloqueios | certa |  |
| comercial-loc-espera.webp | comercial/loc-espera | recapturada | campo é "WhatsApp" (não "Whats"); faltavam Categoria, CPF/CNPJ, Obs. e o botão Converter. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| comercial-loc-lista-exportacao.webp | comercial/loc-lista-exportacao | recapturada | alt e legenda chamavam de "botões" os números das reservas; os botões são Excel (CSV) e PDF. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| comercial-loc-opcoes.webp | comercial/loc-opcoes | recapturada | Refeita na frente 218: o texto da tela traz o atalho para o capítulo do Manual. Antes: citava "docs/LOCACOES.md". |
| comercial-loc-prorrogacoes.webp | comercial/loc-prorrogacoes | recapturada | Frente 223: um pedido de prorrogação de exemplo aguardando decisão. Imagem refeita e aberta; alt reescrito. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| comercial-loc-quem-pode.webp | comercial/loc-quem-pode | legenda corrigida | alt e legenda chamavam de botão a marca "Não". Texto ajustado: alt e legenda. |
| comercial-loc-regras.webp | comercial/loc-regras | certa |  |
| comercial-loc-trocas.webp | comercial/loc-trocas | recapturada | Frente 223: uma troca de categoria de exemplo (Popular para Sedan médio) aguardando decisão. Imagem refeita e aberta; alt reescrito. |
| comercial-mapa-reservas.webp | comercial/loc-mapa-reservas | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-painel.webp | comercial/painel, por-perfil/gerente | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-pedido-decisao.webp | comercial/pedidos | certa |  |
| comercial-pedido.webp | comercial/pedidos | certa |  |
| comercial-pedidos.webp | comercial/pedidos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| comercial-precificacao.webp | comercial/precificacao | recapturada | Refeita na frente 218 depois da correção da tela. Antes: a coluna Situação ficava estreita e o texto quebrava em muitas linhas. Frente 228: refeita; na captura completa a foto saía na sub-aba Sugestões, deixada aberta pela foto do reajuste em lote, e o roteiro agora volta para Categorias. |
| comercial-reajuste-lote.webp | comercial/precificacao | recapturada | Frente 226: imagem nova (tela nova). Reajuste em lote preenchido com a prévia; categorias e valores de exemplo do roteiro de dados; nada é gravado na captura (para antes de "Criar propostas"). Aberta em tamanho real: formulário e tabela legíveis, sem corte lateral. |
| comercial-tabela-precos.webp | comercial/tabela-de-precos | certa |  |
| comercial-tarifa-calendario.webp | comercial/tarifa-calendario | certa |  |
| compliance-auditoria.webp | compliance/auditoria | recapturada | Refeita na frente 218: o detalhe mostra "Ajustes alterados" com o nome de tela de cada ajuste. Antes: nomes técnicos em inglês ("Chaves: Enabled, Origins", "Hours enabled, Menu text"). Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| compliance-incidentes.webp | compliance/incidentes | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: janela chama "Compliance e riscos" (alt dizia "Compliance e segurança"); alt não diz que não há incidente. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| compliance-integridade.webp | compliance/integridade | recapturada | Frente 223: refeita porque a aba Pedidos LGPD, ao lado, ganhou contador. Aberta; texto mantido. |
| compliance-lgpd.webp | compliance/lgpd | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: janela chama "Compliance e riscos"; alt não diz que não há pedido. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| compliance-perfis.webp | compliance/perfis | recapturada | Frente 223: refeita porque a aba Pedidos LGPD, ao lado, ganhou contador. Aberta; texto mantido. |
| compliance-retencao.webp | compliance/retencao | recapturada | Refeita na frente 218 depois da correção da tela: campos de anos e meses com a unidade escrita ao lado. Antes: campos espremidos ("ano", "me"). Texto ajustado: alt e passo. |
| compliance-riscos.webp | compliance/riscos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: janela chama "Compliance e riscos"; alt não diz que não há risco cadastrado nem cita a matriz. Texto ajustado: alt e legenda. |
| compliance-seguranca-equipe.webp | compliance/seguranca-equipe | legenda corrigida | janela chama "Compliance e riscos". Texto ajustado: alt. |
| compliance-sessoes.webp | compliance/sessoes | recapturada | Refeita na frente 218 depois da correção da tela: a caixa "Avisar a pessoa pelo WhatsApp…" numa linha, com o texto ao lado. Texto ajustado: alt. |
| compliance-sistema.webp | compliance/sistema | recapturada | Frente 223: refeita porque a aba Pedidos LGPD, ao lado, ganhou contador. Aberta; texto mantido. |
| compras-alertas.webp | compras/alertas | certa |  |
| compras-cotacoes.webp | compras/requisicoes | recapturada | Recapturada com o CNPJ de exemplo trocado por uma sequência evidente. Antes: CNPJ dos fornecedores de exemplo tem dígito válido: conferir se não pertencem a empresa de verdade. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| compras-estoque-avancado.webp | compras/estoque-avancado | recapturada | campos e botão Salvar citados não aparecem (ficam no quadro recolhido). Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| compras-inventario.webp | compras/inventario | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: campos e botão citados ficam no quadro recolhido; alt não diz que não há inventário. Texto ajustado: alt e legenda. |
| compras-itens.webp | compras/itens | certa |  |
| compras-movimentacoes.webp | compras/movimentacoes | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| compras-pedido-receber.webp | compras/requisicoes | recapturada | Recapturada com o CNPJ de exemplo trocado por uma sequência evidente. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| compras-reposicao.webp | compras/reposicao | certa |  |
| compras-requisicao.webp | compras/requisicoes | certa |  |
| compras-requisicoes.webp | compras/requisicoes, por-perfil/compras | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| contabilidade-balancete.webp | contabilidade/balancete | certa |  |
| contabilidade-dre.webp | contabilidade/dre | certa |  |
| contabilidade-fechamento.webp | contabilidade/fechamento | certa |  |
| contabilidade-gerar.webp | contabilidade/gerar | certa |  |
| contabilidade-lancamentos.webp | contabilidade/lancamentos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| contabilidade-plano.webp | contabilidade/plano | certa |  |
| conversas-atender.webp | conversas/atender | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| conversas-ficha.webp | conversas/ficha-e-atalhos | certa |  |
| conversas-ia.webp | conversas/ia-na-conversa | certa |  |
| conversas-listas.webp | conversas/listas | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| conversas-nova-conversa.webp | conversas/nova-conversa | legenda corrigida | a janela chama "Nova conversa" e tem os campos do número e do nome. Texto ajustado: alt. |
| despesas-aprovar.webp | despesas/aprovar | certa |  |
| despesas-cartoes.webp | despesas/cartoes | certa |  |
| despesas-minhas.webp | despesas/minhas | certa |  |
| despesas-todas.webp | despesas/todas | certa |  |
| diretoria-painel.webp | diretoria/painel | recapturada | alt trazia texto colado com números ("Pendências críticas4 item(ns)"). Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| disparos-novo-disparo.webp | disparos/novo-disparo | recapturada | Frente 223: um disparo de exemplo agendado na lista (não é enviado: data futura e banco temporário sem WhatsApp). Imagem refeita e aberta; legenda e alt reescritos. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| documentos-busca.webp | documentos/busca | certa |  |
| documentos-modelos.webp | documentos/modelos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há modelo. Texto ajustado: alt. |
| documentos-quem-acessa.webp | documentos/quem-acessa | legenda corrigida | alt e legenda chamavam de botão a marca "Não". Texto ajustado: alt e legenda. |
| documentos-repositorio.webp | documentos/repositorio | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há documento; faltavam Criar pastas sugeridas e Novo documento. Texto ajustado: alt e legenda. |
| documentos-retencao.webp | documentos/retencao | recapturada | lista vazia, a legenda diz Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| documentos-vencimentos.webp | documentos/vencimentos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há documento vencendo. Texto ajustado: alt. |
| email-caixa.webp | email/caixa | certa | sem caixa ligada (depende de conta de e-mail de verdade), a legenda diz |
| email-contas-da-equipe.webp | email/contas-da-equipe | recapturada | Texto fixo da própria tela cita a empresa de verdade; não é dado de pessoa e não muda sem alterar a tela. alt não dizia que as listas estão vazias. O texto fixo da tela traz um endereço de exemplo com o domínio de verdade da empresa (contato@…). Texto ajustado: alt. Frente 228: refeita; o endereço de exemplo do texto fixo agora é contato@locadoraexemplo.example (a tela mudou) e não cita mais a empresa. Antes: "problema que ficou". |
| email-escrever.webp | email/escrever | certa |  |
| email-minhas-contas.webp | email/minhas-contas | recapturada | Texto fixo da própria tela cita a empresa de verdade; não é dado de pessoa e não muda sem alterar a tela. o texto fixo da tela traz um endereço de exemplo com o domínio de verdade da empresa (fulano@…) e o nome do provedor. Frente 228: refeita; o endereço de exemplo agora é fulano@locadoraexemplo.example. Continua o nome do provedor de e-mail na sugestão de preenchimento (texto fixo da tela). Antes: "problema que ficou". |
| equipe-conversar.webp | equipe/conversar | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| faturamento-a-faturar.webp | faturamento/a-faturar | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| faturamento-fatura.webp | faturamento/faturas | recapturada | Refeita na frente 218 depois da correção da tela: a fileira de abas aparece inteira abaixo do cabeçalho (a foto continua com a tela rolada). Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| faturamento-faturas.webp | faturamento/faturas, por-perfil/faturamento | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| faturamento-nova-fatura.webp | faturamento/faturas | recapturada | Refeita na frente 218 depois da correção da tela: a fileira de abas aparece inteira abaixo do cabeçalho (a foto continua com a tela rolada). |
| faturamento-numeracao.webp | faturamento/numeracao | certa |  |
| faturamento-parametros.webp | faturamento/parametros | certa | o texto da tela cita uma decisão do dono com data (texto fixo, não é dado de cliente) |
| faturamento-rascunhos.webp | faturamento/rascunhos | certa |  |
| faturamento-recibos.webp | faturamento/recibos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| financeiro-a-pagar.webp | financeiro/lancamentos | recapturada | Recapturada com o CNPJ de exemplo trocado por uma sequência evidente. Antes: CNPJ de fornecedores de exemplo com dígito válido . Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| financeiro-acordos.webp | financeiro/acordos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há acordo. Texto ajustado: alt. |
| financeiro-aging.webp | financeiro/aging | recapturada | Frente 224 (P-223a): o CPF/CNPJ de cada devedor passou a aparecer com pontuação. Imagem refeita e aberta. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| financeiro-cartoes.webp | financeiro/cartoes | certa |  |
| financeiro-categorias.webp | financeiro/categorias | recapturada | alt juntava o valor ao nome do campo ("Tipo Despesa") e não citava Dentro de nem a lista. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| financeiro-cenarios.webp | financeiro/cenarios | certa |  |
| financeiro-conciliacao.webp | financeiro/conciliacao | recapturada | alt só citava o campo Arquivo. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| financeiro-contas-caixa.webp | financeiro/contas-caixa | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| financeiro-fluxo.webp | financeiro/fluxo | recapturada | alt juntava valor ao nome do campo e não citava os cartões. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| financeiro-importar.webp | financeiro/importar | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| financeiro-lancamentos.webp | financeiro/lancamentos, por-perfil/financeiro | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| financeiro-novo-lancamento.webp | financeiro/lancamentos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| financeiro-rateio.webp | financeiro/rateio | recapturada | Frente 223: duas saídas de exemplo, uma já rateada entre dois centros de custo. Imagem refeita e aberta; legenda e alt reescritos (faltavam o campo Conta e a coluna Centro de custo / rateio). Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| financeiro-reajustes.webp | financeiro/reajustes | certa | desligado por padrão, a legenda diz |
| financeiro-recorrentes.webp | financeiro/recorrentes | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há recorrente. Texto ajustado: alt. |
| financeiro-regras-conciliacao.webp | financeiro/regras-conciliacao | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| financeiro-regua.webp | financeiro/regua | recapturada | Recapturada sem o dado que parecia de verdade. Antes: o texto das mensagens da régua traz o nome de verdade da empresa ("Aqui é da SAL Locadora"). Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| fiscal-apuracao.webp | fiscal/apuracao | certa |  |
| fiscal-guias.webp | fiscal/guias | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fiscal-obrigacoes.webp | fiscal/obrigacoes | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fiscal-reforma.webp | fiscal/reforma | certa |  |
| fiscal-retencoes.webp | fiscal/retencoes | certa | lista vazia, a legenda diz (depende de regra do contador) |
| fiscal-tabelas.webp | fiscal/tabelas | recapturada | quadro vazio, a legenda diz (depende do contador) Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fleet-configuracao.webp | fleet/configuracao | certa |  |
| fleet-contratos-master.webp | fleet/contratos-master | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fleet-faturar.webp | fleet/faturar | recapturada | Refeita na frente 218 depois da correção da tela: a caixa "Só pendentes de faturar" fica ao lado do texto. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| fleet-master-itens.webp | fleet/contratos-master | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fleet-master.webp | fleet/contratos-master | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fleet-medicoes.webp | fleet/medicoes | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fleet-rascunhos.webp | fleet/rascunhos-faturas | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| fleet-tarifas.webp | fleet/tarifas | certa |  |
| frota-agenda.webp | frota/agenda | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-assistencia.webp | frota/assistencia | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-avaria-cobranca.webp | frota/vistoria | certa |  |
| frota-calendario.webp | frota/calendario | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-checklist.webp | frota/checklist | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-combustivel.webp | frota/combustivel | recapturada | os campos citados (Data, Hora, Km no painel, Litros) ficam no quadro recolhido e não aparecem. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| frota-devolucao.webp | frota/veiculos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-disponibilidade.webp | frota/disponibilidade | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-documentos-chaves.webp | frota/documentos-chaves | recapturada | alt não dizia que os quadros estão vazios nem citava os cartões. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| frota-entregas.webp | frota/entregas | recapturada | os campos citados ficam no quadro recolhido; alt não dizia que não há nada agendado. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| frota-ficha.webp | frota/veiculos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-garantias.webp | frota/garantias | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há garantia; juntava valor ao nome do campo. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-importar.webp | frota/importar | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-multa-ficha.webp | frota/multas | recapturada | Refeita na frente 218 depois da correção da tela: "Defesa / recurso (Jurídico)" aparece num quadro padrão. Antes: barra vermelha solta. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-multas.webp | frota/multas | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-os-ficha.webp | frota/ordens-de-servico | recapturada | Recapturada com o CNPJ de exemplo trocado por uma sequência evidente. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-os.webp | frota/ordens-de-servico | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-pendencias.webp | frota/pendencias | recapturada | Frente 223: a imagem estava desatualizada (dizia "Nenhuma pendência"; a tela atual lista recall pendente e OS que pode estar na garantia). Imagem refeita e aberta; legenda, alt e a regra do capítulo atualizados. Frente 224 (P-223a): o texto do alto passou a citar recall, defeito que voltou na garantia e as demais pendências. Imagem refeita e aberta. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-pneus.webp | frota/pneus | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há pneu nem cita os cartões. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-preventiva.webp | frota/preventiva | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há plano. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-recall.webp | frota/recall | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há campanha. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-renovacao-venda.webp | frota/renovacao-venda | recapturada | Frente 223: o carro de exemplo à venda aparece em Desmobilização e venda em andamento. Imagem refeita e aberta; alt ajustado. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| frota-rentabilidade.webp | frota/rentabilidade | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-revisao-lote.webp | frota/revisao-lote | recapturada | fila vazia, a legenda diz Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-saida.webp | frota/veiculos | certa |  |
| frota-sinistros.webp | frota/sinistros | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-veiculos.webp | frota/veiculos, por-perfil/frota | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-vistoria-assinatura.webp | frota/vistoria | certa |  |
| frota-vistoria-fotos.webp | frota/vistoria | certa |  |
| frota-vistoria-laudo.webp | frota/vistoria | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-vistoria-nova.webp | frota/vistoria, por-perfil/balcao | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| frota-vistorias-do-carro.webp | frota/vistoria | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| governanca-avisos.webp | governanca/avisos | legenda corrigida | campo é "Também pelo WhatsApp da própria pessoa" (alt dizia "Whats"). Texto ajustado: alt. |
| governanca-canal-de-etica.webp | governanca/canal-de-etica | legenda corrigida | alt citava só dois campos. Texto ajustado: alt. |
| governanca-minhas-decisoes.webp | governanca/minhas-decisoes | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| governanca-obrigacoes.webp | governanca/obrigacoes | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há obrigação e citava só dois campos. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| governanca-permissoes.webp | governanca/permissoes | legenda corrigida | alt e legenda chamavam de botão a marca "Não". Texto ajustado: alt e legenda. |
| governanca-plano-de-acao.webp | governanca/plano-de-acao | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há ação. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| governanca-reunioes.webp | governanca/reunioes | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há reunião. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| governanca-sla.webp | governanca/sla | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| inicio-aparencia.webp | primeiros-passos/aparencia-avisos | problema que ficou | Texto fixo da própria tela cita a empresa de verdade; não é dado de pessoa e não muda sem alterar a tela. as opções de fundo e de cor trazem a sigla da empresa no nome (texto fixo da tela). |
| inicio-botao-manual.webp | primeiros-passos/usar-o-manual | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| inicio-busca.webp | primeiros-passos/busca | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| inicio-entrar.webp | primeiros-passos/entrar | problema que ficou | Texto fixo da própria tela cita a empresa de verdade; não é dado de pessoa e não muda sem alterar a tela. a tela de entrada mostra a marca e os logotipos de verdade da empresa (é a tela de entrada do próprio sistema; nenhum dado de pessoa). |
| inicio-filtro-regional.webp | primeiros-passos/filtro-regional | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| inicio-modulos.webp | primeiros-passos/tela-inicial | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| inicio-tela-inicial.webp | por-perfil/atendente, primeiros-passos/tela-inicial | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| inicio-trocar-senha.webp | primeiros-passos/trocar-senha | recapturada | Refeita na frente 218: a regra da senha diz "uma letra e um número."; o texto alternativo passou a chamar a janela de Configurações (aberta pelo botão Ajustes). |
| inicio-unidade.webp | primeiros-passos/filtro-regional | recapturada | alt falava de um campo de filtro só; a tela tem Unidade e Regional. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| inicio-verificacao-whatsapp.webp | primeiros-passos/verificacao-whatsapp | certa |  |
| integracoes-lista.webp | integracoes/lista | recapturada | a janela na tela chama Central de integrações. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| integracoes-logs.webp | integracoes/logs | recapturada | a janela na tela chama Central de integrações; alt citava só um dos três campos. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| juridico-carteira.webp | juridico/carteira | certa |  |
| juridico-contratos.webp | juridico/contratos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há contrato. Texto ajustado: alt. |
| juridico-custos.webp | juridico/custos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há custo. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| juridico-modelos.webp | juridico/modelos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz que não há modelo. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| juridico-notificacoes.webp | juridico/notificacoes | recapturada | Frente 223: o cliente de exemplo que já estava em atraso ganhou uma conta vencida há mais de 15 dias e uma notificação em rascunho. Imagem refeita e aberta; alt reescrito. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| juridico-prazos.webp | juridico/prazos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: alt não diz os avisos "Nenhum prazo em aberto", "Nenhuma audiência agendada", "Nenhum feriado local cadastrado". Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| juridico-processos.webp | juridico/processos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| licenciados-indicadores.webp | licenciados/indicadores | recapturada | Frente 223: um licenciado ativo de exemplo. Imagem refeita e aberta; legenda e alt reescritos. |
| licenciados-lista.webp | licenciados/lista | recapturada | Frente 223: um licenciado ativo de exemplo, com plano, território e contrato. Imagem refeita e aberta; alt reescrito. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| licenciados-planos.webp | licenciados/planos | recapturada | Frente 223: o quadro O que seria devido passou a mostrar o licenciado de exemplo. Imagem refeita e aberta; alt ajustado. O texto fixo da tela continua citando a sigla da empresa (P-217d). |
| licenciados-regras.webp | licenciados/regras | recapturada | Frente 223: o quadro Limites do plano mostra o licenciado de exemplo. Imagem refeita e aberta; alt reescrito. O texto fixo da tela cita a sigla da empresa e a palavra "audit" (anotado no relatório da frente). Frente 224 (P-223a): a tela diz "registro de auditoria" no lugar de "audit". Imagem refeita e aberta. |
| licenciados-territorios.webp | licenciados/territorios | recapturada | Frente 223: as duas cidades do licenciado de exemplo. Imagem refeita e aberta; alt reescrito. |
| licitacoes-agenda.webp | licitacoes/agenda | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: vazia, o alt diz. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| licitacoes-certidoes.webp | licitacoes/certidoes | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhuma certidão cadastrada". Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| licitacoes-contratos-publicos.webp | licitacoes/contratos-publicos | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhum contrato com esse filtro"; alt não cita o campo Situação. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| licitacoes-licitacoes.webp | licitacoes/licitacoes | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhuma licitação com esse filtro"; alt não cita o campo Situação nem os cartões. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| licitacoes-pendencias.webp | licitacoes/pendencias | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: vazia, o alt diz. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| licitacoes-pncp.webp | licitacoes/pncp | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| lion-assistente.webp | lion/assistente | certa |  |
| lion-atendimento.webp | lion/atendimento | certa |  |
| locavia-comparativo-medicoes.webp | cadastros-locavia/comparativo-medicoes | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| locavia-compras.webp | cadastros-locavia/compras | recapturada | Recapturada com o CNPJ de exemplo trocado por uma sequência evidente. Antes: CNPJ de fornecedor de exemplo com dígito válido (ver ressalva). |
| locavia-contratos-encerramento.webp | cadastros-locavia/contratos-encerramento | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| locavia-enviar-email.webp | cadastros-locavia/impressos | certa |  |
| locavia-frota.webp | cadastros-locavia/frota | recapturada | Refeita na frente 218 depois da correção da tela: a coluna Situação mostra "Disponível", "Locado" e "Em manutenção". Frente 224 (P-223b): refeita junto com as outras 15 imagens `locavia-*`, na mesma rodada, e aberta: aba Frota à vista e conteúdo da aba Frota. |
| locavia-impressos.webp | cadastros-locavia/impressos | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| locavia-multa-anexos-cartas.webp | cadastros-locavia/multa-anexos-cartas | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| locavia-multas.webp | cadastros-locavia/multas | recapturada | o quadro de pagamentos próximos aparece sem multa a pagar Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| locavia-ordens-de-servico.webp | cadastros-locavia/ordens-de-servico | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| locavia-pessoas.webp | cadastros-locavia/pessoas | certa |  |
| locavia-requisicoes.webp | cadastros-locavia/requisicoes | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| locavia-reservas.webp | cadastros-locavia/reservas | certa |  |
| locavia-tabelas.webp | cadastros-locavia/tabelas | certa |  |
| locavia-tarifas-balcao.webp | cadastros-locavia/tarifas-balcao | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhuma tarifa nomeada". Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| locavia-taxas-equipamentos.webp | cadastros-locavia/taxas-equipamentos | recapturada | alt misturava as colunas de duas tabelas e não dizia que a primeira está sem taxa. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| locavia-vendedores.webp | cadastros-locavia/vendedores | recapturada | Frente 228: refeita; um vendedor aparece com 1 seminovo vendido. Texto ajustado: alt (faltavam as colunas Seminovos vendidos e Valor dos seminovos). Antes: "certa". |
| manual-capitulo.webp | primeiros-passos/usar-o-manual | certa |  |
| manual-inicio.webp | primeiros-passos/usar-o-manual | certa |  |
| manual-pesquisa.webp | primeiros-passos/usar-o-manual | certa |  |
| marketing-calendario.webp | marketing/calendario | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nada planejado neste mês". Texto ajustado: alt. |
| marketing-campanhas.webp | marketing/campanhas | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhuma campanha cadastrada". Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| marketing-consentimento.webp | marketing/consentimento | certa |  |
| marketing-cupons.webp | marketing/cupons | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: avisos "Nenhum cupom cadastrado" e "Nenhum uso registrado". Texto ajustado: alt. |
| marketing-envios.webp | marketing/envios | certa | formulário de novo envio; alt cita os primeiros campos |
| marketing-indicacoes.webp | marketing/indicacoes | problema que ficou | Texto fixo da própria tela cita a empresa de verdade; não é dado de pessoa e não muda sem alterar a tela. programa desligado e sem benefício definido; rótulo fixo da tela cita a sigla da empresa. |
| marketing-nps.webp | marketing/nps | certa |  |
| marketing-origem.webp | marketing/origem | recapturada | Frente 223: a aparência mudou (o botão Marcar origem passou para a linha de baixo dos filtros). Imagem refeita e aberta; alt completado. Frente 224 (P-223a): o botão Marcar origem voltou para a mesma linha dos filtros (na frente 223 ele caía sozinho na linha de baixo). Imagem refeita e aberta. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| marketing-relatorio.webp | marketing/relatorio | recapturada | o quadro Por campanha aparece sem campanha Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| migracao-anexos.webp | migracao/anexos | legenda corrigida | a janela na tela chama Migração de dados; alt não cita o campo Os arquivos são de. Texto ajustado: alt. |
| migracao-conferencia-locavia.webp | migracao/conferencia-locavia | recapturada | Frente 223: um lote de contratos antigos de exemplo importado. Imagem refeita e aberta; legenda e alt reescritos. |
| migracao-conferencia.webp | migracao/conferencia | recapturada | Frente 223: o lote de exemplo conferido (arquivo igual ao gravado). Imagem refeita e aberta; legenda e alt reescritos. |
| migracao-dados-de-origem.webp | migracao/dados-de-origem | legenda corrigida | a janela na tela chama Migração de dados. Texto ajustado: alt. |
| migracao-historico.webp | migracao/historico | recapturada | Frente 223: três contratos antigos de exemplo no histórico. Imagem refeita e aberta; alt reescrito. |
| migracao-lotes.webp | migracao/lotes | recapturada | Frente 223: um lote de exemplo na situação Importado. Imagem refeita e aberta; alt reescrito. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| migracao-numeracao.webp | migracao/numeracao | recapturada | Frente 223: refeita porque o lote de exemplo muda a linha do modo atual (maior número do histórico importado). Aberta; alt completado. |
| patfrota-alienacao-contrato.webp | patrimonio-frota/alienacao | recapturada | Recapturada com o CNPJ de exemplo trocado por uma sequência evidente. |
| patfrota-alienacao-parcelas.webp | patrimonio-frota/alienacao | recapturada | tela rolada: o cabeçalho da tabela não aparece (efeito da captura, conferido na frente 218: a tela não tem defeito) Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| patfrota-alienacao.webp | patrimonio-frota/alienacao | certa |  |
| patfrota-cadastros.webp | patrimonio-frota/cadastros | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: janela chama Patrimônio da frota, OS e compras; aviso "Nenhum registro"; alt não cita o campo Tabela. Texto ajustado: alt e legenda. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| patfrota-nf-entrada.webp | patrimonio-frota/nf-entrada | recapturada | Frente 223: uma nota de entrada de exemplo, lançada à mão. Imagem refeita e aberta; alt reescrito. A tela mostra o CNPJ do fornecedor sem pontuação (anotado no relatório da frente). Frente 224 (P-223a): o CNPJ do fornecedor aparece com pontuação. Imagem refeita e aberta. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| patfrota-os.webp | patrimonio-frota/complementos | certa |  |
| patfrota-rascunhos.webp | patrimonio-frota/rascunhos | recapturada | Refeita na frente 218 depois da correção da tela: o CNPJ do favorecido aparece com pontuação (CNPJ de exemplo, sequência evidente). Frente 228: refeita; as duas vendas de veículo de exemplo (EXE9K10 e EXE9L11) aparecem no alto da lista. Texto ajustado: legenda e alt. |
| patfrota-venda.webp | patrimonio-frota/venda | recapturada | Frente 223: um carro de exemplo à venda. Imagem refeita e aberta; alt reescrito. |
| patrimonio-bens.webp | patrimonio/bens | recapturada | a tela avisa que ainda não há categorias Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| patrimonio-depreciacao.webp | patrimonio/depreciacao | legenda corrigida | alt trazia o mês e o ano no nome da coluna (data que muda). Texto ajustado: alt. |
| patrimonio-inventario.webp | patrimonio/inventario | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhum inventário". Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| patrimonio-movimentacoes.webp | patrimonio/movimentacoes | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| patrimonio-relatorios.webp | patrimonio/relatorios | certa |  |
| qualidade-indicadores.webp | qualidade/indicadores | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| qualidade-materiais.webp | qualidade/materiais | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
| qualidade-minhas-trilhas.webp | qualidade/minhas-trilhas | recapturada | Frente 223: a imagem estava desatualizada (a tela atual mostra antes o quadro POPs para ler e aceitar). Imagem refeita e aberta; legenda e alt atualizados. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| qualidade-nao-conformidades.webp | qualidade/nao-conformidades | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhuma não conformidade neste filtro"; alt citava só um dos três campos. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| qualidade-pops.webp | qualidade/pops | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: aviso "Nenhum POP cadastrado". Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| qualidade-registros.webp | qualidade/registros | recapturada | Recapturada com dados fictícios e aberta de novo. Antes: avisos "Nenhum registro neste filtro" e "Nenhuma conclusão neste filtro". Texto ajustado: alt. |
| qualidade-trilhas.webp | qualidade/trilhas | certa |  |
| rh-admissao-desligamento.webp | rh/admissao-desligamento | legenda corrigida | sem checklist em aberto, o alt diz. Texto ajustado: alt. |
| rh-aso.webp | rh/aso | legenda corrigida | o texto chamava a janela por um nome diferente do que aparece na tela. Texto ajustado: alt. |
| rh-avaliacoes.webp | rh/avaliacoes | recapturada | sem ciclo, o alt diz. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| rh-cargos.webp | rh/cargos | recapturada | sem cargo, o alt diz. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| rh-colaboradores.webp | rh/colaboradores | recapturada | o texto chamava a janela por um nome diferente do que aparece na tela. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| rh-contabilidade.webp | rh/contabilidade | recapturada | Refeita na frente 218 depois da correção da tela: linhas de altura normal. Antes: a linha ficava muito alta e quase toda em branco. |
| rh-documentos.webp | rh/documentos | legenda corrigida | o texto chamava a janela por um nome diferente do que aparece na tela. Texto ajustado: alt. |
| rh-escalas.webp | rh/escalas | recapturada | sem colaborador na unidade, o alt diz. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| rh-fechamento.webp | rh/fechamento | legenda corrigida | nenhum mês fechado, o alt diz. Texto ajustado: alt. |
| rh-ferias-coletivas.webp | rh/ferias-coletivas | legenda corrigida | sem férias coletivas, o alt diz. Texto ajustado: alt. |
| rh-ferias.webp | rh/ferias | recapturada | vazia, o alt diz. Texto ajustado: alt. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "legenda corrigida". |
| rh-minha-area.webp | rh/minha-area | legenda corrigida | o texto chamava a janela por um nome diferente do que aparece na tela. Texto ajustado: alt. |
| rh-ponto.webp | rh/ponto | legenda corrigida | o texto chamava a janela por um nome diferente do que aparece na tela. Texto ajustado: alt. |
| rh-solicitacoes.webp | rh/solicitacoes | legenda corrigida | o texto chamava a janela por um nome diferente do que aparece na tela. Texto ajustado: alt. |
| site-area-do-fornecedor.webp | site/area-do-fornecedor | recapturada | Frente 223 (P-217a): imagem nova. Página do site servida no próprio navegador das capturas, com sessão de exemplo e pedidos externos bloqueados; recorte só da área da conta (sem o cabeçalho e o rodapé do site). Aberta. O texto fixo da página cita a sigla da empresa (P-217d). Frente 224 (P-223a): a requisição de exemplo mostra "6 jogos" (antes "6 jogo"). Imagem refeita e aberta. |
| site-minha-conta.webp | site/minha-conta | recapturada | Frente 223 (P-217a): imagem nova, feita do mesmo jeito, com o cliente de exemplo. Aberta. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| solicitacoes-acessos.webp | solicitacoes/acessos | recapturada | Frente 223: refeita só porque as abas ao lado ganharam contador; a tela do capítulo é a mesma. Aberta; texto mantido. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| solicitacoes-ajustes-do-portal.webp | solicitacoes/ajustes-do-portal | recapturada | Frente 223: refeita só porque as abas ao lado ganharam contador; a tela do capítulo é a mesma. Aberta; texto mantido. O texto fixo da tela continua citando a empresa (P-217d). |
| solicitacoes-atender-solicitacao.webp | solicitacoes/atender-solicitacao | recapturada | Frente 223: a lista deixou de estar vazia (pedido de segunda via de um cliente de exemplo e os dois cadastros de fornecedor). Imagem refeita e aberta; legenda e alt reescritos. Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. |
| solicitacoes-fornecedores.webp | solicitacoes/fornecedores | recapturada | Frente 223: dois fornecedores de exemplo (um em análise, um aprovado), cadastrados pela equipe pelo mesmo formulário do site. Imagem refeita e aberta; alt reescrito. |
| tarefas-usar.webp | tarefas/usar | recapturada | Frente 228: refeita com os dados de exemplo e a tela de hoje; aberta depois de refeita. Antes: "certa". |
