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

## Restaurar (servidor novo)
1. Baixe do Dropbox o arquivo do banco do dia (`zapdesk-dia-DD.db.zde`; cópias antigas: `zapdesk-dia-DD.db`) e a pasta `arquivos`.
2. Com o ZapDesk parado, gere o banco (decifra a cópia nova, copia a antiga como está, confere a integridade e nunca sobrescreve):
   ```bash
   DOCS_ENCRYPTION_KEY=<chave 1 do arquivo de chaves> node src/tools/restaurar-banco.mjs <zapdesk-dia-DD.db.zde> data/zapdesk.db
   ```
3. Restaure os arquivos (não sobrescreve nada que já exista):
   ```bash
   DOCS_ENCRYPTION_KEY=<chave 1 do arquivo de chaves> node src/tools/restaurar-arquivos.mjs <pasta arquivos> data
   ```
4. Grave a chave 1 em `data/docs.key` (ou use a variável `DOCS_ENCRYPTION_KEY`) e a chave 2 em `data/.secret-key`, e suba o ZapDesk.
