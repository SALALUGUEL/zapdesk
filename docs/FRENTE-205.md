# Frente 205 — QA de telas no repositório e o que ele achou

Data: 23/12/2026. Nenhuma regra de negócio mudou, nenhuma dependência nova, nenhuma migração nova.

## 1. O que entrou

- **QA de telas** em `scripts/qa-telas/` (P-204d): `node scripts/qa-telas/rodar.mjs`. Sobe um servidor com banco vazio
  e empresa fictícia, cadastra os dados de exemplo, abre todos os módulos, abas e fichas de detalhe em seis modos
  (computador 1366 × 768, celular 390 px e 360 px; claro e escuro) e mede cada tela. Como rodar, o que é medido, as
  exceções e como acrescentar uma ficha: `docs/QA-TELAS.md`. Não entra em `npm test` nem na imagem do servidor.
- **Dados de exemplo maiores** (`scripts/manual-capturas-dados.mjs`): quatro oportunidades no funil, um sinistro e um
  rascunho de fatura do Fleet, para que exista pelo menos um de cada ficha.
- **`ZAPDESK_DEMO=1`** (P-198c): banco novo nasce com a empresa fictícia "Locadora Exemplo Ltda". Sem a variável nada
  muda; banco que já existe nunca é alterado.
- **Nome da empresa** (P-204b): onde aparecia o nome interno "Empresa principal" (ficha de impressão do carro, folha
  de ponto do RH, painel executivo, Lion, lista de empresas da troca de empresa) aparece o nome fantasia do CNPJ
  padrão. Empresa com nome próprio cadastrado continua com o nome dela.

## 2. O que o QA achou e como ficou

Rodada final: 2.086 telas (359 por modo no computador, 342 por modo no celular), nenhuma com problema.

| Achado | Onde | Como ficou |
|---|---|---|
| Link de texto com 32 px de toque ("← Voltar") | Janelas de lançamento, fatura e outras, no celular | Corrigido: 40 px (P-204a) |
| Link sozinho na linha com menos de 40 px | Código da reserva, cliente no funil, item de compra, arquivo do Patrimônio, trilha do Manual | Corrigido: área de toque invisível de 40 × 40 px |
| Botões de setor com 32 px | Ajustes › Equipe | Corrigido (a regra da tabela vencia a da frente 204) |
| Campo espremido a 22 px e texto empurrado para fora da janela | RH (Cargos, Avaliações, Escalas, Férias coletivas, Fechamento), Jurídico (Prazos, Contratos, Novo processo) | Corrigido: a caixa de marcar não ocupa mais a linha inteira e o campo tem largura mínima |
| Janela 8 px mais larga que a tela a 360 px | Contabilidade (e as outras janelas do Financeiro, com 97% da largura) | Corrigido: tela cheia no celular |
| Botões de variável com 21 px | Disparos › Novo disparo | Corrigido: 40 px |
| Data e hora com segundos | Ajustes › Cópia de segurança, Combustível, Cobrança, Orçamento, Contabilidade e relatórios impressos (Balancete, Patrimônio, Compras) | Corrigido: dia, mês, ano, hora e minuto |
| Código interno "em_debito" na coluna Situação | Cadastros LOCAVIA › Pessoas | Corrigido: "Em débito" |
| Texto cortado nas barras do calendário | Frota › Calendário | Fica: a largura da barra é a duração; o texto inteiro está na ficha (exceção registrada) |
| `utm_source`, `utm_medium`, `utm_campaign` | Marketing › Nova campanha | Fica: são os nomes padrão dos parâmetros do link (exceção registrada) |
| Controles com 39 px nas rodadas antigas | 60 controles de 10 módulos, conferidos um a um | Não é defeito: 40 px de leiaute, desenhados com 39,4 px só durante a animação de abrir a janela |

Ficaram como estavam, de propósito: carimbos com segundos em protocolo jurídico, cópia de segurança de arquivos,
exportação CSV e lotes contábeis (são registro de prova, não texto de tela).

O que o QA não mede: contraste de cor e aparelho de verdade (P-205a).

## 3. Manual

As imagens do Funil de clientes e dos Rascunhos do Fleet, que apareciam vazias, foram refeitas com dados; a de
Faturar contrato master foi refeita porque um dos dois contratos de exemplo agora já virou rascunho. As demais imagens
não foram refeitas (P-198b).

## 4. Testes

`test/205-a-empresa.test.js` (nome da empresa e `ZAPDESK_DEMO`) e `test/205-b-telas.test.js` (folha de estilo do
celular, datas sem segundos, situação com nome de tela, presença do roteiro de QA).
