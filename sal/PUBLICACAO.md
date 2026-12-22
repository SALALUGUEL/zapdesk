# Publicação em produção — regras e procedimento

## Janelas (horário de Cuiabá, UTC−4)

> **Férias (desde 22/12/2026, ordem do dono): janelas SUSPENSAS.** A empresa está em férias e a publicação está liberada a qualquer hora, enquanto `sal/infra/janelas-suspensas.json` disser `"suspensas": true`. Os testes no build, o QA e o rollback continuam valendo. Quando o dono avisar que as férias acabaram, trocar para `false`; aí voltam as janelas abaixo.

| Período | Publicação |
|---|---|
| 00h00 – 07h00 | ✅ permitida |
| 07h00 – 12h00 | ⛔ bloqueada |
| 12h00 – 14h00 | ✅ permitida |
| 14h00 – 18h00 | ⛔ bloqueada |
| 18h00 – 23h59 | ✅ permitida |

- **Publicar = enviar commits ao branch `main`.** O servidor confere a cada 10 min, e o build com os testes leva cerca de 10 min.
- Por isso, só publique faltando **pelo menos 45 min** para o próximo bloqueio. Para conferir: `node sal/infra/janela-publicacao.mjs` (saída 0 = pode).
- Desenvolvimento, testes, commits no branch de desenvolvimento e documentação continuam a qualquer hora.
- O relatório das 08h **não** publica: ele é gravado só no branch de desenvolvimento.

## Checklist de cada publicação

1. **Testes:** `npm test` com 0 falhas. Teste também com uma cópia contendo só `package.json src public test`, igual ao Dockerfile (para não depender de arquivos que o build não copia).
2. **Backup e recuperação:**
   - O backup do banco roda todo dia às 03h.
   - Migrações só **adicionam** (tabelas e colunas novas); nunca apagam dados.
   - Rollback de código = reverter o commit no `main`.
3. **Integridade:** `node --check public/app.js`, mais o navegador (Playwright) nas telas alteradas, sem erros de JavaScript.
4. **Registro:** commit com mensagem clara e entrada no relatório (`sal/relatorios/`).
5. **Rollback pronto:** anote o commit anterior do `main` (`git rev-parse origin/main`) antes de enviar.
6. **Verificação depois de publicar:**
   - Laço de `curl` até um endpoint novo responder 401 (não 404) ou o `app.js` publicado conter o nome de uma função nova.
   - Se passar de 30 min sem atualizar, o build falhou: investigar e corrigir. A versão anterior continua no ar.

## Rollback

1. `git revert <commit>`, depois `git push origin HEAD:main`, dentro da janela ou em emergência.
2. Migrações já aplicadas ficam no banco. Como só adicionam colunas e tabelas, o código antigo continua funcionando.
3. Restauração de dados (último recurso): `docs/BACKUP.md`. Exige autorização do dono.

## Emergência (fora da janela)

- Só para **falha de segurança** ou **sistema fora do ar / função crítica quebrada**. Nunca para melhorias.
- Registrar em `sal/auditorias/AAAA-MM-DD-emergencia.md`: o que aconteceu, justificativa, o que foi publicado, horário e verificação.
- Avisar o dono na próxima interação.

## O que nunca é feito sem autorização expressa

- DNS
- Configuração do servidor ou do Caddy
- Hospedagem
- Cancelar serviços (Locaweb: NÃO CANCELAR NADA)
- Apagar arquivos ou dados
- Contratar serviços
- Pagamentos
