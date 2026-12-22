# Segurança, LGPD e testes

## Já implementado
- Senhas com bcrypt. Bloqueio de 15 min após 5 senhas erradas. Registro de acessos.
- Cookie de sessão `HttpOnly`, `SameSite=Lax`, `Secure` em HTTPS. Sessão de 30 dias.
- Cabeçalhos: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: same-origin`.
- Isolamento por empresa nos módulos novos (testado).
- Permissões avulsas. Ações críticas só para humanos (`HUMAN_ONLY`).
- `audit_log` e `reservation_events`, sem senhas, tokens, documentos ou cartão.
- Webhook com HMAC em tempo constante e idempotência.
- Documentos de clientes criptografados (AES-256-GCM), tipo conferido pelo conteúdo, toda visualização auditada (ver LION-DOCS.md).
- Nenhum dado de cartão passa pelo sistema (o checkout é do gateway).
- HTTPS automático (Caddy).
- Tokens de sessão guardados **só como hash SHA-256** (`src/core/sessions.js`, migração `008_session_hash`). O cookie leva o token; o banco e os backups só têm o hash. As sessões antigas foram convertidas sem deslogar ninguém.
- Proteção CSRF: POST/PUT/PATCH/DELETE em `/api` com `Origin`/`Referer` de outro site recebem 403. Ficam de fora os webhooks de pagamento, que são conferidos por assinatura. Junto com o cookie `SameSite=Lax`, isso dispensa um token CSRF separado.
- Contratos: texto congelado com SHA-256. O link de aceite é guardado só como hash, vale 7 dias e é bloqueado após 5 tentativas com documento errado. A prova do aceite registra IP, navegador e data. Só pessoas emitem (`contratos.emitir`). Ver CONTRATOS.md.
- Testes automáticos rodam **na montagem da imagem Docker**. Se algum falhar, a versão nova não é instalada e a anterior continua no ar. O updater registra no log "ATUALIZAÇÃO NÃO APLICADA".

- **LGPD: relatório do titular** (art. 18). Fica em Clientes › 📄 Relatório LGPD e só o administrador gera.
  - **O que traz:** cadastro, contatos, condutores, documentos (sem os arquivos), reservas, pagamentos, contratos, resumo das conversas, anotações, finalidades e bases legais, com quem os dados são compartilhados, prazo de guarda e direitos do titular.
  - **Formatos:** página para imprimir ou salvar em PDF, ou arquivo JSON.
  - **Auditoria:** cada relatório gerado fica registrado.
- **LGPD: prazo de guarda.** Fica em Ajustes › LGPD e vem **desligado**.
  - **Quando ligado:** a cada 12 horas, anonimiza clientes sem nenhuma atividade há X meses (6 a 120; sugestão de 60). Conta como atividade: cadastro, reservas, contratos, anotações, oportunidades, documentos, lembretes e conversas.
  - **Nunca entra:** quem tem reserva em andamento, pagamento pendente ou contrato aguardando aceite.
  - **Simular:** o botão mostra antes quem seria anonimizado, sem alterar nada.
  - **Auditoria:** cada anonimização é registrada com ator "sistema".
  - **O que não apaga:** as conversas do WhatsApp.
  - Código em `src/crm/lgpd.js`.

## Pendente (Missão 014)
- Decidir se a anonimização também deve apagar as conversas do WhatsApp do cliente. Hoje elas ficam no histórico de atendimento.
- Trocar o acesso do updater ao `docker.sock` por um mecanismo restrito.

## Variáveis de ambiente novas

| Variável | Uso | Produção |
|---|---|---|
| `PAYMENTS_DEMO` | `1` habilita o gateway de demonstração | **não definir** |
| `PAYMENT_WEBHOOK_SECRET_DEMO` | segredo do webhook demo | **não definir** |
| `DOCS_ENCRYPTION_KEY` | chave dos documentos (64 hex) | recomendado; sem ela usa `data/docs.key` |

## Testes

```bash
npm install
npm test            # 59 testes (contratos, segurança de sessão/CSRF, preço, aprovação, checkout, webhook, CRM, documentos, Lion, LION FLOW, isolamento, LGPD)
```

Os testes criam um banco temporário próprio e não tocam no `data/` real.

**Testes de ponta a ponta (homologação interna, 120):** `test/e2e-*.test.js` sobem o servidor de verdade (`src/server.js`) num `DATA_DIR` temporário, sem rede (WhatsApp, IA, gateway, e-mail e Dropbox sem credencial), e percorrem pelas rotas, com o cookie de sessão, os fluxos inteiros: locação (`e2e-locacao`), faturamento → financeiro → contabilidade (`e2e-faturamento-contabil`), frota (`e2e-frota`) e pessoas/governança (`e2e-pessoas-governanca`). Em cada fluxo conferem que os números batem entre os módulos, que o Lion não executa a etapa humana, que outra empresa recebe 404 e que quem não tem a permissão recebe 403. Apoio comum em `test/e2e-servidor.js` (não é teste).

## Testes estáveis: o que não pode entrar num teste (frente 189)

A publicação só entra no ar se **todos** os testes passarem dentro do build da imagem; um teste que falha "de vez em
quando", ou que passa hoje e falha no mês que vem, trava a publicação sem defeito nenhum no código. Regras para teste novo:

- **Data de hoje.** Não misture data absoluta (`'2027-01-31'`) com o "hoje" do sistema. Ou tudo relativo a hoje
  (`addDays(today(), 20)`), ou tudo absoluto com o relógio informado à função (`ms`, `today`, `now` injetável). Se o arquivo
  precisa mesmo de datas absolutas *e* do "hoje" (planilhas de exemplo, "31/01 + 1 mês"), fixe o relógio no começo:
  `import { fixarRelogio } from './apoio-relogio.js'; fixarRelogio('2026-12-22T10:00:00-04:00');` — vale para o processo
  e para o servidor de teste que ele sobe; o relógio continua andando. Não use em arquivo que testa expiração de senha
  (a data da troca vem do relógio do SQLite, que não é trocado).
- **Virada do dia/mês.** Arquivo que guarda o "hoje" no começo e confere contra o que o módulo calcula depois chama
  `afastarDaViradaDoDia()` (mesmo apoio) no topo; os de ponta a ponta já ganham isso por `test/e2e-servidor.js`.
- **Dia do mês, dia da semana e feriado.** "Ontem" é de outro mês no dia 1º; 23:59 fica fora de uma janela "00:00–23:59";
  aniversário fixo em 01/01 dispara no ano-novo; "a primeira quinta daqui a 40 dias" pode ser véspera de feriado.
- **Tempo decorrido.** Não compare um instante guardado na carga do arquivo (`t0 + 10`) com o "agora" do módulo: no
  servidor de produção, mais lento e com vários arquivos rodando juntos, o teste pode chegar àquele ponto depois dos 10 s.
  Calcule o instante na hora (`Math.floor(Date.now() / 1000) + 10`). Espera de servidor subindo não tem prazo curto.
- **Chave ou id com `Date.now()`.** Dois registros no mesmo milissegundo ganham a mesma chave. Use contador.
- **Servidor de teste.** Sempre por `test/e2e-servidor.js` (`subir`) ou `test/apoio-servidor.js` (`subirServidor`): eles
  só aceitam o servidor quando o PRÓPRIO processo avisa que abriu a porta e trocam de porta se outro teste a tomou
  (`listen(0)` + fechar + abrir de novo em outro processo é corrida). Dentro do mesmo processo, `server.listen(0)`.
- **Rede.** Nenhum teste fala com a internet (conferido em 22/12/2026: zero conexão ou consulta de nome para fora).

Como foi conferido (e como repetir): a suíte inteira com o relógio simulado em 11 datas (01/01, 30–31/01, 28/02, 31/03,
01/07, 15/11 de 2027, 29/02/2028, sábado, domingo, virada do ano), nos fusos UTC e America/Cuiaba, cada arquivo começando
segundos antes da meia-noite (UTC e Cuiabá), com o relógio "parado" de segundo em segundo, com o relógio "correndo" (um
segundo a cada leitura, para achar teste que depende de terminar rápido) e sob carga de processador.
