# Backup, recuperação e volta de versão — Plataforma SAL

Para o dono e para o administrador. Explica, sem termos técnicos, **o que é copiado**, **como conferir que o backup
está rodando**, **como restaurar** se algo der errado e **como voltar para a versão anterior** do sistema.

> **Importante:** qualquer mudança **no servidor** (copiar arquivos para ele, trocar variáveis, reiniciar, restaurar
> o banco) **só com autorização expressa do dono**. Este documento descreve o caminho; quem executa no servidor é a
> pessoa que o dono autorizar. Nada aqui manda mexer no servidor por conta própria.
>
> O detalhe técnico do backup está em `docs/BACKUP.md` (código em `src/backup.js` e `src/backup-arquivos.js`).

---

## 1. Como o backup funciona

### 1.1 O banco de dados (conversas, clientes, frota, financeiro, configurações)
- **Todo dia, a partir das 3h** (horário de Cuiabá), o sistema faz uma cópia do banco.
- Ficam **as cópias dos últimos 14 dias no próprio servidor**.
- Com o **Dropbox conectado**, vai também uma cópia para o Dropbox, na pasta **Aplicativos › (nome do app do
  backup)**, com um arquivo por dia do mês: `zapdesk-dia-01.db.zde`, `zapdesk-dia-02.db.zde`… (o do mesmo dia do mês
  seguinte substitui o anterior; ou seja, ficam cerca de 30 dias no Dropbox).
- Desde a frente 159, essa cópia do banco pode ir **cifrada** com a **mesma chave dos arquivos** (chave 1 das chaves de
  recuperação, seção 1.4). A cifra **começa desligada** e só um **administrador** a liga, depois de baixar e guardar as
  chaves (seção 1.6). Motivo: se a cifra ligasse sozinha e o servidor se perdesse antes de alguém guardar a chave 1, a
  cópia do Dropbox não abriria mais.
- **Cifra desligada (padrão):** a cópia sobe sem cifra, como antes (`zapdesk-dia-DD.db`), e aparece o aviso âmbar
  **"Cópia do banco sem cifra: baixe as chaves de recuperação e ligue a cifra em Ajustes › Backup"** em **⚙️ › Backup**
  e na linha do Dropbox da **🔌 Central de integrações**.
- As cópias enviadas **antes** da 159 se chamam `zapdesk-dia-DD.db` (sem cifra). Elas **continuam no Dropbox** (o
  sistema não apaga nada lá) e ainda podem ser restauradas. Depois de conferir que os `.db.zde` estão chegando, o dono
  pode decidir apagá-las à mão no Dropbox.
- Se a cifra estiver ligada mas o servidor **não tiver a chave configurada**, a cópia do banco sobe **sem cifra**, como
  antes (o backup não para), e aparece o aviso **"⚠️ Cópia do banco enviada sem cifra: configure a chave…"** em **⚙️ › Backup**, na linha do
  Dropbox da **🔌 Central de integrações** e no log. Nesse caso, avise o desenvolvimento.
- As 14 cópias **no próprio servidor** não mudaram (ficam sem cifra, dentro do servidor).

### 1.2 Os arquivos (fotos, documentos, anexos, boletos, mídias das conversas)
- Logo depois do banco, sobe para a pasta **/arquivos** do mesmo Dropbox **só o que é novo ou mudou**.
- Pastas copiadas: documentos dos clientes, anexos do site, fotos das vistorias, licitações, financeiro, tarefas,
  empresas, faturamento, manutenção, sinistros, compras, RH, jurídico, portais e as mídias do WhatsApp.
- Por rodada vão até 3.000 arquivos / 1,5 GB / 25 minutos; o resto vai na rodada seguinte. Arquivo acima de 140 MB
  não sobe (aparece no resumo).
- **Nada é apagado no Dropbox** quando some do servidor.
- A sessão do WhatsApp **não** entra no backup (numa restauração, reconecta-se pelo QR Code).

### 1.3 O banco e os arquivos chegam cifrados
- A cópia do banco (`.db.zde`, desde a 159, **com a cifra ligada**, seção 1.6) e os arquivos vão para o Dropbox **cifrados** (AES-256-GCM). Quem abrir o
  Dropbox sem a chave **não consegue ler** os dados. Exceções: enquanto a cifra do banco estiver desligada, as cópias do banco
  anteriores à 159 (`zapdesk-dia-DD.db`) e o caso sem chave configurada (seção 1.1, sempre com aviso na tela).
