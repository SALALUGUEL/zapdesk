# Backup

> Versão para quem não é técnico (conferir, restaurar e voltar versão): `docs/BACKUP-RECUPERACAO.md`.

## O que é copiado
- **Banco de dados** (conversas, clientes, frota, financeiro, configurações): todo dia a partir das 3h. Ficam 14 cópias no servidor (`data/backups`) e, com o Dropbox conectado, uma por dia do mês na pasta do app. Desde a 159, com a **cifra do banco ligada** por um administrador (Ajustes › Backup › 🔒 Cifra da cópia do banco, depois de baixar as chaves; `POST /api/backup/cifra`, permissão `backup.cifra`, HUMAN_ONLY, auditoria `backup.cifra_ligada`/`backup.cifra_desligada`), vai `zapdesk-dia-DD.db.zde`, **cifrada** com a chave 1 das chaves de recuperação (a mesma dos arquivos). Cifra desligada (padrão) ou sem chave configurada: sobe como antes (`zapdesk-dia-DD.db`, sem cifra), com aviso âmbar no painel, na Central de integrações e no log. As cópias locais em `data/backups` não mudam. Código: `src/backup.js`.
- **Arquivos**: logo depois do banco, sobe para a pasta `/arquivos` do mesmo Dropbox só o que é novo ou mudou. Código: `src/backup-arquivos.js`.
  | Pasta | Conteúdo |
  |---|---|
  | `docs` | documentos dos clientes (LION DOCS) |
  | `portal` | anexos das solicitações e pedidos de acesso do site |
  | `vistorias` | fotos das vistorias |
  | `licitacoes` | certidões e arquivos das licitações |
  | `financeiro` | boletos, notas e recibos |
  | `tarefas` | anexos das tarefas da equipe |
  | `empresas` | documentos societários e licenças das empresas do grupo |
  | `faturamento` | notas fiscais (PDF/XML) registradas no faturamento |
  | `manutencao` | orçamentos, notas e fotos das ordens de serviço de manutenção |
  | `sinistros` | fotos, B.O. e laudos dos sinistros e PDFs das apólices de seguro |
  | `compras` | cotações, notas fiscais (PDF/XML) e anexos de compras e estoque |
  | `rh` | documentos dos colaboradores (ASO, CNH, contratos) e anexos de atestados e afastamentos (RH) |
  | `juridico` | peças, decisões, procurações e comprovantes dos processos (Jurídico) |
  | `portais` | CNH dos motoristas enviadas pelos clientes de frota na Minha conta (Portais, docs/PORTAIS.md) |
  | `media` | fotos, áudios e documentos das conversas do WhatsApp |
  - Por rodada vão até 3.000 arquivos / 1,5 GB / 25 minutos; o resto vai na rodada seguinte. Arquivo acima de 140 MB não sobe (aparece no resumo).
  - Nada é apagado no Dropbox quando some do servidor.
  - A sessão do WhatsApp não entra (reconecta pelo QR Code).

Ajustes › Backup mostra quanto já subiu, quanto falta por pasta e tem **Enviar arquivos agora**.

## Criptografia e chaves de recuperação
A cópia do banco e os arquivos chegam ao Dropbox **cifrados** (AES-256-GCM). O banco vai inteiro cifrado (`.db.zde`, formato `ZDE1`, dado autenticado `backup:banco`). Nos arquivos, o que o sistema já guarda cifrado vai como está, e as mídias das conversas são cifradas antes de subir (`.zde`). A chave **não** vai para o Dropbox.

Em Ajustes › Backup › **Baixar chaves de recuperação** (só administrador; fica registrado no log), baixe o arquivo com as duas chaves e guarde **fora do Dropbox** (gerenciador de senhas ou pen drive no cofre). Sem ele, os arquivos do Dropbox não abrem. Não envie por WhatsApp ou e-mail.

## Restaurar
Roteiro completo para o técnico (cenários, comandos em Docker, tempo, conferência final, erros): **`docs/RESTAURACAO.md`**.
Ferramentas (não importam nada do sistema; rodam com o ZapDesk parado):
- `src/tools/restaurar-banco.mjs <cópia .db.zde ou .db> <destino>` — decifra a cópia nova (ou copia a antiga), monta o
  banco num arquivo provisório, roda `PRAGMA integrity_check` e só então dá o nome final. Nunca sobrescreve; recusa quando
  sobrou `<destino>-wal`/`-shm` de um banco anterior; cópia danificada não deixa nada gravado (213). Mostra tabelas,
  linhas, usuários e clientes.
- `src/tools/restaurar-arquivos.mjs <pasta arquivos> <pasta data>` — copia o que já é cifrado e decifra as mídias
  (`.zde`). Não sobrescreve. Chave em hex ou base64; mostra a identificação da chave; termina com código 1 se algum
  arquivo não abrir (213).
- `src/tools/retrato-banco.mjs <banco> [--json] [--comparar <outro banco ou retrato.json>]` — retrato do banco
  (contagem e soma das colunas de cada tabela + `integrity_check`); compara dois bancos (213).

## Teste automático de restauração (213)
Código: `src/backup-ensaio.js`. Depois de cada `runBackup()` com cópia local (gancho `aoTerminarBackup`) e pela rota
`POST /api/backup/teste-restauracao` (administrador; auditoria `backup.restauracao_testada`):
1. anota o retrato e o SHA-256 da cópia em `data/backups/zapdesk-AAAA-MM-DD.db.retrato.json` (apaga as anotações das
   cópias que saíram na rotação dos 14 dias);
