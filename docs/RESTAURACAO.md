# Restauração — como trazer o sistema de volta a partir do backup

Roteiro para um técnico que **nunca viu o sistema**. Siga na ordem, sem pular passo. Foi ensaiado de ponta a ponta na
frente 213 (base fictícia, pasta de dados vazia, só este roteiro): o resultado está em `docs/ENSAIO-DESASTRE-213.md`.

> **Antes de tudo:** restaurar mexe no servidor. **Só faça com autorização expressa do dono**, e anote quem autorizou.
> Como o backup funciona e como conferir se está rodando: `docs/BACKUP-RECUPERACAO.md`.

## Resumo em uma tela

| Pergunta | Resposta |
|---|---|
| Quanto se perde? | **Até 24 horas.** O backup é diário (a partir das 3h, hora de Cuiabá). Volta-se ao estado da última cópia; o que foi lançado depois dela precisa ser relançado. |
| Quanto demora? | **Cenário A** (banco estragado, servidor inteiro): **10 a 20 minutos**. **Cenário B** (servidor perdido): **1 a 2 horas**, quase tudo instalação do servidor e baixar/subir os arquivos. A restauração do banco em si leva segundos (banco de 400 MB: cerca de 10 segundos). |
| O que é preciso ter? | (1) acesso ao **Dropbox** do backup; (2) o arquivo de **chaves de recuperação** (`zapdesk-sal-chaves-de-recuperacao.txt`, guardado pelo dono fora do Dropbox); (3) acesso ao servidor (terminal). |
| O que NÃO volta? | A conexão do WhatsApp (refaz pelo QR Code) e o que foi lançado depois do backup. |
| Sem o arquivo de chaves dá para restaurar? | A cópia cifrada do banco (`.db.zde`) e os arquivos **não abrem**. Só a cópia antiga sem cifra do banco (`.db`) abre — e mesmo assim documentos, fotos, o código do aplicativo de duas etapas e as credenciais guardadas ficam ilegíveis. **Sem as chaves não há restauração completa.** |

## Qual é o seu cenário?

- **Cenário A — o servidor está inteiro, mas o banco estragou** (sistema não sobe, erro de banco, dado apagado por engano
  em massa): use a cópia que está **no próprio servidor** (`data/backups`, últimos 14 dias). Os arquivos (fotos,
  documentos) continuam no lugar. Vá para **"Cenário A"**.
- **Cenário B — o servidor foi perdido** (disco queimou, VPS apagada, troca de servidor): use a cópia do **Dropbox**.
  Vá para **"Cenário B"**.

Em produção o sistema roda em Docker, na pasta `/opt/zapdesk` do servidor, e os dados ficam em `/opt/zapdesk/data`
(dentro do sistema essa pasta se chama `/app/data`). Os comandos abaixo são para esse caso. Se o sistema roda sem Docker
(máquina de desenvolvimento), use os mesmos comandos **sem** o trecho `docker compose run --rm ... zapdesk` e com
`data/` no lugar de `/app/data/`.

---

## Cenário A — banco estragado, servidor inteiro (10 a 20 minutos)

1. **Entre no servidor** e vá para a pasta do sistema:
   ```bash
   cd /opt/zapdesk
   ```
2. **Pare o sistema e o atualizador** (o atualizador religaria o sistema no meio do serviço):
   ```bash
   docker compose stop zapdesk updater
   ```
3. **Veja as cópias que existem** e escolha a mais nova que seja de **antes** do problema:
   ```bash
   ls -l data/backups/
   ```
   Os arquivos se chamam `zapdesk-AAAA-MM-DD.db` (um por dia). Anote o nome escolhido.
4. **Guarde o banco estragado** (nunca apague): os três arquivos, se existirem.
   ```bash
   mkdir -p data/banco-antigo
   mv data/zapdesk.db data/banco-antigo/
   mv data/zapdesk.db-wal data/zapdesk.db-shm data/banco-antigo/ 2>/dev/null
   ```