- A chave **não vai para o Dropbox**. Ela fica no servidor e no arquivo de **chaves de recuperação** (seção 1.4).

### 1.4 As chaves de recuperação (muito importante)
Sem elas, a cópia do banco e os arquivos do Dropbox **não abrem** numa restauração, e as credenciais guardadas no cofre (chave do Claude,
senha do SMTP, segredos do canal oficial) precisariam ser digitadas de novo.

**Como baixar (só administrador; fica registrado na auditoria):**
1. Clique em **⚙️** › aba **Backup**.
2. Desça até **🔑 Chaves de recuperação** (aparece com o Dropbox conectado).
3. Clique em **🔑 Baixar chaves de recuperação**. Baixa o arquivo `zapdesk-sal-chaves-de-recuperacao.txt`, com duas
   chaves:
   - **1) Chave dos documentos** — abre documentos, fotos, anexos, boletos, as mídias da pasta /arquivos e a cópia
     do banco (`zapdesk-dia-DD.db.zde`);
   - **2) Chave dos segredos do painel** — credenciais do WhatsApp oficial guardadas no banco.
4. **Guarde fora do Dropbox**: gerenciador de senhas ou pen drive no cofre. **Nunca** mande por WhatsApp ou e-mail.
5. Baixe de novo se o arquivo for perdido (as chaves são as mesmas enquanto o servidor não mudar).

Pendências abertas: **P-14** (baixar e guardar as chaves) e **P-50** (guardar junto a chave dos documentos do
servidor). Quem resolve: o dono.

### 1.5 Ligar o Dropbox do backup (uma vez)
1. **⚙️ › Backup › Cópia no Dropbox**.
2. Siga os passos da própria tela:
   1. entre em **dropbox.com/developers/apps** e clique em **Create app**;
   2. escolha **Scoped access › App folder**, dê o nome **ZapDesk Backup SAL** e crie;
   3. na aba **Permissions**, marque **files.metadata.read**, **files.content.read** e **files.content.write** e
      clique em **Submit**;
   4. na aba **Settings**, copie a **App key**.
3. Cole a App key e clique em **Conectar**.
4. Na página do Dropbox que abrir, clique em **Continuar › Permitir**, copie o código e cole em **Código do
   Dropbox** › **Concluir**.
5. Deve aparecer **"✅ Conectado"**.

### 1.6 Ligar a cifra da cópia do banco (uma vez, só administrador)
Faça só **depois** de guardar as chaves de recuperação (pendência P-14).
1. Clique em **⚙️** › aba **Backup** (o Dropbox precisa estar conectado).
2. Em **🔑 Chaves de recuperação**, clique em **🔑 Baixar chaves de recuperação** › **Baixar**.
3. Guarde o arquivo **fora do Dropbox** (gerenciador de senhas ou pen drive no cofre) e confira que ele abre e mostra a
   linha `DOCS_ENCRYPTION_KEY=`.
4. Logo abaixo, em **🔒 Cifra da cópia do banco**, marque **"Já baixei e guardei as chaves de recuperação fora do
   Dropbox — cifrar a cópia do banco"**.
5. Clique em **🔒 Ligar a cifra do banco**. Deve aparecer **"🔒 Ligada por (seu nome) em (data)"**.
6. A cifra vale **a partir do próximo backup**. Para conferir na hora: **Fazer backup agora** e veja no Dropbox o arquivo
   `zapdesk-dia-DD.db.zde` do dia.
- O sistema **recusa** ligar se as chaves nunca foram baixadas, e só administrador consegue (o Lion não consegue).
- **Desligar:** mesmo lugar, **Desligar a cifra do banco** › confirmar. A cópia volta a subir sem cifra.
- Ligar e desligar ficam registrados na auditoria (`backup.cifra_ligada`, `backup.cifra_desligada`).

---

## 2. Como conferir que o backup está rodando

### 2.1 Pela tela de Backup (recomendado, 1 vez por semana)
1. **⚙️ › Backup**.
2. Leia a linha **"Último backup"**: data e hora de hoje (ou de ontem, se ainda não passou das 3h), **cópia no
   servidor ✅** e **Dropbox ✅**.
   - Se aparecer **❌** ou uma mensagem em vermelho, o backup falhou: veja a seção 2.3.
   - "Nenhum backup feito ainda" = o primeiro ainda não aconteceu; clique em **Fazer backup agora**.
