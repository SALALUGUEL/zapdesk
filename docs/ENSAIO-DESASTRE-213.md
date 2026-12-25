# Ensaio de desastre (frente 213) — a cópia de segurança restaura?

**Resposta: sim.** Uma base viva fictícia foi copiada pelo caminho do administrador (botão, API e rotina das 3h), o
ambiente foi destruído (pasta de dados nova e vazia) e tudo foi restaurado com as ferramentas e o roteiro de
`docs/RESTAURACAO.md`. Na última execução, **33 conferências, todas fecham**. O ensaio também achou defeitos — estão
na seção 4, todos corrigidos com teste.

Tudo rodou **local**, com dados fictícios e o Dropbox **simulado** numa pasta (`test/apoio-dropbox-falso.js`). O que
isso deixa de fora está na seção 6.

## 1. Como repetir

```bash
node scripts/ensaio-mes.mjs --manter --parte2          # monta a base viva (mostra a pasta no fim)
node scripts/ensaio-desastre.mjs --base=<pasta> --grande=400 --relatorio=ensaio.md
```
Opções: `--sem-rotina` (pula a espera de ~15 min da rotina agendada), `--grande=0` (pula a base de 400 MB),
`--manter` (não apaga as pastas). Leva cerca de 25 minutos completo e 2 minutos com `--sem-rotina --grande=0`.

O roteiro: (1) copia a base e acrescenta, pela API, anexos de tarefa (PDF e PNG), mídia de conversa, documento de
cliente, fotos de vistoria, documento no SAL DOCS, credencial cifrada e 2FA por aplicativo num usuário; (2) faz os
backups; (3) restaura em pasta vazia, sem cifra e com cifra; (4) religa o sistema na pasta restaurada e confere;
(5) tenta restaurar cópias ruins; (6) tira cópias com o sistema gravando; (7) rotação; (8) base grande.

## 2. Invariantes

| # | Conta | Fecha? | Correção feita na 213 |
|---|---|---|---|
| A-1 | Backup pelo botão (`POST /api/backup/run`) com o sistema no ar; "Baixar cópia agora" devolve o banco | sim | — |
| A-3/A-6 | Backup sem cifra (`zapdesk-dia-DD.db`) e com cifra (`.db.zde`) chegam ao Dropbox simulado, com os 8 arquivos | sim | — |
| A-4 | Teste automático de restauração roda depois de cada backup (521 tabelas iguais) | sim | **novo** (`src/backup-ensaio.js`) |
| A-7 | Rotina agendada: às 3h (Cuiabá) o backup roda sozinho, sobe ao Dropbox e o teste vem atrás | sim | — |
| R-1 | As duas ferramentas de restauração terminam sem erro (sem e com cifra) | sim | — |
| R-2 | **Contagem e soma de TODAS as tabelas** (521) iguais às do instante do backup; verificação do SQLite ok; nenhuma chave estrangeira quebrada | sim | ferramenta nova `src/tools/retrato-banco.mjs` |
| R-3 | Todos os arquivos (anexos, fotos, PDFs, mídia) presentes e com o **mesmo hash** | sim | — |
| L-1 | Login: mesma senha entra, senha errada não; usuário com 2FA só entra com o código do **mesmo aplicativo** | sim | — |
| L-2 | Sessões antigas: quem estava logado na hora do backup **continua logado** | sim (documentado) | roteiro explica como encerrar |
| S-1 | Credenciais cifradas (cofre e as antigas) abrem com a chave certa e têm o mesmo valor | sim | chave 2 do arquivo de chaves saía errada quando vinha da variável (corrigido) |
| S-4 | Com a chave **errada**: 3 de 3 credenciais ilegíveis, 2FA recusa o código, e a Saúde do sistema mostra **erro** | sim | **novo**: checagem "Chave dos documentos" (antes o sistema ligava calado) |
| N-1 | 10 relatórios (diretoria, indicadores, balancete, DRE, rentabilidade, numeração, caixa, recorrentes) iguais campo a campo | sim | — |
| N-2 | Integridade: os mesmos 2 apontamentos de antes, nenhum novo | sim | — |
| N-3 | Numeração continua de onde parou (faturamento, SAL DOCS, tarefas) | sim | — (ver seção 5, número repetido) |
| P-1 | O que foi lançado depois do backup **se perde** | sim (documentado) | perda máxima escrita nos documentos |
| F-1 | Anexo cifrado abre pela tela e é byte a byte o enviado | sim | — |
| S-2/S-3 | Saúde do sistema sem erro depois de restaurar; o primeiro backup no servidor novo sobe ao Dropbox sem refazer a conexão | sim | — |
| X-1 | Cópia truncada, com byte trocado, com chave errada, sem chave, com páginas sobrescritas ou que não é cópia: **recusada** com mensagem clara, **nada gravado** | sim | antes a cópia sem cifra truncada era "restaurada" e deixava um banco quebrado no destino |
| X-2 | Restaurar por cima: **recusa** (banco existente intacto); recusa também com sobra de `-wal` | sim | recusa da sobra de `-wal` é nova |
| X-3 | Arquivos com a chave errada: comando termina com erro | sim | antes terminava com código 0 |
| U-1 | Backup **durante o uso**: 2.857 lançamentos contábeis por 4 sessões em paralelo, 6 cópias tiradas no meio (152 a 2.542 lançamentos cada); em todas, lançamento + 2 partidas + auditoria inteiros, débito = crédito | sim | — |
| T-1 | Rotação: ficam as 14 cópias mais novas; anotações das que saíram são apagadas | sim | — |
| T-2 | Dropbox: uma cópia por dia do mês (28 a 31 dias) | sim | — |
| G-1 | Base de 410 MB: sobe ao Dropbox **em partes** e restaura igual (862.831 linhas) | sim | antes o envio falharia todo dia acima de 150 MB |