5. **Restaure** (troque a data pelo nome anotado no passo 3):
   ```bash
   docker compose run --rm zapdesk node src/tools/restaurar-banco.mjs /app/data/backups/zapdesk-AAAA-MM-DD.db /app/data/zapdesk.db
   ```
   Tem de aparecer: **`Banco restaurado em /app/data/zapdesk.db (cópia antiga, sem cifra; … verificação ok; N tabelas, N
   linhas, N usuários, N clientes).`** ("cópia antiga, sem cifra" é o normal para a cópia do próprio servidor.)
   - Se aparecer `Erro: …`, **nada foi gravado**. Leia a tabela "Se der erro", no fim.
6. **Ligue o sistema e o atualizador**:
   ```bash
   docker compose up -d
   ```
7. Faça a **conferência final** (seção "O que conferir no fim").

Neste cenário as chaves não mudam: não é preciso o arquivo de chaves nem o Dropbox.

---

## Cenário B — servidor perdido (1 a 2 horas)

### B1. Separe o que vai usar (10 minutos, no seu computador)

1. Abra o **Dropbox** do backup e entre na pasta **Aplicativos › ZapDesk Backup SAL** (o nome do app do backup).
2. **Escolha a cópia do banco.** Os arquivos se chamam `zapdesk-dia-DD.db.zde` (DD = dia do mês; `.zde` = cifrada).
   - Ordene pela coluna **Modificado** e pegue a **mais recente**. Não escolha pelo número: `dia-28` pode ser do mês
     passado.
   - Se existirem `zapdesk-dia-DD.db.zde` **e** `zapdesk-dia-DD.db` do mesmo dia, use a de data **Modificado** mais
     nova (a `.db` sem cifra é de antes de a cifra ser ligada).
3. **Baixe** essa cópia do banco e a pasta **`arquivos`** inteira (o site do Dropbox entrega a pasta num `.zip`:
   descompacte; se a pasta for grande demais para o site baixar, use o aplicativo do Dropbox no computador).
4. Peça ao dono o **arquivo de chaves de recuperação** e abra-o. Você vai usar:
   - a linha `DOCS_ENCRYPTION_KEY=` → **chave 1** (os 64 caracteres depois do `=`);
   - a linha `ZAPDESK_SECRET_KEY_HEX=` → **chave 2** (os 64 caracteres depois do `=`). Se no lugar dela estiver escrito
     "(não encontrada)", não existe chave 2: pule os trechos que falam dela.
   - a palavra **identificação** da chave 1 (12 caracteres): serve para conferir no passo B3.4.

### B2. Prepare o servidor novo, SEM ligar o sistema (20 a 40 minutos)

1. Instale o Docker, baixe o sistema e crie o arquivo `.env`, como no `README.md` (seção "Instalação num servidor (VPS)"), **mas não rode
   `docker compose up`**. Em vez disso, só monte o sistema:
   ```bash
   cd /opt/zapdesk
   docker compose build zapdesk
   ```
   (Leva de 10 a 25 minutos: os testes automáticos rodam na montagem.)
   - **Por que não ligar ainda:** na primeira vez que liga, o sistema cria um banco vazio e uma chave nova. A
     restauração precisa encontrar a pasta de dados **vazia**.
   - Se alguém já ligou: `docker compose stop zapdesk updater` e `mv data data-criado-por-engano`.
2. Crie a pasta de dados e, dentro dela, uma pasta para o que foi baixado:
   ```bash
   mkdir -p data/restauracao
   ```
3. **Copie** para `/opt/zapdesk/data/restauracao/` (por `scp`, SFTP ou o painel da hospedagem) a cópia do banco e a
   pasta `arquivos`. Deve ficar assim:
   ```
   data/restauracao/zapdesk-dia-DD.db.zde
   data/restauracao/arquivos/docs/…   data/restauracao/arquivos/media/…   (e as outras pastas)
   ```

### B3. Restaure (5 a 15 minutos; depende da quantidade de arquivos)

Nos comandos, troque `CHAVE1` pelos 64 caracteres da chave 1 e `DD` pelo dia da cópia.

