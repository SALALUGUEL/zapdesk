# PLATAFORMA SAL — LEIA-ME PRIMEIRO

A Plataforma SAL é a **evolução do ZapDesk**: o mesmo sistema, no mesmo endereço, ganhando módulos novos até cobrir toda a operação da SAL Aluguel de Carros. Não é uma reconstrução do zero.

- Porta de entrada da equipe: **https://atendimento.aluguenasal.com.br** (não muda).
- Site público: **https://www.aluguenasal.com.br** (pasta `site-aluguenasal/`).
- Repositório oficial: GitHub `SALALUGUEL/zapdesk` (privado).
- Visão funcional completa, para pessoas e outras IAs: `docs/RESUMO-PARA-IA.md`.

## Onde está cada coisa

| Pasta | Conteúdo |
|---|---|
| `src/` | Aplicação (servidor Node.js). Um módulo por pasta ou arquivo: `crm/`, `contracts/`, `frota/`, `licitacoes/`, `portal/`, `lion/` (comercial e IA), `financeiro.js`, `avisos.js`, `backup*.js` etc. |
| `src/core/` | Base comum: migrações do banco (`migrate.js`), multiempresa (`tenancy.js`), permissões, sessões, validações, segredos. |
| `public/` | Telas da equipe (HTML, CSS e JS puro). |
| `test/` | Testes automatizados (`npm test`). Rodam também dentro do build do Docker: se um falhar, a versão nova não entra no ar. |
| `docs/` | Manuais de cada módulo (FROTA.md, FINANCEIRO.md, CONTRATOS.md, BACKUP.md…). |
| `deploy/` | Infraestrutura de produção (Docker, Caddy, atualização automática). **Mudanças aqui precisam de autorização do dono.** |
| `site-aluguenasal/` | Site público estático e o script de publicação do site. |
| `sal/` | **Gestão do projeto SAL** (esta pasta). |

### Dentro de `sal/`

| Arquivo/pasta | Para quê |
|---|---|
| `LEIA-ME-PRIMEIRO.md` | Este guia. |
| `CATALOGO-MODULOS.md` | Todas as funcionalidades, com o status de cada uma (✅🟡⬜⛔) e a evidência. É a base do percentual. |
| `MISSOES.md` | Missões numeradas: objetivo, critério de conclusão, dependências, situação. |
| `PENDENCIAS.md` | Fila do que está bloqueado (credenciais, decisões, contratações) e das aprovações do dono. |
| `PUBLICACAO.md` | Janelas de publicação (horário de Cuiabá), checklist, rollback e emergência. |
| `relatorios/` | Relatório a cada 2 dias (`AAAA-MM-DD.md`) e o modelo (`MODELO.md`). Feitos para auditoria humana ou por outra IA. |
| `infra/progresso.mjs` | Calcula o % por módulo e o geral a partir do catálogo. |
| `infra/janela-publicacao.mjs` | Diz se agora pode publicar (código de saída 0 = pode). |
| `auditorias/` | Registros de auditorias de segurança e qualidade. |

Banco de dados, migrações e backups ficam no código (`src/core/migrate.js`, migrações `NNN_nome` em cada módulo; a próxima livre está em `MISSOES.md`) e em `docs/BACKUP.md`. A pasta `sal/` não entra no build do Docker, então nada aqui afeta a produção.

## Ambientes

| Ambiente | Onde | Como |
|---|---|---|
| Desenvolvimento | Sessão do Claude Code ou máquina local | `DATA_DIR=$(mktemp -d) PORT=3999 node src/server.js`; login inicial `admin` / `admin123` só no banco vazio de teste |
| Testes | Qualquer lugar | `npm test` |
| Homologação | Ainda não existe um servidor separado (ver PENDENCIAS P-08). Hoje cada versão é testada localmente: testes automatizados + navegador (Playwright) com banco vazio. | |
| Produção | VPS na Hostinger, Docker + Caddy | Push no branch `main` → o servidor confere a cada 10 min, roda os testes no build e só troca de versão se passar. **Só dentro das janelas de `PUBLICACAO.md`.** |

## Fluxo de trabalho

1. Desenvolver no branch `claude/compassionate-meitner-msxhq6` (ou em um branch de missão).
2. Testar: `npm test`, mais o navegador nas telas alteradas.
3. Commitar e enviar ao branch de desenvolvimento. Isso **não** publica.
4. Publicar:
   - **ZapDesk:** só dentro da janela (`node sal/infra/janela-publicacao.mjs`), com o checklist de `PUBLICACAO.md`, enviando ao `main`.
   - **Site:** é publicado à parte, pelo dono, no terminal do hPanel (`site-aluguenasal/deploy/no-servidor.sh`).
5. Atualizar o catálogo, as missões e a documentação do módulo.

## Regras que não mudam

- Não alterar o projeto **VITALIS RO** (nem é acessado por este repositório).
- Não desligar nem substituir o **LOCAVIA** antes de a SAL assumir a função, com migração validada e autorizada.
- Não comprometer o ZapDesk em produção.
- Não mexer em DNS, hospedagem, configuração do servidor ou serviços (a Locaweb principalmente: **não cancelar nada**) sem autorização expressa.
- Nunca pedir nem gravar senhas ou chaves no chat ou no repositório.
- Dados pessoais de clientes nunca vão para o repositório.
- O Lion (IA) auxilia, mas **não aprova** operações financeiras, contratuais, fiscais, contábeis ou jurídicas.
- Nenhum percentual "no olho": o número sai do catálogo.