2. restaura a cópia em `data/backups/ensaio-restauracao/` com `restaurar-banco.mjs` em **processo filho** — passando
   pela cifra (`encryptFile(..., 'backup:banco')`, em fluxo) quando a cifra do banco está ligada. Desde a 216 não há
   mais o teto de 1 GB: só uma cópia acima de 60 GB (limite da própria cifra, ver "Limites conhecidos") é restaurada
   sem a cifra — e aí o resultado diz **"a etapa da CIFRA foi pulada"** e a Saúde do sistema fica em **aviso**;
3. tira o retrato do banco restaurado (processo filho), exige `integrity_check = ok`, as tabelas `users`, `settings` e
   `schema_migrations` com linhas e o retrato **igual** ao anotado;
4. apaga a pasta e grava o resultado nos ajustes `backup_teste_restauracao` (último) e
   `backup_teste_restauracao_historico` (30 últimos).
Resultado `ok: true | false | null` (`null` = não deu para testar: sem cópia, sem espaço — precisa de 3× o tamanho do
banco livre —, ou backup em andamento). `GET /api/backup` devolve `teste_restauracao { ultimo, historico, situacao,
rodando }`. A Saúde do sistema (`src/system.js`, `registrarChecagem`) ganha as checagens `restauracao` (erro quando
falha; aviso quando não testado ou há mais de 72 h) e `chave_documentos` (erro quando a identificação da chave do
servidor difere da gravada no banco — ajuste `docs_key_id`, anotado na subida; em bancos anteriores vale o `key_id` do
último documento de cliente). Checagem em erro notifica os administradores, como as demais.

## O que mudou no backup em si (213)
- A cópia do dia é feita em `zapdesk-AAAA-MM-DD.db.fazendo` e só é renomeada depois de conferida: cópia do dia
  danificada não faz mais o backup seguinte falhar ("database disk image is malformed"), backup interrompido não deixa
  a cópia pela metade e ninguém lê um arquivo incompleto.
- Banco acima de 140 MB sobe ao Dropbox **em partes** (`upload_session/start`, `append_v2`, `finish`, pedaços de 48 MB):
  o envio simples do Dropbox recusa mais de 150 MB e o backup passaria a falhar todo dia quando o banco crescesse.
  **Não testado contra o Dropbox de verdade** (só contra o simulado de `test/apoio-dropbox-falso.js`) — pendência P-213a.
- A chave 2 do arquivo de chaves, quando vem da variável `ZAPDESK_SECRET_KEY`, sai como os 64 caracteres que o sistema
  usa de fato (SHA-256 do texto) — é o que se grava em `data/.secret-key`.

## Limites conhecidos
- Perda máxima: 24 horas (backup diário). Não há cópia contínua.
- A cópia local (`data/backups`) fica sem cifra e no mesmo disco do banco: protege de banco estragado, não de perda do
  servidor. Sem Dropbox conectado, os **arquivos** não têm cópia nenhuma.
- Memória (216, P-213e): a cifra, o envio e a restauração do banco trabalham **em fluxo** — leem e gravam um pedaço
  por vez, sem carregar o banco na memória. Medido nesta máquina de desenvolvimento com um banco fictício de 639 MB:
  cifrar usava 2.611 MB de memória e passou a usar 86 MB; restaurar usava 1.961 MB e passou a usar 104 MB. No envio ao
  Dropbox fica na memória um pedaço de 48 MB por vez (o arquivo inteiro quando ele tem até 140 MB, que é o envio simples).
  Durante o envio existe no disco, ao lado da cópia do dia, a cópia cifrada provisória
  (`data/backups/zapdesk-AAAA-MM-DD.db.zde.enviando`, do tamanho do banco), apagada ao terminar — conte com esse espaço.
- O **formato do arquivo `.db.zde` não mudou** (`"ZDE1"` + vetor inicial de 12 bytes + etiqueta de 16 bytes + conteúdo
  cifrado, AES-256-GCM, dado autenticado `backup:banco`): cópia feita antes da 216 abre com a ferramenta nova e cópia
  nova abre com a ferramenta antiga (`test/216-b-cifra-fluxo.test.js`). A etiqueta fica no começo do arquivo: ao cifrar,
  o lugar dela é reservado e preenchido no fim; ao restaurar, o conteúdo decifrado vai para um arquivo provisório que só
  vira o destino depois que a etiqueta confere (cópia alterada ou cortada é recusada e o provisório é apagado).
- Tamanho máximo de uma cópia cifrada: 64 GiB (limite do AES-GCM por arquivo). O teste automático usa 60 GB como teto e
  avisa quando pula a cifra. Banco perto disso precisa de outro desenho de cópia (não é o caso hoje).
- `abrirCopiaBanco(buffer)` (usada só em testes) e a decifra de documentos e fotos continuam em memória: são arquivos
  pequenos, um por vez.
- Cópia **sem cifra** com bytes trocados dentro de uma página pode passar na verificação do SQLite (não há soma de
  verificação por página). A cópia cifrada recusa qualquer alteração. No servidor, a anotação do SHA-256 pega os dois casos.
- Depois de uma restauração, todos os arquivos são reenviados ao Dropbox (a data de gravação muda), no ritmo de 3.000
  por rodada.