1. **Banco:**
   ```bash
   docker compose run --rm -e DOCS_ENCRYPTION_KEY=CHAVE1 zapdesk node src/tools/restaurar-banco.mjs /app/data/restauracao/zapdesk-dia-DD.db.zde /app/data/zapdesk.db
   ```
   Tem de aparecer: **`Banco restaurado em /app/data/zapdesk.db (cópia cifrada, decifrada com a chave; … verificação ok;
   N tabelas, N linhas, N usuários, N clientes).`** Confira se o número de usuários e de clientes faz sentido.
2. **Arquivos:**
   ```bash
   docker compose run --rm -e DOCS_ENCRYPTION_KEY=CHAVE1 zapdesk node src/tools/restaurar-arquivos.mjs /app/data/restauracao/arquivos /app/data
   ```
   Tem de aparecer algo como `{ copiados: 1200, decifrados: 340, ja_existiam: 0, erros: 0 }` — **`erros: 0`** — e a
   linha `Chave usada: identificação …`.
3. **Grave as chaves** (só os 64 caracteres, sem o nome antes do `=`, sem espaço e sem aspas):
   ```bash
   printf '%s' 'CHAVE1' > data/docs.key
   printf '%s' 'CHAVE2' > data/.secret-key
   chmod 600 data/docs.key data/.secret-key
   ```
4. **Confira a identificação:** a "identificação" mostrada no passo 2 tem de ser **igual** à escrita no arquivo de
   chaves. Se for diferente, você copiou a chave errada: refaça os passos 1 a 3 com a chave certa (apague antes
   `data/zapdesk.db` e as pastas criadas no passo 2 — é uma pasta nova, não há nada de valor nela).
5. **Ligue o sistema:**
   ```bash
   docker compose up -d
   ```
6. Espere 2 minutos e faça a **conferência final** (abaixo).
7. Depois de tudo conferido, apague o que foi baixado: `rm -rf data/restauracao`.

---

## O que conferir no fim (10 minutos, pela tela)

Entre no endereço do sistema com um usuário **administrador**.

| # | O que fazer | O que tem de acontecer |
|---|---|---|
| 1 | Entrar com usuário e senha de sempre | Entra. As senhas são as mesmas de antes. Quem usa verificação em duas etapas usa o **mesmo aplicativo** de antes. |
| 2 | **⚙️ Ajustes › 🩺 Sistema** | **Banco de dados** verde. **Chave dos documentos** verde ("a mesma do banco"). Se estiver **vermelha**, pare: a chave gravada não é a certa (volte ao passo B3.3). WhatsApp amarelo/vermelho é esperado (passo 6). |
| 3 | Abrir um cliente que tenha documento e clicar para ver | O documento abre. |
| 4 | Abrir uma vistoria com fotos e uma conversa com imagem | As fotos aparecem. |
| 5 | **🔌 Integrações** | Dropbox, gateway de pagamento e e-mail aparecem configurados, sem "ilegível". Se algum aparecer "não configurado", digite a credencial de novo na tela dele. |
| 6 | **⚙️ Ajustes › 📱 WhatsApp** | Reconecte lendo o QR Code (a sessão do WhatsApp não vai no backup). |
| 7 | **⚙️ Ajustes › 💾 Backup** › **Fazer backup agora** e depois **Testar restauração agora** | Aparece ✅ no backup e ✅ no teste de restauração. |
| 8 | Abrir o Financeiro e um relatório do mês passado | Os números são os de antes (mês fechado não muda). |
| 9 | Avisar a equipe | Tudo o que foi lançado **depois** do dia e hora da cópia restaurada precisa ser relançado. |
| 10 | Registrar | Anote em `sal/auditorias/` a data, a cópia usada, quem autorizou e quem fez. |

Conferência extra para o técnico (opcional, 1 minuto): compare o banco restaurado com a cópia de onde ele veio.
```bash
docker compose run --rm zapdesk node src/tools/retrato-banco.mjs /app/data/zapdesk.db
```
Mostra quantas tabelas e linhas o banco tem e se passou na verificação. Faça isso **antes** de ligar o sistema, se
quiser comparar com o número mostrado pelo `restaurar-banco` (depois de ligado, o banco já recebe registros novos).

## O que você precisa saber sobre o depois