## 3. Tempos e perda máxima

| O quê | Base do ensaio (6,5 MB, 3.500 linhas) | Base grande (410 MB, 860 mil linhas) |
|---|---|---|
| Backup completo (cópia + conferência + cifra + envio ao Dropbox simulado) | 0,07 a 0,2 s | 3,4 s |
| Teste automático de restauração | 0,2 a 0,4 s | 7,5 s |
| Restaurar o banco com a ferramenta | 0,1 s | 2,2 s |
| Restaurar os arquivos (8 arquivos) | 0,05 s | — |

São tempos de máquina, com o Dropbox simulado no próprio disco. Numa restauração de verdade o que demora é montar o
servidor e baixar/subir os arquivos: por isso o roteiro estima **10 a 20 minutos** (banco estragado) e **1 a 2
horas** (servidor perdido).

**Perda máxima: 24 horas.** O backup é diário, a partir das 3h (Cuiabá). Um desastre às 2h59 perde quase um dia
inteiro de lançamentos. O alerta de "backup velho" na Saúde do sistema só dispara com 36 horas.

## 4. Defeitos achados e corrigidos (com teste em `test/213-*.test.js`)

1. **Cópia sem cifra truncada era aceita.** `restaurar-banco.mjs` copiava o arquivo e dizia "restaurado"; o banco
   quebrado ficava no destino. Agora monta num arquivo provisório, roda a verificação do SQLite e só então dá o nome
   final; em erro, apaga.
2. **Arquivos com a chave errada terminavam "com sucesso"** (código 0, só um número de erros no meio do texto). Agora
   termina com erro e mensagem clara; mostra a identificação da chave usada; aceita a chave em hex ou base64.
3. **Chave 2 errada no arquivo de chaves** quando vinha da variável `ZAPDESK_SECRET_KEY`: o arquivo trazia o texto da
   variável, não os 64 caracteres que o sistema usa. Quem gravasse aquilo em `data/.secret-key` perdia as credenciais
   antigas.
4. **Servidor religado com a chave errada não avisava nada.** Agora a identificação da chave fica gravada no banco e a
   Saúde do sistema mostra "Chave dos documentos" em vermelho.
5. **Ninguém testava se a cópia restaura.** Novo teste automático depois de cada backup, botão "Testar restauração
   agora", linha na tela de Backup, checagem na Saúde do sistema e notificação aos administradores quando falha.
6. **Banco acima de 150 MB não subiria ao Dropbox** (limite do envio simples). Agora sobe em partes.
7. **Cópia do dia danificada travava os backups seguintes do mesmo dia** ("database disk image is malformed"), e um
   backup interrompido deixava a cópia do dia pela metade. Agora a cópia é feita num arquivo provisório e só troca a do
   dia depois de conferida.
8. **Documentação:** o roteiro antigo mandava rodar `node src/tools/...` direto, mas em produção o sistema roda em
   Docker (o servidor não tem `node`); não dizia para parar o atualizador automático, nem como escolher a cópia certa
   no Dropbox, nem o que fazer com as chaves antes de ligar. `docs/RESTAURACAO.md` é o roteiro novo.

## 5. O que o dono precisa saber (não é defeito; é como funciona)