3. Em **Arquivos no Dropbox**, leia **"Último envio"** (com ✅) e a tabela por pasta: a coluna **Falta enviar** deve
   ficar ✅ (ou diminuindo de um dia para o outro).
4. Se quiser mandar na hora: **Fazer backup agora** (banco) e **Enviar arquivos agora** (arquivos). Pode fechar a
   tela: o envio continua sozinho.

### 2.2 Pela Central de integrações
1. **🔌 Integrações** › linha **Dropbox: backup do banco e dos arquivos**.
2. A situação deve ser **Ativa**, sem vermelho. Vermelho = houve erro nas últimas 24 h ou o último backup falhou.
3. **🔄 Testar conexão agora** pergunta ao Dropbox qual conta está conectada (só leitura).
4. A aba **Logs** mostra cada backup (sucesso ou erro).

### 2.3 Se aparecer erro
| O que aparece | O que fazer |
|---|---|
| Dropbox ❌ / "Desconectado" | Refaça a seção 1.5 (desconectar e conectar de novo) |
| Arquivos com erro | Clique em **Enviar arquivos agora**; se o erro continuar no dia seguinte, avise o desenvolvimento com a mensagem da tela |
| Cópia no servidor ❌ | Avise o desenvolvimento e o dono (pode ser falta de espaço no servidor) |
| Nada novo há mais de 1 dia | Confira se o sistema está no ar e clique em **Fazer backup agora** |

### 2.4 Cópia avulsa
**⚙️ › Backup › Baixar cópia agora** baixa uma cópia do banco no seu computador (só administrador). Guarde em local
seguro: ela tem dados pessoais de clientes.

---

## 3. Como restaurar (passo a passo)

Use só em caso de perda real (servidor perdido, troca de servidor, banco corrompido). **Antes de qualquer passo no
servidor, o dono precisa autorizar.** A restauração de dados é o último recurso; muitas vezes basta voltar a versão do
sistema (seção 4).

### 3.1 O que você precisa ter em mãos
1. Acesso ao **Dropbox** do backup (pasta **Aplicativos › (app do backup)**).
2. O arquivo de **chaves de recuperação** (seção 1.4).
3. Um servidor com o sistema instalado (o mesmo ou um novo), preparado por quem o dono autorizar.

### 3.2 Passos
1. **Escolha o dia**: no Dropbox, baixe o arquivo do banco do dia desejado, `zapdesk-dia-DD.db.zde` (DD = dia do mês),
   e a pasta **arquivos** inteira. (Se só houver a cópia antiga `zapdesk-dia-DD.db`, sem cifra, use-a do mesmo jeito.)
2. **Com o sistema parado** (no servidor, por quem foi autorizado), **gere o banco** com a ferramenta do sistema:
   1. copie o arquivo baixado para o servidor (por exemplo, para a pasta do sistema);
   2. confira que **não existe** `data/zapdesk.db` (se existir, renomeie-o antes, por exemplo para
      `data/zapdesk-antes-da-restauracao.db`: a ferramenta **nunca sobrescreve**);
   3. rode, trocando `<chave 1>` pela linha `DOCS_ENCRYPTION_KEY=` do arquivo de chaves de recuperação:
      ```bash
      DOCS_ENCRYPTION_KEY=<chave 1> node src/tools/restaurar-banco.mjs zapdesk-dia-DD.db.zde data/zapdesk.db
      ```
   4. deve aparecer **"Banco restaurado em data/zapdesk.db (cópia cifrada, decifrada com a chave; … verificação ok)"**.
      Para a cópia antiga sem cifra aparece "(cópia antiga, sem cifra …)" e a chave não é necessária;
   5. se aparecer **"não foi possível decifrar"**, a chave não é a deste backup (confira se copiou a chave 1 inteira, 64
      caracteres) ou o arquivo baixou incompleto (baixe de novo). Nada foi gravado.
3. **Restaure os arquivos** com a ferramenta do próprio sistema, que **nunca sobrescreve** um arquivo que já existe:
   ```bash
   DOCS_ENCRYPTION_KEY=<chave 1 do arquivo de chaves> node src/tools/restaurar-arquivos.mjs <pasta arquivos baixada> data
   ```
   Ao terminar, ela mostra quantos arquivos foram copiados, decifrados, já existiam e com erro.