- **Sessões abertas:** quem estava logado na hora do backup **continua logado** depois da restauração (a sessão está
  no banco). Se a restauração foi por suspeita de invasão, encerre as sessões: um administrador troca a senha de cada
  pessoa em **⚙️ Ajustes › Usuários** (trocar a senha de outra pessoa encerra as sessões abertas dela) e troca a
  própria no menu do perfil.
- **Verificação em duas etapas:** continua valendo, com o mesmo aplicativo. Ela depende da **chave 1**: com a chave
  errada o código do aplicativo é recusado (os códigos de recuperação de cada pessoa continuam funcionando).
- **Numeração:** faturas, contratos e documentos continuam do número em que a cópia parou. Atenção: se depois da cópia
  alguém emitiu a fatura nº 120 e ela se perdeu, a próxima emitida depois da restauração será de novo a nº 120 —
  outro documento com o mesmo número. Confira com o financeiro o que já tinha saído para cliente.
- **Dropbox:** a conexão volta junto com o banco; não é preciso conectar de novo. Nos dias seguintes o sistema
  **reenvia todos os arquivos** ao Dropbox (até 3.000 por dia), porque eles foram gravados de novo no servidor. É
  normal a coluna "Falta enviar" começar cheia e ir baixando.
- **Cópia sem cifra × cifrada:** a cópia cifrada (`.db.zde`) recusa qualquer arquivo danificado ou incompleto. A cópia
  sem cifra (`.db`) só acusa dano que quebre a estrutura do banco. Por isso a cifra do banco deve ficar **ligada**
  (`docs/BACKUP-RECUPERACAO.md`, seção 1.6).

## Se der erro

| O que aparece | O que quer dizer | O que fazer |
|---|---|---|
| `Erro: o destino já existe (…zapdesk.db)` | Já há um banco na pasta. A ferramenta **nunca** grava por cima. | Guarde o banco existente em outra pasta (Cenário A, passo 4) e rode de novo. |
| `Erro: sobrou um arquivo do banco anterior (…-wal)` | Ficou um arquivo auxiliar do banco antigo. | Mova `zapdesk.db-wal` e `zapdesk.db-shm` junto com o banco antigo e rode de novo. |
| `Erro: não foi possível decifrar: a chave não é a deste backup ou o arquivo está danificado` | Chave 1 errada **ou** a cópia baixou incompleta. | Confira os 64 caracteres da chave 1. Se a chave está certa, baixe a cópia de novo; se repetir, use a cópia do dia anterior. |
| `Erro: esta cópia é cifrada: informe DOCS_ENCRYPTION_KEY` | Faltou o `-e DOCS_ENCRYPTION_KEY=…` no comando. | Rode de novo com a chave 1. |
| `Erro: o banco restaurado não passou na verificação` ou `não abre` | A cópia está danificada ou incompleta. | Use a cópia de outro dia. Nada foi gravado. |
| `Erro: N arquivo(s) não abriram` (arquivos) | Chave 1 errada, ou arquivos baixados incompletos. | Confira a chave e rode de novo: o que já foi copiado não é repetido. |
| Sistema liga, mas **Chave dos documentos** fica vermelha | `data/docs.key` não tem a chave 1 (ou tem a linha inteira com `DOCS_ENCRYPTION_KEY=` na frente). | `docker compose stop zapdesk updater`, grave de novo só os 64 caracteres (passo B3.3), `docker compose up -d`. |
| Sistema não liga | Veja o motivo: `docker compose logs --tail 50 zapdesk`. | Mande a mensagem ao desenvolvimento. O banco restaurado não é alterado por isso. |

## Prevenção (para não depender da sorte)

- **⚙️ Ajustes › 💾 Backup** mostra a linha **Teste de restauração**: depois de cada backup o sistema restaura a cópia
  numa pasta de teste, confere todas as tabelas e apaga a pasta. Se falhar, ou se o backup ficar velho, aparece em
  vermelho/amarelo em **🩺 Sistema** e os administradores recebem notificação.
- O dono guarda o **arquivo de chaves de recuperação fora do Dropbox** (pendências P-14 e P-50) e liga a **cifra do
  banco**.
- Uma vez por semestre, vale repetir este roteiro num servidor de teste (30 minutos) para garantir que as chaves
  guardadas são as certas.
