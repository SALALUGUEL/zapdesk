# Site aluguenasal.com.br: migração da Locaweb para o servidor do ZapDesk

**Situação em 13/12/2026:** no ar no servidor do ZapDesk, com HTTPS (Let's Encrypt).
- Fase 1 e fase 2 rodadas pelo terminal do navegador do hPanel, com `deploy/no-servidor.sh`.
- No painel DNS da Locaweb (painel-dns.locaweb.com.br), só o registro A `.` foi trocado de 187.45.193.219 para 189.24.41.14. `www` é CNAME do domínio principal. MX e os registros de e-mail continuam na Locaweb.
- Sem o Mac, tudo pode ser feito pelo terminal do navegador do hPanel:
  `curl -fsSL https://raw.githubusercontent.com/SALALUGUEL/zapdesk/claude/compassionate-meitner-msxhq6/site-aluguenasal/deploy/no-servidor.sh | bash -s <modo>`
  (modos: `diagnostico`, `arquivos`, `fase1`, `fase2`, `desfazer`).

Site estático (HTML, CSS e JS, sem banco de dados) com três páginas: Início, Institucional e Reservar. Os formulários abrem o WhatsApp (65) 3626-1030 com a mensagem pronta. O número fica em `html/assets/js/site.js`.

## Onde fica

| O quê | Onde |
|---|---|
| Servidor | VPS Hostinger KVM 1 `srv2228966.hstgr.cloud`, IP **189.24.41.14**, Ubuntu 24.04 (o mesmo do ZapDesk) |
| Arquivos do site no servidor | `/opt/site-sal/html` |
| Cópias dos arquivos antes de cada publicação | `/opt/site-sal/backups/html-AAAAMMDD-HHMMSS.tgz` |
| HTTPS | Caddy do ZapDesk, arquivo `/opt/caddy/Caddyfile`, bloco entre `# >>> site-aluguenasal` e `# <<< site-aluguenasal` |
| Cópias do Caddyfile antes de cada mudança | `/opt/caddy/backups/` |
| Fonte do site | esta pasta (`html/`) e a pasta do Dropbox `1-USUÁRIOS ATIVOS/2-JOSIANE/SITE-ALUGUENASAL` |

## Ver no computador

```bash
node serve.mjs
```

Depois abra http://127.0.0.1:3010

## Passo a passo da migração (rodar no Mac que tem a chave `~/.ssh/id_ed25519_hostinger`)

Todos os comandos são rodados de dentro da pasta do site (esta pasta, ou a do Dropbox).

**1. Backup do site antigo da Locaweb e do DNS atual** (não muda nada):

```bash
bash deploy/backup-locaweb.sh
```

**2. Diagnóstico do servidor** (não muda nada). Mostra os contêineres, o Caddyfile e as pastas montadas:

```bash
bash deploy/publicar.sh diagnostico
```

**3. Fase 1: publicar e testar antes do DNS.** Envia os arquivos, acrescenta o site ao Caddy só em HTTP (sem pedir certificado), valida, recarrega sem reiniciar nada e testa com `curl --resolve`:

```bash
bash deploy/publicar.sh fase1
```

**4. Trocar o DNS na Locaweb** (painel da Locaweb › Domínios › aluguenasal.com.br › DNS / Zona DNS):

- Um dia antes, se o painel deixar, baixe o TTL dos registros `@` e `www` para 300.
- Troque **somente** o registro **A** de `aluguenasal.com.br` (`@`) de `187.45.193.219` para **`189.24.41.14`**.
- `www` é um CNAME para `aluguenasal.com.br` e acompanha sozinho. Se no painel ele for um registro A, troque para `189.24.41.14` também.
- **Não mexa** em MX (`mx.core.locaweb.com.br`, `mx.a`/`mx.b`/`mx.jk.locaweb.com.br`), TXT/SPF, DKIM, `autodiscover`, `autoconfig`, `mail`, `smtp`, `pop`, `imap`, `webmail`, nem em `atendimento` e `novo`.
- Se existir registro **AAAA** em `@` ou `www`, apague-o ou aponte para `2a02:4780:c6:7cc0::1`. Senão, quem acessa por IPv6 continua indo para a Locaweb.

Para acompanhar a propagação: `dig +short aluguenasal.com.br` deve mostrar `189.24.41.14`.

**5. Fase 2: ligar o HTTPS** (quando o `dig` acima mostrar o IP novo):

```bash
bash deploy/publicar.sh fase2
```

O Caddy pede o certificado Let's Encrypt e o renova sozinho. Em seguida roda o checklist (`deploy/testar.sh depois`): cadeado nos dois endereços, redirecionamentos, ZapDesk no ar e MX na Locaweb.

**Se algo der errado:** `bash deploy/publicar.sh desfazer` volta o Caddyfile anterior. Voltar o registro A para `187.45.193.219` devolve o site antigo.

## Área do cliente, Fornecedores e Acompanhar

As páginas `cliente.html`, `fornecedores.html`, `acompanhar.html` e `minha-conta.html` (login com CPF/CNPJ e código no WhatsApp ou e-mail, Meus pedidos
e pasta de documentos no Dropbox, que pode ser a pasta do cliente/fornecedor em 7-CLIENTES ou 5-FORNECEDORES; fornecedor entra com CPF ou CNPJ; script `assets/js/portal.js`) enviam os pedidos
para o ZapDesk, aba **📥 Solicitações**. Elas só funcionam depois que a versão do ZapDesk com o portal estiver no ar
(merge na `main`). Detalhes: `docs/PORTAL.md`.

## Chat do site

Todas as páginas carregam, no fim do `body`, o chat do ZapDesk:

```html
<script src="https://atendimento.aluguenasal.com.br/webchat.js?v=20261219a" data-bottom="94" defer></script>
```

- O botão vermelho fica acima do botão verde do WhatsApp (`data-bottom="94"`). No celular o chat abre em tela inteira.
- Liga e desliga em **Ajustes › Chat do site**, no ZapDesk. Desligado, ou com o ZapDesk fora do ar, o botão não aparece e o site segue normal.
- Página nova: copie essa linha antes do `</body>`.
- Mudou o script? Troque o `?v=` em todas as páginas.
- Detalhes: `docs/CHAT-DO-SITE.md`.

## Atualizar o site no futuro

Edite os arquivos (no Dropbox ou em `html/`) e rode:

```bash
bash deploy/publicar.sh arquivos
```

Só os arquivos mudam; o Caddy e o ZapDesk não são tocados.

## Garantias dos scripts

- Nunca reiniciam contêiner, nunca mexem no ZapDesk e nunca apagam o Caddyfile. Só acrescentam ou trocam o bloco marcado.
- A configuração nova é validada (`caddy validate`) antes de gravar. Se não passar, nada muda.
- Antes de gravar, fazem uma cópia do Caddyfile. Se o `caddy reload` falhar, a cópia volta sozinha.
- Se o Caddyfile já tiver `aluguenasal.com.br` fora do bloco marcado, ou se a pasta do site não estiver montada no contêiner do Caddy, os scripts param e não mexem em nada.

## Locaweb: o que pode e o que não pode cancelar

- **Atenção:** na Central do Cliente da Locaweb não aparece produto de e-mail separado. O e-mail @aluguenasal.com.br vem **dentro do plano "Hospedagem I"** (usuário `aluguenasal`). Por isso, **não dá para cancelar a hospedagem** sem antes levar o e-mail para outro provedor (veja abaixo).
- **Pode cancelar já:** nada é obrigatório. O "Criador de Sites" pode ser cancelado se não for usado para outro domínio (confira antes).
- **Precisa ficar:**
  - o **e-mail** (MX `mx.core.locaweb.com.br` e os demais; as caixas @aluguenasal.com.br estão lá);
  - o **DNS** (os servidores `ns1/ns2/ns3.locaweb.com.br` respondem por todo o domínio);
  - o **registro do domínio**, que é feito pela Locaweb e vence em **03/09/2027**: renove antes;
  - a **Hospedagem de Sites**, enquanto o e-mail estiver nela.
- O endereço `ftp.aluguenasal.com.br` passou a apontar para o servidor novo (é CNAME do domínio principal). O FTP antigo da Locaweb continua em `ftp.aluguenasal.hospedagemdesites.ws`.

### Para sair totalmente da Locaweb depois (opcional)

1. Contratar o e-mail em outro lugar (Hostinger Email, Google Workspace ou Zoho) e criar as mesmas caixas.
2. Copiar as mensagens antigas (IMAP para IMAP; a Hostinger e o Google têm ferramenta de migração).
3. Montar a zona DNS no novo provedor (por exemplo, o DNS da Hostinger ou do Cloudflare) com todos os registros atuais (salvos pelo `backup-locaweb.sh`), trocando MX, SPF e DKIM pelos do novo e-mail.
4. Trocar os servidores DNS (NS) no Registro.br.
5. Esperar uns 3 dias, conferir o recebimento e só então cancelar o e-mail da Locaweb.


## Atualização automática (opcional, ligada pelo dono)

No terminal da VPS (hPanel), uma vez só:

    curl -fsSL https://raw.githubusercontent.com/SALALUGUEL/zapdesk/claude/compassionate-meitner-msxhq6/site-aluguenasal/deploy/no-servidor.sh | bash -s auto

- Instala `/opt/site-sal/atualizar.sh` e o agendamento `/etc/cron.d/site-sal` (a cada 10 min).
- Só publica nas janelas 00h–07h, 12h–14h e 18h–24h (Cuiabá) e só quando `site-aluguenasal/html` mudou no ramo.
- Antes de cada troca guarda `/opt/site-sal/backups/html-AAAAMMDD-HHMMSS.tgz`; histórico em `/opt/site-sal/atualizar.log`.
- Não mexe no Caddy, no Docker nem no ZapDesk. Para desligar: o mesmo comando com `bash -s auto-desligar`.
