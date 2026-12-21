# Termo de conclusão técnica — Plataforma SAL (ZapDesk)

**Data:** 21/12/2026 (Cuiabá).
**Objeto:** conclusão **técnica** da etapa de desenvolvimento da Plataforma SAL descrita neste termo.
**Base:** branch de trabalho `claude/compassionate-meitner-msxhq6` no commit `8292de8`, com a última publicação
registrada em `798e376` (21/12/2026 02h30).

> Este termo **não declara homologação de negócio** e **não declara a plataforma integralmente pronta**. Ele registra o
> que foi entregue tecnicamente, o que continua pendente, de quem depende e em que condições a homologação pode
> começar.

---

## 1. O que foi entregue

### 1.1 Módulos e percentual do catálogo
- Catálogo: `sal/CATALOGO-MODULOS.md`, com **660 funcionalidades verificáveis** em 81 nomes de módulo (o mesmo assunto
  pode aparecer com nomes diferentes em ondas diferentes, por exemplo "Frota" e "SAL FLEET").
- Percentual calculado por `node sal/infra/progresso.mjs` em 21/12/2026: **GERAL 87,6% de 660 funcionalidades**.

| Status no catálogo | Quantidade | Peso |
|---|---:|---:|
| ✅ pronta, testada e com evidência | 570 | 1 |
| 🟡 parcial | 16 | 0,5 |
| ⬜ falta | 11 | 0 |
| ⛔ depende de terceiro, credencial ou decisão | 63 | 0 |
| **Total** | **660** | (570 + 8) ÷ 660 = 87,6% |

- O percentual mede o catálogo atual, que segue a lista da "Missão Mestra"; o documento detalhado do escopo original
  ainda não está no repositório (P-01).
- Áreas cobertas (grade de módulos do painel, `docs/RELATORIO-VISUAL-RESPONSIVO.md`): Equipe, Nova, Solicitações,
  E-mail, Comercial, Clientes, Marketing, Disparos, Licitações, Frota, Compras, Patrimônio, Financeiro, Faturamento,
  Despesas, Contabilidade, Fiscal, Orçamento e BI, RH, Qualidade, Tarefas, Diretoria, Alçadas, Governança, Jurídico,
  Compliance, Integrações, Licenciados, Documentos e Migração; mais o atendimento por WhatsApp, o site público com a
  Minha conta e os portais do cliente, motorista e proprietário.

### 1.2 Testes automatizados
- `npm test` rodado nesta data, nesta worktree: **1.557 testes, 1.557 passaram, 0 falhas** (cerca de 98 s), em
  **210 arquivos** `test/*.test.js`.
- Os testes também rodam na integração contínua (`.github/workflows/testes.yml`) e dentro do build da imagem do servidor:
  se um teste falha, a versão nova não entra no ar e a anterior continua (`docs/HISTORICO-COMMITS-PUBLICACOES.md`,
  seção 3.3).

### 1.3 Auditoria funcional
- `docs/RELATORIO-AUDITORIA-FUNCIONAL.md` (base `71bae9d`, 647 funcionalidades na época): **548 publicadas** (84,7%),
  19 pendentes de configuração, 44 dependentes de terceiro, 23 dependentes do proprietário, 13 não implementadas e
  **0 validadas operacionalmente**.
- Testes ponta a ponta com servidor real: frente 120 (4 fluxos, 5 defeitos corrigidos) e frente 157 (14 testes das
  jornadas locação → contabilidade, multa → manutenção e login com 2FA, com conferência de isolamento entre empresas em
  cada passo).

### 1.4 Segurança
- `docs/RELATORIO-SEGURANCA.md` (revisão interna do código e dos testes; **não é pentest externo**): senhas em bcrypt,
  sessão com token só em hash, bloqueio por tentativas, 2FA obrigatória para administradores, permissões "só pessoas"
  (o Lion nunca executa operação financeira, contratual, fiscal, contábil, jurídica ou de aprovação), isolamento entre
  empresas varrido em todas as rotas GET, documentos e segredos cifrados (AES-256-GCM), CSP rígida de scripts, limites
  de tentativas no site e trilha de auditoria.
- Correção feita na revisão: bloqueio por tentativas que ignorava erros no mesmo segundo do último login certo
  (frente 157).
- `npm audit`: 0 vulnerabilidades depois da atualização do nodemailer para 10.6.8 (P-74, resolvida em 21/12/2026).