- **Sem o arquivo de chaves não há restauração completa** (pendências P-14 e P-50).
- **Número repetido depois de restaurar:** o que foi emitido depois do backup se perde e o número é reutilizado. No
  ensaio, a tarefa nº 8 perdida e a tarefa nova nº 8 são coisas diferentes. Vale para faturas e contratos.
- **Sessões voltam junto:** quem estava logado na hora do backup continua logado.
- **Depois de restaurar, todos os arquivos são reenviados** ao Dropbox, 3.000 por dia.
- **Cópia local sem Dropbox** protege só de banco estragado: fica no mesmo disco e não inclui os arquivos.
- **Ao ligar a cifra**, a cópia sem cifra do mesmo dia do mês continua no Dropbox até ser apagada à mão.
- O banco restaurado pode citar um arquivo que ainda não tinha subido (o envio de arquivos tem teto por rodada): esse
  arquivo aparece como ausente.

## 6. O que NÃO foi testado

- **Dropbox de verdade** (conta, limites, lentidão, queda no meio) — em especial o **envio em partes**, que só rodou
  contra o simulado.
- **Docker e servidor de verdade:** os comandos `docker compose …` do roteiro foram conferidos contra o
  `docker-compose.yml` e o `Dockerfile`, mas não executados (a máquina do ensaio não tem Docker em execução). O ensaio
  rodou as mesmas ferramentas direto com `node`.
- **Base de produção:** o ensaio usou base fictícia de 6,5 MB e uma engordada a 410 MB com mensagens fictícias.
- **WhatsApp:** a sessão não entra no backup por decisão de projeto; reconectar pelo QR Code não foi ensaiado.
- **Download da pasta `arquivos` pelo site do Dropbox** (zip grande) e cópia para o servidor.
- **Falta de energia no meio do backup** (processo morto à força): coberto só pelo desenho (arquivo provisório).

## 7. Sobre a rede no ensaio

Os servidores do ensaio rodam com o `fetch` vigiado (`scripts/ensaio-desastre-rede.mjs`): chamadas ao Dropbox vão para
a pasta simulada; qualquer outra para fora é bloqueada e anotada (na última execução: só a consulta de versão da
biblioteca do WhatsApp, bloqueada). Na **primeira** execução, antes dessa vigia existir, um servidor de ensaio com
credenciais fictícias do Dropbox chamou o endereço de autenticação do Dropbox de verdade e recebeu "credencial
inválida". Nenhum dado saiu (só a credencial fictícia). A vigia cobre o `fetch`; a conexão do WhatsApp dos servidores
de ensaio não passa por ela (não há sessão: ela não conecta).

## Frente 231 — a T-1 em qualquer data (25/12/2026)

A conferência T-1 (retenção das 14 cópias) passou a falhar sem defeito nenhum na plataforma: dependia do dia em que o
ensaio roda. As 20 cópias fictícias tinham datas fixas (novembro/2026) e a conferência esperava que a cópia "de hoje"
fosse a mais nova da pasta — mas a pasta já traz as cópias que o próprio ensaio faz com o relógio simulado (03/02/2027
e, pela rotina agendada, 04/02/2027). O roteiro mudou (`scripts/ensaio-desastre-interno.mjs`, comando `rotacao`, e a
conferência em `scripts/ensaio-desastre.mjs`); a plataforma não:

- as 20 cópias fictícias são os 20 dias seguidos **anteriores à cópia mais antiga da pasta** (ou a hoje, pelo mesmo
  relógio e fuso do backup, o que for mais antigo);
- a conferência exige: ficaram 14; são exatamente as **14 de data mais nova** entre as que existiam, as fictícias e a
  cópia que o backup acabou de fazer; a cópia de agora está entre elas; o backup local foi feito; as anotações das que
  saíram foram apagadas.

Resultado de `node scripts/ensaio-desastre.mjs --base=<pasta> --grande=400` sobre a base do ensaio do mês
(`ensaio-mes.mjs --parte2 --manter`): **33 conferências, 0 que não fecham, 0 achados.** A T-1: 2 cópias na pasta + 20
fictícias + o backup de agora (03/02/2027) → ficaram 14, de 22/01/2027 a 04/02/2027 (12 fictícias, as mais novas).

`test/231-c-rotacao.test.js` roda a mesma etapa com o relógio em cinco datas e situações da pasta (vazia, hoje;
novembro/2026 com cópias desses dias; 03/02/2027 com cópia datada do dia seguinte; virada de ano com 14 cópias já na
pasta; 29 de fevereiro perto da meia-noite) — fecha em todas.