4. **Grave as chaves** no servidor: a chave 1 em `data/docs.key` (ou na variável `DOCS_ENCRYPTION_KEY`) e a chave 2 em
   `data/.secret-key`.
5. **Ligue o sistema** de novo.
6. **Confira** (pela tela):
   1. entre com o seu usuário;
   2. abra um cliente com documento e clique para ver o arquivo (deve abrir);
   3. abra uma vistoria com fotos;
   4. **⚙️ › WhatsApp**: reconecte pelo QR Code (a sessão não vem no backup);
   5. **🔌 Integrações**: confira o Dropbox, a chave do Claude e o SMTP. Se alguma credencial aparecer como "não
      configurada", digite de novo na tela dela;
   6. **⚙️ › Backup**: clique em **Fazer backup agora** e veja o ✅.
7. Registre o que foi feito (data, dia restaurado, quem autorizou) em `sal/auditorias/`.

### 3.3 O que se perde numa restauração
- Tudo o que foi lançado **depois** da hora do backup escolhido (o backup é diário). Avise a equipe para conferir e
  relançar o que foi feito naquele dia.
- A conexão do WhatsApp (refaz pelo QR Code).

---

## 4. Voltar a versão do sistema (rollback)

### 4.1 Como uma versão nova entra no ar
- O servidor tem um serviço de atualização (`deploy/auto-update.sh`) que, **a cada 10 minutos**, confere se há versão
  nova no ramo principal (`main`) do GitHub.
- Havendo, ele baixa e monta o sistema de novo. **Durante a montagem, todos os testes automáticos rodam**
  (`Dockerfile`). **Se algum teste falhar, a versão nova não entra e a anterior continua no ar.**
- Leva de 10 a 25 minutos entre publicar e estar no ar.
- Publicar só nas janelas permitidas (horário de Cuiabá: 00h–07h, 12h–14h, 18h–23h59), salvo emergência
  (`sal/PUBLICACAO.md`).
- Esse mecanismo é o que protege a produção: **não deve ser desligado nem enfraquecido**.

### 4.2 Como voltar para a versão anterior
**Voltar versão = publicar no `main` um commit que desfaz o problemático.** Não é preciso mexer no servidor: o próprio
atualizador puxa a correção em até 10 minutos e roda os testes.
1. Quem desenvolve identifica o commit que causou o problema (antes de cada publicação, anota-se o commit anterior do
   `main`, conforme `sal/PUBLICACAO.md`).
2. Cria a reversão: `git revert <commit>` (gera um commit novo que desfaz o outro, sem apagar o histórico).
3. Roda `npm test` (0 falhas) e publica no `main` dentro da janela (ou em emergência, com registro em
   `sal/auditorias/AAAA-MM-DD-emergencia.md`).
4. Espera de 10 a 25 minutos e confere no navegador que o problema sumiu.

**E o banco?** As mudanças de banco (migrações) **só acrescentam** tabelas e colunas, nunca apagam dados. Por isso a
versão anterior do código continua funcionando com o banco atual, e **voltar versão não exige restaurar o banco**.
Restaurar dados (seção 3) é o último recurso e exige autorização do dono.

### 4.3 Se a versão nova não entrou
Se passar de 30 minutos e a novidade não aparecer, provavelmente um teste falhou na montagem: **a versão anterior
continua no ar** e ninguém fica sem sistema. O desenvolvimento corrige e publica de novo.

---

## 5. Resumo das responsabilidades

| O quê | Quem | Quando |
|---|---|---|
| Conferir "Último backup" e "Arquivos no Dropbox" com ✅ | Administrador | Toda semana |
| Baixar e guardar as chaves de recuperação fora do Dropbox (P-14, P-50) | Dono | Uma vez (e se perder o arquivo) |
| Reconectar o Dropbox se cair | Administrador | Quando a tela mostrar ❌ |
| Autorizar qualquer ação no servidor (restaurar, trocar chaves, reiniciar) | Dono | Quando necessário |
| Voltar versão (reverter commit no `main`) | Desenvolvimento | Quando uma versão nova causar problema |
| Snapshot da VPS na Hostinger (cópia do servidor inteiro) | Dono, se quiser (serviço contratado) | Decisão do dono |