### 1.5 QA visual e responsivo
- `docs/RELATORIO-VISUAL-RESPONSIVO.md`: rodada int8 com Playwright em 4 modos (computador e celular, claro e escuro),
  **786 telas conferidas, 0 com problema**; único erro de console é o 401 esperado na tela de login. A publicação
  `798e376` registra "QA visual 0 problemas" depois do ajuste de toque ≥ 40 px no celular.

### 1.6 Publicações
- Tabela "## Publicações" de `sal/PAINEL-FRENTES.md`: **32 publicações** de 18/12/2026 23h21 (`ef6f9b3`) a 21/12/2026
  02h30 (`798e376`), todas dentro das janelas permitidas de Cuiabá. Detalhe, rollback anotado e mecanismo em
  `docs/HISTORICO-COMMITS-PUBLICACOES.md`.
- Últimas publicações: `71bae9d` (auditorias 151–155), `f49af24` (texto do login) e `798e376` (frentes 156–159,
  nodemailer 10.6.8, toque ≥ 40 px; 1.557 testes; conferida no ar às 02h41 segundo a tabela).
- O **site** (`aluguenasal.com.br`) é publicado à parte, pelo dono; a versão `20261221a` ainda não foi republicada
  (P-70).

### 1.7 Documentação
Manuais de operação e administrativo, backup e recuperação, integrações e dependências, relatórios de auditoria,
segurança e visual, histórico de commits e publicações, ações do proprietário e este termo (lista na seção 6).

---

## 2. O que está pendente e de quem depende

Resumo de `docs/ACOES-DO-PROPRIETARIO.md`. Das 75 pendências de `sal/PENDENCIAS.md`, **66 não estão resolvidas**
(5 resolvidas e 4 decididas pelo dono e já implementadas).

| Grupo | Assunto | Quantidade | Depende de |
|---|---|---:|---|
| A | Urgente para segurança e continuidade (P-14, P-75, P-50, P-20, P-73, P-70) | 6 | Dono |
| B | Credenciais e contas de terceiros (Asaas, WhatsApp oficial, SMTP, Claude, Clicksign, rastreador, SENATRAN/DETRAN, NFS-e, plataformas de reserva, ComprasNet, LOCAVIA/Agilize) | 11 | Dono (e terceiros) |
| C | Decisões de regra comercial, financeira e contratual | 22 | Dono |
| D | Dados e cadastros a preencher no painel | 13 | Dono, gestores e administrador |
| E | Contador (Agilize) e jurídico | 8 | Contador e jurídico, por indicação do dono |
| F | Revisões operacionais da equipe | 5 | Equipe |
| G | Homologação (P-08) | 1 | Dono |
| | **Total** | **66** | |

Integrações ⛔ (Clicksign, rastreamento, SENATRAN/DETRAN, NFS-e, plataformas de reserva, ComprasNet e outras): além da
credencial do dono, **o código da integração ainda precisa ser escrito** (`docs/INTEGRACOES.md`, seção 2).

---

## 3. Riscos residuais

De `docs/RELATORIO-SEGURANCA.md`, seção 5:

| # | Risco | Situação em 21/12/2026 |
|---|---|---|
| R1 | Cópia do banco subia ao Dropbox sem cifra | Resolvido no código (frente 159); **cifra desligada até o dono guardar as chaves e ligá-la** (P-14, P-75). Cópias antigas sem cifra continuam no Dropbox até o dono apagá-las |
| R2 | `style-src 'unsafe-inline'` no painel | Não feito |
| R3 | `img-src https:` por causa das fotos de modelo por endereço | Depende da equipe comercial (P-62) |
| R4 | WhatsApp por QR Code (não oficial); 2FA e avisos dependem do celular conectado | Canal oficial preparado, sem credencial (P-09) |
| R5 | Certificado digital (NFS-e, NF-e de entrada) | Dependente de terceiro (P-11) |
| R6 | Login certo de qualquer conta zera o contador por IP | Comportamento atual |
| R7 | IP vem de `X-Forwarded-For`; seguro só se o proxy substituir o cabeçalho | Não conferido em produção (P-73) |
| R8 | `admin`/senha padrão quando `ADMIN_PASSWORD` não é definido | Não conferido em produção (P-73) |
| R9 | Pedido sem `Origin`/`Referer` aceito (conta com `SameSite=Lax`) | Decisão de projeto |
| R10 | Escopo por unidade em contabilidade, orçamento, jurídico e marketing | Decisão do dono (P-55) |
| R11 | Encarregado (DPO), canal do titular e prazos da LGPD | Dono e jurídico (P-29) |
| R12 | Sem pentest externo e sem homologação | `npm audit` feito (0 vulnerabilidades, P-74); pentest e homologação dependem do dono |
| R13 | Fatura não aceita baixa com desconto | Regra de negócio atual |

Outros riscos operacionais registrados: custo de seguro/IPVA e prêmios contado **duas vezes** em carros ainda não
revisados (P-65, P-69, P-72); disponibilidade contando as unidades da Tabela de preços, não a Frota real (P-71);
fiscal apenas como estimativa até o contador conferir (P-11, P-18).

---

## 4. Condições para a homologação

1. **Ambiente:** decisão do dono sobre um ambiente de homologação separado (P-08) ou, na falta dele, sobre como testar
   sem afetar a produção (a P-51 registra a ideia de uma base de teste, cópia do banco).
2. **Segurança mínima:** grupo A de `docs/ACOES-DO-PROPRIETARIO.md` resolvido (chaves guardadas, cifra do banco ligada,
   servidor conferido).
3. **Credenciais:** as do grupo B necessárias para os fluxos que serão homologados (no mínimo SMTP e, para pagamento
   com baixa automática, Asaas).
4. **Dados e regras:** cadastros do grupo D (empresas, regras de devolução, encargos, permissões) e decisões do grupo C
   que afetam os fluxos testados.
5. **Validação operacional pela equipe:** uso real, fluxo a fluxo, com registro do resultado. Hoje **nenhuma
   funcionalidade está validada operacionalmente** (`docs/RELATORIO-AUDITORIA-FUNCIONAL.md`, seção 2).
6. O LOCAVIA continua em uso e não deve ser interrompido nem substituído sem homologação e decisão do dono.

---

## 5. Declaração

**Este termo atesta a conclusão técnica do desenvolvimento descrito; não substitui a homologação de negócio, que depende
do proprietário.**

---

## 6. Entregáveis da ORDEM EXECUTIVA

| # | Entregável | Arquivo |
|---:|---|---|
| 1 | Plataforma publicada | Tabela "## Publicações" de `sal/PAINEL-FRENTES.md` (32 publicações; última `798e376`, 21/12/2026 02h30) |
| 2 | Catálogo de módulos e funcionalidades | `sal/CATALOGO-MODULOS.md` (660 funcionalidades, 87,6%) |
| 3 | Testes automatizados | `test/` (210 arquivos; `npm test`: 1.557 testes, 0 falhas em 21/12/2026) |
| 4 | Auditoria funcional | `docs/RELATORIO-AUDITORIA-FUNCIONAL.md` |
| 5 | Segurança | `docs/RELATORIO-SEGURANCA.md` |
| 6 | Visual e responsivo | `docs/RELATORIO-VISUAL-RESPONSIVO.md` |
| 7 | Integrações operacionais | `docs/INTEGRACOES-E-DEPENDENCIAS.md` |
| 8 | Dependências externas | `docs/INTEGRACOES-E-DEPENDENCIAS.md` |
| 9 | Manual de operação | `docs/MANUAL-OPERACAO.md` |
| 10 | Manual administrativo | `docs/MANUAL-ADMINISTRATIVO.md` |
| 11 | Backup e recuperação | `docs/BACKUP-RECUPERACAO.md` |
| 12 | Histórico de commits e publicações | `docs/HISTORICO-COMMITS-PUBLICACOES.md` |
| 13 | Ações do proprietário | `docs/ACOES-DO-PROPRIETARIO.md` |
| 14 | Termo de conclusão técnica | `docs/TERMO-CONCLUSAO-TECNICA.md` (este documento) |

---

## Limitações deste documento

- Baseado nos arquivos do repositório e nas execuções feitas nesta worktree em 21/12/2026 (`npm test` e
  `node sal/infra/progresso.mjs`). **Nada foi conferido no servidor de produção**; os horários "no ar" e as conferências
  das publicações são os anotados pela coordenação em `sal/PAINEL-FRENTES.md`.
- Os números da auditoria funcional (647 itens, base `71bae9d`) são anteriores às frentes 156–159; o catálogo atual tem
  660 itens. Os dois números não devem ser somados nem comparados diretamente.
- O relatório de segurança é revisão interna de código e testes, não teste de intrusão; o QA visual roda em banco vazio,
  só como administrador e só no Chromium (limitações descritas nos próprios relatórios).
- O percentual do catálogo depende do escopo da "Missão Mestra"; com o escopo original detalhado (P-01), o total de
  funcionalidades pode mudar.
- Este termo não toma decisões de negócio nem aceita a plataforma em nome do proprietário.
