# Relatório de auditoria funcional — Plataforma SAL

Data: 21/12/2026. Base do levantamento: commit `71bae9d` (catálogo e auditorias), com a tabela de Publicações atualizada até `f49af24` (21/12/2026). Documento gerado na frente 158 a partir das fontes listadas abaixo; nada aqui foi conferido em produção.

## 1. Fontes

- `sal/CATALOGO-MODULOS.md` — lista de funcionalidades e status (✅ pronta, 🟡 parcial, ⬜ falta, ⛔ depende de terceiro/credencial/decisão). São **647 linhas de funcionalidade**, as mesmas que `node sal/infra/progresso.mjs` conta (resultado na data: "GERAL 87.4% de 647 funcionalidades").
- Auditorias funcionais por área (frentes 151–154), arquivos `auditoria/151.json` a `154.json` no rascunho da coordenação: 151 = Comercial/CRM/Contratos/Licitações/Marketing/portais (118 registros), 152 = Financeiro/Faturamento/Contabilidade/Fiscal (109), 153 = Frota/Manutenção/Compras/Estoque (109), 154 = demais módulos, governança, segurança e plataforma (250). Cada registro traz implementada/testada/publicada/validada, evidência e pendência.
- `sal/PENDENCIAS.md` (P-01 a P-71) e a tabela "## Publicações" de `sal/PAINEL-FRENTES.md`.
- A pasta `test/` desta branch (existência de cada arquivo de teste citado foi conferida).
- `git log` e `git ls-tree` de cada commit da tabela de Publicações (para saber se o arquivo de evidência já existia na versão publicada).

## 2. Critérios

Cada funcionalidade recebe **exatamente uma** situação. A decisão segue esta ordem (a primeira regra que se aplica vale):

1. Status ⬜ no catálogo → **não implementada** (não há código; o motivo e a pendência aparecem na seção 5).
2. Status ⛔ ou 🟡 → a classificação dada pela auditoria da área (151–154): **pendente de configuração**, **dependente de terceiro**, **dependente do proprietário** ou **não implementada**. Se duas auditorias divergem, vale a mais restritiva (não implementada > terceiro > proprietário > configuração). Sem registro de auditoria, pela observação do catálogo: menção a decisão do dono, P-19 ou P-22 → dependente do proprietário; caso contrário → dependente de terceiro.
3. Status ✅ que a auditoria da área marcou como "pendente de configuração" (ex.: depende da chave da IA, de ligar uma opção desligada ou de publicar o site) → **pendente de configuração**.
4. Demais ✅, em escada:
   - **publicada** = entrou em `main` **e** está coberta por uma linha da tabela de Publicações. Conferência: (a) quando a observação do catálogo cita o número da frente/migração 086–149, vale o commit da linha da tabela que cita essa frente; (b) itens das seções "Frente 149" e "P-63" vão para `94c2145` e `3287455`; itens da frente 150 vão para `a6af969` (21/12 01h03) e os das auditorias 151–155 para `71bae9d` (21/12 01h26); (c) nos demais, o primeiro commit da tabela cuja árvore já contém o arquivo de teste citado (ou, sem teste, o arquivo de código/documento citado; testes novos das auditorias 151–155 não servem de âncora para itens antigos).
   - **testada** = há teste automatizado em `test/` que cobre a funcionalidade (arquivo citado na tabela), mas sem publicação registrada.
   - **implementada** = há código ou documento, sem teste automatizado aplicável e sem publicação registrada.
5. **Validada operacionalmente** = só com registro explícito de uso real pela equipe. **Nenhum** registro desse tipo foi encontrado: as 586 linhas das quatro auditorias trazem "validada: aguarda homologação"; a busca por "uso real", "homologad", "validada operacional" em `sal/` e `docs/` não achou registro de uso pela equipe; o ambiente de homologação separado continua pendente (P-08, aberta). Por isso **nenhuma funcionalidade foi classificada assim — a validação operacional cabe ao dono e à equipe**, usando o sistema no dia a dia e registrando o resultado.

Observação: "publicada" também é uma situação "testada" na prática — dos 548 itens publicados, 521 citam arquivo de teste (coluna Evidência da seção 8); os 27 restantes são processo, documentação ou visual (sem teste automatizado aplicável).

## 3. Resumo geral

| Situação | Funcionalidades | % |
|---|---:|---:|
| implementada | 0 | 0,0% |
| testada | 0 | 0,0% |
| publicada | 548 | 84,7% |
| validada operacionalmente | 0 | 0,0% |
| pendente de configuração | 19 | 2,9% |
| dependente de terceiro | 44 | 6,8% |
| dependente do proprietário | 23 | 3,6% |
| não implementada | 13 | 2,0% |
| **Total** | **647** | 100% |

Cruzamento com o status do catálogo:

| Situação | ✅ | 🟡 | ⬜ | ⛔ |
|---|---:|---:|---:|---:|
| implementada | 0 | 0 | 0 | 0 |
| testada | 0 | 0 | 0 | 0 |
| publicada | 548 | 0 | 0 | 0 |
| validada operacionalmente | 0 | 0 | 0 | 0 |
| pendente de configuração | 10 | 7 | 0 | 2 |
| dependente de terceiro | 0 | 4 | 0 | 40 |
| dependente do proprietário | 0 | 4 | 0 | 19 |
| não implementada | 0 | 0 | 12 | 1 |
| **Total** | 558 | 15 | 12 | 62 |

Itens publicados por publicação registrada (commit da tabela em que o item aparece pela primeira vez). `ef6f9b3` é a primeira linha da tabela de Publicações (18/12); as funcionalidades feitas antes disso (missões de 16 e 17/12) aparecem nela porque não há linha anterior na tabela.

| Publicação | Data/hora (Cuiabá) | Itens |
|---|---|---:|
| `ef6f9b3` | 18/12/2026 23h21 | 282 |
| `91336c7` | 18/12/2026 23h28 | 15 |
| `957b6a0` | 18/12/2026 23h44 | 33 |
| `9a2f88b` | 18/12/2026 23h53 | 9 |
| `200be0f` | 19/12/2026 00h05 | 10 |
| `8068d5c` | 19/12/2026 00h20 | 11 |
| `5d06af4` | 19/12/2026 00h50 | 6 |
| `ae20ff8` | 19/12/2026 ~01h10 | 4 |
| `18bdf3e` | 19/12/2026 ~00h40 | 13 |
| `4299a1e` | 19/12/2026 ~00h45 | 5 |
| `40c513f` | 19/12/2026 00h53 | 5 |
| `cc2e781` | 19/12/2026 01h02 | 11 |
| `f828f1f` | 19/12/2026 01h18 | 7 |
| `b15325d` | 19/12/2026 01h38 | 9 |
| `a43588e` | 19/12/2026 01h50 | 2 |
| `0ea3995` | 19/12/2026 02h12 | 2 |
| `d1d7de7` | 19/12/2026 18h32 | 3 |
| `600fbc5` | 19/12/2026 18h44 | 2 |
| `5f83c82` | 19/12/2026 18h55 | 3 |
| `e27b978` | 20/12/2026 18h02 | 88 |
| `d551175` | 20/12/2026 20h18 | 5 |
| `94c2145` | 20/12/2026 22h17 | 6 |
| `3287455` | 20/12/2026 23h23 | 1 |
| `a6af969` | 21/12/2026 01h03 | 5 |
| `71bae9d` | 21/12/2026 01h26 | 11 |

## 4. Resumo por módulo

Módulos como aparecem no catálogo (78 nomes; o catálogo usa nomes diferentes para o mesmo assunto em ondas diferentes, ex.: "Frota" e "SAL FLEET").

Legenda: Impl. = implementada; Test. = testada; Publ. = publicada; Valid. = validada operacionalmente; Config. = pendente de configuração; Terc. = dependente de terceiro; Propr. = dependente do proprietário; Não impl. = não implementada.

| Módulo | Total | Impl. | Test. | Publ. | Valid. | Config. | Terc. | Propr. | Não impl. |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Governança | 26 | 0 | 0 | 23 | 0 | 0 | 2 | 1 | 0 |
| Societário | 4 | 0 | 0 | 3 | 0 | 0 | 0 | 1 | 0 |
| Multiempresa | 11 | 0 | 0 | 10 | 0 | 0 | 0 | 0 | 1 |
| CRM | 14 | 0 | 0 | 11 | 0 | 1 | 1 | 1 | 0 |
| Atendimento | 16 | 0 | 0 | 11 | 0 | 3 | 2 | 0 | 0 |
| Comercial | 23 | 0 | 0 | 16 | 0 | 4 | 1 | 2 | 0 |
| Contratos | 7 | 0 | 0 | 5 | 0 | 0 | 1 | 1 | 0 |
| Frota | 37 | 0 | 0 | 31 | 0 | 0 | 4 | 0 | 2 |
| Patrimônio | 10 | 0 | 0 | 10 | 0 | 0 | 0 | 0 | 0 |
| Manutenção | 11 | 0 | 0 | 11 | 0 | 0 | 0 | 0 | 0 |
| Vistoria | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| Compras | 11 | 0 | 0 | 8 | 0 | 1 | 1 | 1 | 0 |
| Estoque | 10 | 0 | 0 | 10 | 0 | 0 | 0 | 0 | 0 |
| Fornecedores | 3 | 0 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| Multas | 3 | 0 | 0 | 2 | 0 | 0 | 1 | 0 | 0 |
| Sinistros | 6 | 0 | 0 | 5 | 0 | 0 | 1 | 0 | 0 |
| Seguros | 4 | 0 | 0 | 3 | 0 | 0 | 1 | 0 | 0 |
| Licitações | 18 | 0 | 0 | 15 | 0 | 1 | 2 | 0 | 0 |
| Financeiro | 41 | 0 | 0 | 31 | 0 | 2 | 2 | 2 | 4 |
| Faturamento | 20 | 0 | 0 | 17 | 0 | 1 | 1 | 1 | 0 |
| Contratos/Frota | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| Contabilidade | 22 | 0 | 0 | 18 | 0 | 0 | 3 | 0 | 1 |
| Fiscal | 15 | 0 | 0 | 11 | 0 | 0 | 4 | 0 | 0 |
| RH | 25 | 0 | 0 | 21 | 0 | 0 | 2 | 0 | 2 |
| Jurídico | 17 | 0 | 0 | 15 | 0 | 0 | 1 | 1 | 0 |
| Compliance/LGPD | 6 | 0 | 0 | 5 | 0 | 0 | 0 | 1 | 0 |
| Tecnologia/Segurança | 7 | 0 | 0 | 7 | 0 | 0 | 0 | 0 | 0 |
| Comunicação | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Tarefas e setores | 9 | 0 | 0 | 9 | 0 | 0 | 0 | 0 | 0 |
| Marketing | 17 | 0 | 0 | 14 | 0 | 2 | 1 | 0 | 0 |
| Planejamento | 5 | 0 | 0 | 5 | 0 | 0 | 0 | 0 | 0 |
| BI | 17 | 0 | 0 | 14 | 0 | 1 | 1 | 1 | 0 |
| Precificação | 11 | 0 | 0 | 9 | 0 | 0 | 1 | 1 | 0 |
| Rastreamento | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| Combustível/Pedágio | 6 | 0 | 0 | 5 | 0 | 0 | 1 | 0 | 0 |
| Logística | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| Qualidade/Treinamento | 11 | 0 | 0 | 11 | 0 | 0 | 0 | 0 | 0 |
| Marketplace/Franquias | 21 | 0 | 0 | 18 | 0 | 0 | 0 | 2 | 1 |
| Central de integrações | 9 | 0 | 0 | 9 | 0 | 0 | 0 | 0 | 0 |
| SAL DOCS | 15 | 0 | 0 | 12 | 0 | 0 | 3 | 0 | 0 |
| SAL CONNECT | 4 | 0 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| SAL CLIENT | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| SAL FLEET CLIENT | 3 | 0 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| SAL DRIVER | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| SAL OWNER | 3 | 0 | 0 | 2 | 0 | 0 | 0 | 1 | 0 |
| SAL PARTNER | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL EXECUTIVE | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL Security | 31 | 0 | 0 | 24 | 0 | 1 | 2 | 3 | 1 |
| SAL Core | 4 | 0 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| Compliance | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Integrações | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Webhooks | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Pagamentos | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| Locações | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| M25 Migração | 11 | 0 | 0 | 8 | 0 | 0 | 2 | 1 | 0 |
| Testes | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Plataforma | 4 | 0 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| SAL UX/UI | 15 | 0 | 0 | 15 | 0 | 0 | 0 | 0 | 0 |
| SAL CORE | 13 | 0 | 0 | 13 | 0 | 0 | 0 | 0 | 0 |
| SAL BI | 7 | 0 | 0 | 7 | 0 | 0 | 0 | 0 | 0 |
| Lion (IA) | 9 | 0 | 0 | 7 | 0 | 0 | 1 | 1 | 0 |
| SAL FLEET | 6 | 0 | 0 | 5 | 0 | 0 | 0 | 0 | 1 |
| SAL FLEET/SERVICE/SUPPLY/STOCK | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL CRM | 6 | 0 | 0 | 6 | 0 | 0 | 0 | 0 | 0 |
| SAL RENT | 4 | 0 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| SAL RENT/CRM/TENDER | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL PEOPLE | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL PEOPLE/LEGAL/DOCS/GOV | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL PEOPLE/LEGAL | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL FINANCE | 4 | 0 | 0 | 4 | 0 | 0 | 0 | 0 | 0 |
| SAL ACCOUNTING | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| SAL TAX | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Lion | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| SAL TENDER | 3 | 0 | 0 | 2 | 0 | 0 | 0 | 1 | 0 |
| Impressão | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Frota/Finanças | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Frota/Suprimentos | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Comercial/Portais | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| **Total** | **647** | **0** | **0** | **548** | **0** | **19** | **44** | **23** | **13** |

## 5. Não implementadas, dependentes e pendentes de configuração

Motivo = observação do catálogo (resumida) e, quando houver, a pendência registrada pela auditoria da área. Pendência = P-xx citada no catálogo ou na auditoria; com asterisco (*) = P-xx que trata do mesmo assunto em `sal/PENDENCIAS.md`, mas que o catálogo não cita (associação feita por este relatório, pelo assunto). "Quem resolve" vem de `sal/PENDENCIAS.md`.

### Não implementada (13)

| Linha | Módulo | Funcionalidade | Cat. | Motivo | Pendência | Quem resolve (PENDENCIAS) |
|---:|---|---|---|---|---|---|
| 179 | RH | Ponto eletrônico certificado (REP/AFD, Portaria MTP 671/2021) | ⬜ | fora do escopo: o ponto é importação para controle interno (docs/RH.md) | nenhuma P-xx registrada | — |
| 180 | RH | Folha de pagamento | ⬜ | fase posterior (salário, INSS, IRRF, FGTS, eSocial, holerite) | nenhuma P-xx registrada | — |
| 270 | Marketplace/Franquias | Marketplace (vitrine pública de licenciados/franquias) | ⬜ | fora do escopo da M22 | nenhuma P-xx registrada | — |
| 312 | Financeiro | Acordo/régua sobre cobrança de fatura | ⬜ | recusado de propósito | nenhuma P-xx registrada | — |
| 503 | Multiempresa | WhatsApp próprio por empresa (company_id nas conversas) | ⬜ | decisão do dono (número por licenciado) — auditoria: Decidir número de WhatsApp por licenciado/empresa (dono). | P-46* | — |
| 539 | Financeiro | Tarifa do gateway lançada automaticamente | ⬜ | depende do extrato do Asaas e decisão contábil — auditoria: Tarifa do gateway: depende do extrato do Asaas e de decisão contábil (contador); hoje anotada na descrição da movimentação | nenhuma P-xx registrada | — |
| 548 | Financeiro | Recibo parcial da fatura gerar movimentação/lançamento contábil do valor recebido | ⬜ | P-52 (dono + contador) — auditoria: P-52: recibo parcial da fatura sem movimentação/lançamento contábil — dono + contador decidem a conta. Confirmado na auditoria: Clientes no balancete fica acima do a receber exatamente pelo valor dos… | P-52 | P-52: dono + contador decidem o tratamento; depois o desenvolvime… |
| 556 | Financeiro | Busca automática do índice (IBGE/FGV) | ⛔ | de propósito: o % é informado por pessoa — auditoria: De propósito: o % do índice é informado por pessoa | nenhuma P-xx registrada | — |
| 606 | SAL FLEET | Receita de reserva paga online na rentabilidade do carro | ⬜ | P-54 (decisão de regra de receita) — auditoria: P-54: dono decide se a receita da reserva paga online entra na rentabilidade do carro (copiar a placa da saída para o lançamento) | P-54 | P-54: dono decide a regra de receita |
| 669 | SAL Security | style-src sem unsafe-inline | ⬜ | trabalho interno grande (reescrever os style= do painel); baixo ganho de segurança — não priorizado (auditoria 154) | nenhuma P-xx registrada | — |
| 697 | Frota | Parcela do prêmio lançada à mão no Financeiro com placa reconhecida como pagamento da apólice | ⬜ | 150 — hoje conta em "fornecedores" até alguém tirar a placa | nenhuma P-xx registrada | — |
| 698 | Frota | Lista geral de documentos duplicados com apólice na aba Documentos e chaves | ⬜ | 150 — hoje só na ficha e na apólice | nenhuma P-xx registrada | — |
| 707 | Contabilidade | Adiantamentos/reembolsos rateados classificados por categoria e conta de adiantamento | ⬜ | 152 — contador define a conta (P-66) | P-66 | P-66: contador (junto com P-18) |

### Dependente de terceiro (44)

| Linha | Módulo | Funcionalidade | Cat. | Motivo | Pendência | Quem resolve (PENDENCIAS) |
|---:|---|---|---|---|---|---|
| 51 | Atendimento | WhatsApp API oficial | ⛔ | estrutura "Canal oficial" existe; falta conta/credencial Meta — auditoria: Conta Meta (WhatsApp Business API) e credenciais — dono/Meta. Estrutura do canal oficial pronta e testada (test/wa-meta.test.js, test/wa-d360.test.js, test/wa-telnyx.test.js); tela Ajustes › Canal of… | P-09* | P-09: Dono |
| 56 | Comercial | Reserva online pelo site com pagamento | 🟡 | provedor Asaas no checkout (migração 083), botão Pagar na Minha conta para pedido aprovado, webhook idempotente; test/reserva-pagamento.test.js; falta a chave do Asaas (P-05). O pedido continua entrando pelo WhatsApp (s… — auditoria: Chave de API do Asaas (conta do proprietário) para cobrar de verdade | P-05 | P-05: Dono (decisão comercial) |
| 63 | Contratos | Assinatura digital (Clicksign) | ⛔ | falta conta/token Clicksign — auditoria: Conta e token da Clicksign (contratação pelo proprietário) | P-07* | P-07: Dono |
| 94 | Compras | Importação/manifestação de NF-e direto da SEFAZ | ⛔ | precisa de certificado digital (P-11) — auditoria: Certificado digital A1 do CNPJ e acesso à SEFAZ (P-11) — dono providencia o certificado | P-11 | P-11: Dono e contador |
| 104 | Multas | Consulta automática SENATRAN/DETRAN | ⛔ | depende de credencial/convênio — auditoria: Convênio/credencial SENATRAN ou DETRAN-MT — dono/órgão | P-12* | P-12: Dono |
| 113 | Seguros | Integração com seguradoras/corretoras (aviso de sinistro, boletos) | ⛔ | nenhuma API/credencial disponível — auditoria: API/credencial de seguradora ou corretora — nenhuma disponível | nenhuma P-xx registrada | — |
| 133 | Financeiro | Extrato direto do banco (API/Open Finance, busca automática) | ⛔ | depende da escolha do banco e das credenciais (P-05) — auditoria: Banco/Open Finance: escolha do banco e credenciais (P-05) — proprietário + banco | P-05 | P-05: Dono (decisão comercial) |
| 147 | Faturamento | Emissão eletrônica de NFS-e a partir da fatura | ⛔ | depende do certificado digital e da prefeitura (P-11); não é simulada, só se registra a nota emitida fora — auditoria: NFS-e: certificado digital A1 + webservice da prefeitura + regime confirmado pelo contador (P-11) | P-11 | P-11: Dono e contador |
| 150 | Contratos/Frota | Caução no cartão (pré-autorização) na saída do carro, captura total/parcial com motivo ou liberação por pessoa | 🟡 | src/frota/caucao.js e src/pagamentos/preautorizacao.js (migração 085), alerta de expiração, caução manual; test/caucao.test.js; falta a chave do Asaas (P-05) e o MCC 7512 para 25 dias — auditoria: Chave de API do Asaas (pré-autorização no cartão) | P-05 | P-05: Dono (decisão comercial) |
| 156 | Contabilidade | Exportação para o contador | 🟡 | layout genérico (CSV/XLSX de lançamentos por partida + plano CSV, docs/CONTABILIDADE.md); layout específico do sistema do contador (Domínio etc.) e plano oficial dependem do contador (P-18) — auditoria: Layout genérico pronto (CSV/XLSX); layout do sistema do contador (Agilize/Domínio) e plano oficial dependem do contador (P-18) | P-18 | P-18: Dono e contador |
| 158 | Contabilidade | Escrituração oficial e transmissão (SPED Contábil/ECD, ECF) | ⛔ | fora do escopo do sistema: feito pelo contador; o sistema só gera a contabilidade gerencial e os arquivos de apoio — auditoria: Fora do escopo: escrituração oficial (ECD/ECF) é do contador | nenhuma P-xx registrada | — |
| 167 | Fiscal | Transição IBS/CBS | 🟡 | painel de SIMULAÇÃO sobre a receita dos últimos 12 meses (simulateReform; test/fiscal.test.js); só o ano-teste 2026 com valor de referência (EC 132/2023, LC 214/2025); alíquotas de 2027 em diante, créditos e regras de t… — auditoria: Simulação pronta só para 2026 (EC 132/2023, LC 214/2025); alíquotas 2027+, créditos e transição dependem de regulamentação e do contador | nenhuma P-xx registrada | — |
| 169 | Fiscal | Emissão de NFS-e | ⛔ | bloqueado — P-11 (certificado digital, webservice da prefeitura e regime confirmado); só o registro manual da nota emitida fora (M06) — auditoria: NFS-e (P-11): certificado, prefeitura, regime | P-11 | P-11: Dono e contador |
| 170 | Fiscal | Geração de DAS/DARF e transmissão de declarações (PGDAS-D, DCTFWeb, EFD, ECF) | ⛔ | fora do escopo: feito pelo contador nos sistemas oficiais; o sistema só estima e organiza — auditoria: Fora do escopo: DAS/DARF e declarações são do contador nos sistemas oficiais | nenhuma P-xx registrada | — |
| 187 | Jurídico | Integração com tribunais (PJe, intimações, Diário Oficial) | ⛔ | não há API/credencial disponível; andamentos e prazos são lançados à mão | nenhuma P-xx registrada | — |
| 232 | Precificação | Comparação com preços de mercado/concorrentes | ⛔ | depende de fonte externa de dados (nada é inventado) — auditoria: Fonte externa de preços de mercado/concorrentes (contratação/decisão do proprietário) | nenhuma P-xx registrada | — |
| 233 | Rastreamento | Integração com a API de rastreamento contratada | ⛔ | falta saber o fornecedor e a credencial (P-06) — auditoria: Fornecedor e credencial da API de rastreamento contratada (P-06) — dono informa | P-06 | P-06: Dono |
| 239 | Combustível/Pedágio | Integração automática com operadoras de cartão de combustível e tag (Sem Parar, ConectCar, Veloe, Ticket Log…) | ⛔ | nenhuma API disponível; só importação do arquivo exportado — auditoria: API das operadoras de cartão combustível/tag (Sem Parar, ConectCar, Veloe, Ticket Log) — contrato e credencial; hoje só importação do arquivo exportado | nenhuma P-xx registrada | — |
| 306 | RH | Folha de pagamento / eSocial | ⛔ | contabilidade | nenhuma P-xx registrada | — |
| 307 | RH | Ponto certificado REP/AFD | ⛔ | equipamento certificado | nenhuma P-xx registrada | — |
| 319 | Financeiro | Negativação e protesto | ⛔ | birô/cartório — auditoria: Negativação/protesto: contrato com birô de crédito ou cartório — proprietário + terceiro | nenhuma P-xx registrada | — |
| 331 | SAL Security | Prazos regulamentares dos demais pedidos LGPD | ⛔ | ANPD | nenhuma P-xx registrada | — |
| 343 | CRM | Consulta de crédito externa | ⛔ | birôs — auditoria: Contrato com birô de crédito (Serasa/Boa Vista etc.) — proprietário | nenhuma P-xx registrada | — |
| 368 | SAL DOCS | Assinatura eletrônica | ⛔ | fornecedor/credencial | nenhuma P-xx registrada | — |
| 369 | SAL DOCS | Certidões automáticas nos órgãos | ⛔ | integração externa | nenhuma P-xx registrada | — |
| 370 | SAL DOCS | OCR e busca no conteúdo | ⛔ | serviço de OCR | nenhuma P-xx registrada | — |
| 381 | Frota | Detran/Sefaz-MT, FIPE, recall, portais, ATPV-e, NF de venda | ⛔ | terceiros — auditoria: Detran/Sefaz-MT, FIPE, portais de venda, ATPV-e e NF de venda — convênios/credenciais e certificado | nenhuma P-xx registrada | — |
| 392 | BI | Benchmark contra o mercado | ⛔ | fonte externa | nenhuma P-xx registrada | — |
| 419 | Licitações | Proposta/lances no ComprasNet, BLL, Licitanet | ⛔ | credencial do licitante — auditoria: Credenciais do licitante no ComprasNet/BLL/Licitanet (proprietário) | P-36* | P-36: dono (credenciais/certificado) |
| 420 | Licitações | Emissão automática de certidões e SICAF | ⛔ | captcha/certificado/gov.br — auditoria: Certificado digital/gov.br e captcha dos órgãos emissores | P-36* | P-36: dono (credenciais/certificado) |
| 439 | Atendimento | Instagram e Messenger | ⛔ | conta Meta | nenhuma P-xx registrada | — |
| 452 | Marketing | Google Ads/Meta, publicação automática e API oficial do WhatsApp | ⛔ | credenciais/contratação — auditoria: Contas/credenciais Google Ads, Meta e API oficial do WhatsApp | P-09* | P-09: Dono |
| 463 | Governança | Assinatura ICP-Brasil da ata | ⛔ | certificado/fornecedor | nenhuma P-xx registrada | — |
| 464 | Governança | Prazos legais das obrigações societárias | ⛔ | contador/jurídico | P-39* | P-39: dono + contador + jurídico |
| 476 | Contabilidade | Layout específico do Agilize / plano oficial | ⛔ | P-18 — auditoria: Layout do Agilize e plano oficial: contador (P-18) | P-18 | P-18: Dono e contador |
| 481 | Fiscal | Alíquotas e regras de retenção pré-cadastradas | ⛔ | contador (P-18) — auditoria: Alíquotas e regras de retenção pré-cadastradas: contador (P-18) | P-18 | P-18: Dono e contador |
| 485 | Frota | Consulta automática de recall | ⛔ | sem fonte com API — auditoria: Não há fonte oficial de recall com API pública — cadastro manual funciona (linha 379) | nenhuma P-xx registrada | — |
| 486 | Frota | Sulco/pressão por telemetria (TPMS) | ⛔ | fornecedor e credencial | nenhuma P-xx registrada | — |
| 489 | SAL Security | Comunicação automática aos operadores e portabilidade direta a outro fornecedor | ⛔ | integração com destinatários / ANPD | nenhuma P-xx registrada | — |
| 526 | M25 Migração | Mapeamento real do LOCAVIA | ⛔ | aguarda formato de exportação do suporte | P-04* | P-04: Dono |
| 527 | M25 Migração | Importação de anexos (CNH, contratos assinados, fotos) | ⛔ | download em lote no LOCAVIA | P-04* | P-04: Dono |
| 586 | Lion (IA) | Áudio do cliente no WhatsApp | ⛔ | serviço de transcrição externo | nenhuma P-xx registrada | — |
| 686 | Frota | Valor de IPVA/licenciamento buscado na Sefaz/Detran-MT | ⛔ | integração e credencial | nenhuma P-xx registrada | — |
| 699 | Sinistros | Reembolso do prêmio de apólice cancelada | ⛔ | valor da seguradora; lançar à mão | nenhuma P-xx registrada | — |

### Dependente do proprietário (23)

| Linha | Módulo | Funcionalidade | Cat. | Motivo | Pendência | Quem resolve (PENDENCIAS) |
|---:|---|---|---|---|---|---|
| 34 | Societário | Cadastro dos demais CNPJs, sócios, regimes e documentos reais do grupo | ⛔ | dados que a empresa precisa informar na tela (P-16) — auditoria: P-16: a empresa cadastra na tela os demais CNPJs, sócios, regimes e documentos (dono). | P-16 | P-16: Dono e contador |
| 64 | Contratos | Continuação da numeração do LOCAVIA por CNPJ | ⛔ | modo base pronto; falta o último número de cada CNPJ (P-04) — auditoria: Último número de contrato do LOCAVIA em cada CNPJ (P-04) | P-04 | P-04: Dono |
| 146 | Faturamento | Migração da sequência de faturas do LOCAVIA | ⛔ | o mecanismo existe (aba Numeração); faltam os números finais de cada CNPJ (P-04) — auditoria: Mecanismo pronto (aba Numeração); faltam os números finais de fatura de cada CNPJ no LOCAVIA (P-04) — proprietário | P-04 | P-04: Dono |
| 193 | Compliance/LGPD | Prazos de guarda definidos e confirmados (contador/jurídico) | ⛔ | P-17: os prazos começam vazios; o dono, o contador e o jurídico preenchem na tela | P-17 | P-17: Dono, contador e jurídico |
| 259 | Marketplace/Franquias | Valores dos planos: taxa de adesão, mensalidade, royalty e base | ⛔ | campos prontos e vazios ("definir (P-22)"), nada inventado; test/licenciamento.test.js. Falta a SAL definir o modelo comercial (P-22) | P-22 | P-22: Dono e jurídico |
| 269 | Marketplace/Franquias | Contrato padrão de licenciamento/franquia | ⛔ | depende do jurídico (P-22) | P-22 | P-22: Dono e jurídico |
| 332 | SAL Security | Encarregado (DPO) e canal público do titular | ⛔ | decisão do dono/jurídico | P-29* | P-29: dono/jurídico |
| 340 | CRM | Programa de fidelidade | 🟡 | configurável, desligado até a SAL definir níveis — auditoria: Definir níveis e benefícios do programa de fidelidade (regra comercial do proprietário) | P-27* | P-27: dono |
| 356 | Comercial | Política de devolução antecipada e franquia por proteção | ⛔ | jurídico/dono — auditoria: Política de devolução antecipada e franquia por proteção (jurídico/proprietário) | P-30* | P-30: jurídico/dono |
| 393 | BI | Painéis em Power BI/Looker | ⛔ | decisão e credenciais | nenhuma P-xx registrada | — |
| 405 | Compras | Envio automático do pedido ao fornecedor | ⛔ | canal/remetente — auditoria: Canal e remetente oficiais para envio automático do pedido ao fornecedor (e-mail/WhatsApp da empresa) — dono define | P-68* | P-68: dono |
| 427 | Jurídico | Consulta automática ao Datajud (CNJ) | ⛔ | termo "não comercial": decisão do dono | P-33* | P-33: dono/jurídico |
| 462 | Governança | Canal de ética público (sem login) | ⛔ | decisão do dono | P-39* | P-39: dono + contador + jurídico |
| 469 | Precificação | Tarifa semanal/mensal na cotação (opção desligada) | 🟡 | periodTier; ligar é decisão do dono — auditoria: Ligar a tarifa semanal/mensal na cotação (decisão comercial do proprietário) | P-31*, P-41* | P-31: dono; P-41: dono |
| 470 | Comercial | Aprovação contando carros da Frota/unidade | ⛔ | decisão do dono — auditoria: Decidir se a aprovação deve contar carros da Frota/unidade | P-71* | P-71: dono |
| 512 | Financeiro | Reajuste de recorrente/contrato por índice (% informado por pessoa, aprovação humana, histórico) | 🟡 | 125 pronto, desligado até decisão do dono — src/fin-reajuste.js, perm financeiro.reajustar — auditoria: Pronto e testado, desligado até decisão do dono sobre reajuste (perm financeiro.reajustar) | P-48* | P-48: dono |
| 517 | SAL Security | Envios por WhatsApp de outras empresas (financeiro, vistoria, avisos de governança/GED) pelo número da principal | ⛔ | decisão do dono (P-49) | P-49 | P-49: dono |
| 529 | SAL OWNER | Regra padrão de repasse e repasse como conta a pagar | ⛔ | P-19 — auditoria: Regra padrão de repasse ao proprietário do veículo (P-19) | P-19 | P-19: Dono |
| 538 | M25 Migração | Importação de tarifas do sistema antigo | ⛔ | precificação é decisão do dono | nenhuma P-xx registrada | — |
| 551 | Financeiro | Fatura emitida cuja cobrança ligada vai para acordo (P-53) | 🟡 | 125 modo "avisar" ativo; "bloquear"/"cancelar fatura" disponíveis até decisão do dono — auditoria: P-53: modo "avisar" ativo; "bloquear"/"cancelar fatura" prontos até decisão do dono | P-53 | P-53: dono + Financeiro + contador |
| 585 | Lion (IA) | Lion responder financeiro do cliente (saldo, 2ª via) | ⛔ | decisão do dono e regra de identidade | P-56* | P-56: dono |
| 615 | SAL Security | Escopo por unidade em contabilidade, orçamento, jurídico e marketing | ⛔ | decisão do dono | P-55* | P-55: dono |
| 664 | SAL TENDER | Preço do contrato público aplicado direto na cotação | ⛔ | regra comercial — dono (P-61) — auditoria: Aplicar o preço do contrato público direto na cotação é regra comercial (P-61) | P-61 | P-61: dono (regra comercial) |

### Pendente de configuração (19)

| Linha | Módulo | Funcionalidade | Cat. | Motivo | Pendência | Quem resolve (PENDENCIAS) |
|---:|---|---|---|---|---|---|
| 48 | Atendimento | IA: sugerir/resumir resposta | ✅ | src/ai.js — pendente de configuração: chave do Claude em produção (auditoria 154) — auditoria: Chave da IA (Anthropic) em Ajustes › IA e geral. Sem chave: IA desligada com aviso claro (conferido no painel do Lion). | P-56* | P-56: dono |
| 49 | Atendimento | Fiscalização da qualidade e relatórios | ✅ | src/supervisor.js, src/reports.js — nota da IA depende da chave do Claude (auditoria 154) — auditoria: Nota da IA depende da chave da IA; relatórios (src/reports.js) funcionam sem ela e agora têm teste (test/154-auditoria-modulos.test.js). | P-56* | P-56: dono |
| 50 | Atendimento | Chat do site | ✅ | widget do ZapDesk nas 7 páginas do site (data-bottom, tela cheia no celular, falha silenciosa); docs/CHAT-DO-SITE.md; entra no ar com o modo "arquivos" do site e a opção ligada em Ajustes › Chat do site — auditoria: Ligar o Chat do site em Ajustes e publicar o site na hospedagem (equipe/proprietário) | P-70* | P-70: dono (terminal do hPanel, site-aluguenasal/deploy/no-servid… |
| 54 | Comercial | Lion cotando no WhatsApp | ✅ | src/lion/agent.js (desligado por padrão) — auditoria: Ligar o Lion no WhatsApp em Ajustes; depende da chave de IA configurada (credencial do proprietário) | P-56* | P-56: dono |
| 134 | Financeiro | Pix/boleto com baixa automática | 🟡 | gateway escolhido: Asaas (sal/GATEWAY-PAGAMENTO.md); src/pagamentos/ (migração 077), webhook autenticado e idempotente, test/pagamentos.test.js; falta o dono abrir a conta e colar a chave (P-05) — auditoria: Asaas pronto (webhook autenticado e idempotente); falta o proprietário abrir a conta e colar a chave em Ajustes › Integrações (P-05). Testado sem rede; nenhuma API real chamada. | P-05 | P-05: Dono (decisão comercial) |
| 149 | Faturamento | Boleto/Pix na fatura com baixa automática | 🟡 | bloco 💳 Cobrança na fatura e na página pública; baixa só com valor exato, divergência vai para conciliação; falta conta/chave do Asaas (P-05) — auditoria: Bloco 💳 Cobrança pronto na fatura e na página pública; falta conta/chave do Asaas (P-05) | P-05 | P-05: Dono (decisão comercial) |
| 318 | Financeiro | Boleto/Pix nas parcelas do acordo | ⛔ | P-05 — auditoria: Parcelas do acordo com boleto/Pix dependem da chave do Asaas (P-05) | P-05 | P-05: Dono (decisão comercial) |
| 341 | CRM | Convite automático de NPS após a devolução | ✅ | 098/109 — auditoria: Ligar o convite automático de NPS em Marketing | P-37* | P-37: dono/administrador |
| 353 | Comercial | Tarifa semanal/mensal e temporada na cotação | ✅ | 102: semanal/mensal opcional (desligada); temporadas na frente 110 — auditoria: Ligar a tarifa semanal/mensal é decisão do proprietário | P-31*, P-41*, P-46* | P-31: dono; P-41: dono |
| 389 | BI | Envio agendado só para pessoas autorizadas | 🟡 | envio real depende do SMTP/WhatsApp de produção — auditoria: SMTP e WhatsApp de produção configurados para o envio real (dono/equipe). | nenhuma P-xx registrada | — |
| 400 | Compras | Justificativa obrigatória (mín. 10 letras) ao escolher cotação que não é a mais barata | 🟡 | 125 pronto, desligado até decisão do dono — opção compras_justificativa_cotacao; test/frente125-opcoes.test.js — auditoria: Opção compras_justificativa_cotacao pronta e desligada; dono decide ligar (test/frente125-opcoes.test.js) | P-35* | P-35: dono/controladoria |
| 418 | Licitações | Feriados do órgão na contagem de dias úteis | ✅ | 108: suggested_feriados (opção) — auditoria: Ligar a opção e cadastrar os feriados em Horas úteis (equipe) | P-44* | P-44: dono |
| 444 | Marketing | Programa de indicação com benefício aprovado pela alçada | ✅ | mkt_referrals; vem desligado — auditoria: Ligar o programa de indicação e definir o benefício (proprietário) | P-37*, P-45* | P-37: dono/administrador; P-45: dono/admin |
| 445 | Marketing | Convite automático de NPS depois da devolução | ✅ | npsTick; desligado por padrão — auditoria: Ligar o convite automático de NPS em Marketing | P-37* | P-37: dono/administrador |
| 467 | Comercial | Mapa de disponibilidade pela Frota e por unidade (opção desligada) | ✅ | src/rent/config.js — auditoria: Ligar o mapa pela Frota/unidade em Locações › Opções | P-41*, P-71* | P-41: dono; P-71: dono |
| 471 | Comercial | Temporadas aplicadas na cotação | 🟡 | 110 cotação; 115 prorrogação/devolução/troca — opção desligada por padrão; ligar exige precos.aprovar (auditoria 151) — auditoria: Ligar "temporada na cotação" em Locações › Opções (decisão comercial do proprietário) | P-31*, P-46* | P-31: dono |
| 514 | Pagamentos | Estorno iniciado pelo sistema (devolver pelo Asaas) | ⛔ | P-05 (chave do Asaas) — auditoria: Estorno pelo Asaas: depende da chave (P-05) | P-05 | P-05: Dono (decisão comercial) |
| 516 | Locações | Temporada nas diárias extras por atraso (fechamento) | 🟡 | 121 (src/rent/fechamento.js) — mesma opção de temporada, desligada por padrão (auditoria 151) — auditoria: Mesma opção da linha "Temporadas aplicadas na cotação" | P-31*, P-46* | P-31: dono |
| 668 | SAL Security | img-src sem https: (foto do modelo por arquivo) | 🟡 | 148 envio por arquivo pronto; tirar https: quando não restar modelo com foto por endereço (P-62) — auditoria: P-62: trocar as fotos de modelo por endereço por arquivo; depois tirar https: do img-src. | P-62 | P-62: equipe comercial |

## 6. Publicações de 21/12/2026 (frente 150 e auditorias 151–155)

Com as linhas de 21/12 na tabela de Publicações, nenhuma funcionalidade ✅ ficou como só "testada" ou só "implementada". Entraram como publicadas: frente 150 em `a6af969` (21/12 01h03; a tabela registra "no ar às 01h14", rota nova respondendo 401) e auditorias 151–155 em `71bae9d` (21/12 01h26; QA visual integrado 197 telas, 0 problemas). A coordenação informou ainda a conferência no ar às 01h39 (md5 de css/frota.css e login em produção) e a publicação de `f49af24` às 01h41 (só o texto do campo de código no login, sem funcionalidade do catálogo); esses dois dados vieram da coordenação e não estavam na tabela na hora da leitura.

| Linha | Módulo | Funcionalidade | Situação | Publicação | Teste |
|---:|---|---|---|---|---|
| 685 | Frota | Prêmio da apólice coletiva repartido por carro | publicada | `a6af969` | `test/frente150-apolice-coletiva.test.js` |
| 693 | Frota | Apólice coletiva: prêmio dividido automaticamente entre os carros (mesmo valor na Rentabilidade, TCO, BI e Precificação) | publicada | `a6af969` | `test/frente150-apolice-coletiva.test.js` |
| 694 | Frota | Quadro "Divisão do prêmio por carro" na apólice, com CSV | publicada | `a6af969` | `test/frente150-apolice-coletiva.test.js` |
| 695 | Frota | Documento de seguro ligado à apólice, aviso de provável duplicado e botão para ligar | publicada | `a6af969` | `test/frente150-apolice-coletiva.test.js` |
| 696 | Frota | Conta a pagar do prêmio nunca é custo do carro (mesmo com placa) | publicada | `a6af969` | `test/frente150-apolice-coletiva.test.js` |
| 697 | Frota | Parcela do prêmio lançada à mão no Financeiro com placa reconhecida como pagamento da apólice | não implementada | `a6af969` | sem teste |
| 698 | Frota | Lista geral de documentos duplicados com apólice na aba Documentos e chaves | não implementada | `a6af969` | sem teste |
| 699 | Sinistros | Reembolso do prêmio de apólice cancelada | dependente de terceiro | `a6af969` | sem teste |
| 704 | Contabilidade | Baixa com juros/multa ou desconto contabilizada com a diferença em conta própria (sem resto em Clientes/Fornecedores) | publicada | `71bae9d` | `test/frente152-consistencia-fin-contabil.test.js` |
| 705 | Contabilidade | Divergências: baixa sem conta que ganhou movimentação de caixa; valor alterado depois de contabilizado | publicada | `71bae9d` | `test/frente152-consistencia-fin-contabil.test.js` |
| 706 | Contabilidade | Conferência automatizada Caixa × balancete × Financeiro × DRE × BI | publicada | `71bae9d` | `test/frente152-consistencia-fin-contabil.test.js` |
| 707 | Contabilidade | Adiantamentos/reembolsos rateados classificados por categoria e conta de adiantamento | não implementada | `71bae9d` | sem teste |
| 708 | Frota/Suprimentos | Rotas de reprovação, transferência, chaves, preventiva, pneus, recall, venda, sinistro, pedágio e patrimônio testadas por HTTP com permissã… | publicada | `71bae9d` | `test/auditoria153-operacao-http.test.js` |
| 709 | Multiempresa | Varredura automática de todas as rotas GET (empresa do grupo e licenciado) | publicada | `71bae9d` | `test/154-auditoria-multiempresa.test.js` |
| 710 | Multiempresa | Setores da SAL escondidos da empresa de licenciado (RH, Tarefas, Qualidade, Lion) | publicada | `71bae9d` | `test/154-auditoria-modulos.test.js` |
| 712 | Governança | Manual de operação do dia a dia por módulo (não técnico) | publicada | `71bae9d` | sem teste |
| 713 | Governança | Manual administrativo (permissões, opções desligadas, integrações, 2FA, auditoria) | publicada | `71bae9d` | sem teste |
| 714 | Governança | Documentação de backup, recuperação e rollback | publicada | `71bae9d` | sem teste |
| 715 | Governança | Lista de integrações operacionais e dependências externas | publicada | `71bae9d` | sem teste |
| 716 | Comercial/Portais | Auditoria final 151: isolamento entre empresas, permissões e Minha conta pelo servidor de verdade; site sem diálogo nativo | publicada | `71bae9d` | `test/151-auditoria-comercial.test.js`, `test/151-site-paginas.test.js` |

Linhas 697, 698 (⬜), 699 e 707 aparecem acima porque pertencem à frente 150/152, mas a situação delas continua sendo a do catálogo (não implementada / dependente).

## 7. Divergências encontradas entre as fontes

- **70 funcionalidades do catálogo não têm registro nas auditorias 151–154** (comparação pelo par módulo + funcionalidade). São sobretudo Licenciamento/Marketplace, Central de integrações, Logística, itens de UX/UI da onda 3 e os itens da frente 150 e da auditoria final, acrescentados ou renomeados depois. Para elas a situação vem só do catálogo e do teste citado. Linhas: 240, 241, 253, 254, 255, 256, 257, 258, 259, 260, 261, 262, 263, 264, 265, 266, 267, 268, 269, 270, 271, 272, 273, 274, 275, 276, 277, 278, 279, 286, 345, 492, 554, 555, 557, 565, 616, 617, 618, 619, 620, 621, 649, 650, 655, 656, 657, 658, 659, 670, 671, 693, 694, 695, 696, 697, 698, 699, 705, 706, 707, 708, 709, 710, 711, 712, 713, 714, 715, 716.
- Linha 685 ("Prêmio da apólice coletiva repartido por carro"): a auditoria 153 registrou "dependente do proprietário" (P-64 ainda em aberto naquele momento); depois o dono decidiu a P-64 e a frente 150 implementou (catálogo ✅, `test/frente150-apolice-coletiva.test.js`). Aqui vale o catálogo atual: **publicada** em `a6af969`.
- Linhas 503, 548 e 606 (⬜): a auditoria classificou como "dependente do proprietário"; pela regra 1 ficam como **não implementada** (não há código), com a decisão do dono indicada no motivo (P-49/P-52/P-54).
- Linha 50 ("Chat do site"): a auditoria 154 marcou "implementada e testada" e a 151 "pendente de configuração" (ligar em Ajustes e publicar o site). Vale a mais restritiva: **pendente de configuração**.
- Linha 556 (⛔ "Busca automática do índice"): a auditoria 152 registra "não implementada" (de propósito: o percentual é informado por pessoa); mantida assim.
- As auditorias registram "publicada: sim (branch de integração)". Este relatório usa o critério mais estrito pedido (main + linha na tabela de Publicações), por isso os números de "publicada" daqui não são os mesmos das auditorias.

## 8. Tabela completa por funcionalidade

Linha = número da linha em `sal/CATALOGO-MODULOS.md` nesta data. Evidência = teste automatizado citado (catálogo ou auditoria), commit de publicação, pendências e auditoria de origem.

| Linha | Módulo | Funcionalidade | Cat. | Situação | Evidência |
|---:|---|---|---|---|---|
| 24 | Governança | Pasta do projeto, LEIA-ME, missões e pendências | ✅ | publicada | publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 25 | Governança | Relatório automático a cada 2 dias | ✅ | publicada | publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 26 | Governança | Integração contínua (testes em todo push) | ✅ | publicada | teste: `test/docker-imagem.test.js`; publicação: `d551175` (20/12/2026 20h18); auditoria 154 |
| 27 | Governança | Janela de publicação (horário de Cuiabá) com verificação | ✅ | publicada | publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 28 | Governança | Painel da diretoria (indicadores consolidados) | ✅ | publicada | teste: `test/diretoria.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 29 | Governança | Aprovação em alçadas (diretoria/controladoria) | ✅ | publicada | teste: `test/alcadas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 30 | Governança | Segregação: ninguém aprova o próprio pedido (admin pode, marcado como autoaprovada e conferido no painel da Diretoria) | ✅ | publicada | teste: `test/alcadas.test.js`, `test/diretoria.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 31 | Societário | Cadastro das empresas do grupo (CNPJs, sócios, quadro societário) | ✅ | publicada | teste: `test/empresas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 32 | Societário | Documentos societários com vencimentos (contrato social, procurações, alvarás) | ✅ | publicada | teste: `test/empresas.test.js`, `test/governanca-gestao.test.js`, `test/tender-licitacoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 33 | Societário | Carga inicial da empresa padrão da SAL a partir dos dados do contrato | ✅ | publicada | teste: `test/empresas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 34 | Societário | Cadastro dos demais CNPJs, sócios, regimes e documentos reais do grupo | ⛔ | dependente do proprietário | P-16; auditoria 154 |
| 35 | Multiempresa | Isolamento de dados por empresa (company_id) | ✅ | publicada | teste: `test/core-presenca-contabil.test.js`, `test/migracao-importador.test.js`, `test/146-frota-rent-r3.test.js` (+3); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 36 | Multiempresa | Cadastro de unidades/filiais ligadas a um CNPJ, com usuários por unidade | ✅ | publicada | teste: `test/empresas.test.js`, `test/146-frota-rent-r3.test.js`, `test/assistencia24h.test.js` (+2); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 37 | Multiempresa | Permissões por unidade aplicadas aos dados dos módulos (frota, financeiro, tarefas…) | ✅ | publicada | teste: `test/painel-unidade.test.js`, `test/escopo-modulos.test.js`, `test/isolamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 38 | Multiempresa | Escolha do CNPJ emissor nos documentos (contrato, fatura) | ✅ | publicada | teste: `test/contrato-emissor.test.js`, `test/143-comercial-r2.test.js`, `test/146-frota-rent-r3.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 39 | Multiempresa | Teste automatizado de isolamento entre empresas | ✅ | publicada | teste: `test/isolamento.test.js`, `test/154-auditoria-multiempresa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 40 | Multiempresa | Troca de empresa ativa pelo usuário (multi-CNPJ) | ✅ | publicada | teste: `test/multiempresa-ativa.test.js`, `test/multiempresa-ativa-unit.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 154 |
| 41 | CRM | Cadastro único PF/PJ por CPF/CNPJ | ✅ | publicada | teste: `test/crm.test.js`, `test/e2e-locacao.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 42 | CRM | Funil de vendas (leads) e lembretes | ✅ | publicada | teste: `test/crm.test.js`, `test/143-comercial-r2.test.js`, `test/146-frota-rent-r3.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 43 | CRM | Condutores adicionais | ✅ | publicada | teste: `test/portais.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 44 | CRM | Documentos do cliente com aprovação (LION DOCS) | ✅ | publicada | teste: `test/docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 45 | CRM | Histórico 360º (conversas, reservas, contratos, financeiro, multas) | ✅ | publicada | teste: `test/crm-360.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 46 | CRM | Segmentação e campanhas | ✅ | publicada | teste: `test/crm-segmentos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 47 | Atendimento | WhatsApp multiatendente com filas, setores e protocolos | ✅ | publicada | teste: `test/robot.test.js`, `test/encaminhamento.test.js`, `test/sobras3-atendimento.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 48 | Atendimento | IA: sugerir/resumir resposta | ✅ | pendente de configuração | teste: `test/154-auditoria-modulos.test.js`, `test/ia-estado.test.js`; auditoria 154 |
| 49 | Atendimento | Fiscalização da qualidade e relatórios | ✅ | pendente de configuração | teste: `test/avaliacao.test.js`, `test/154-auditoria-modulos.test.js`; auditoria 154 |
| 50 | Atendimento | Chat do site | ✅ | pendente de configuração | teste: `test/webchat.test.js`, `test/147-csp-paginas.test.js`, `test/151-site-paginas.test.js`; auditoria 151/154 |
| 51 | Atendimento | WhatsApp API oficial | ⛔ | dependente de terceiro | auditoria 154 |
| 52 | Comercial | Cotação pela tabela de preços | ✅ | publicada | teste: `test/pricing.test.js`, `test/pricing-temporada.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 53 | Comercial | Pedido de reserva com aprovação humana | ✅ | publicada | teste: `test/reservations.test.js`, `test/e2e-locacao.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 54 | Comercial | Lion cotando no WhatsApp | ✅ | pendente de configuração | teste: `test/lion-agent.test.js`; auditoria 151 |
| 55 | Comercial | Disponibilidade por categoria | ✅ | publicada | teste: `test/rent-locacoes.test.js`, `test/lion-correcoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 56 | Comercial | Reserva online pelo site com pagamento | 🟡 | dependente de terceiro | teste: `test/reserva-pagamento.test.js`; P-05; auditoria 151 |
| 57 | Comercial | Check-out/check-in de locação ligados à reserva | ✅ | publicada | teste: `test/checkout-reserva.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 58 | Contratos | Emissão com texto congelado e hash | ✅ | publicada | teste: `test/contracts.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 59 | Contratos | Aceite eletrônico por link e upload do contrato assinado em papel | ✅ | publicada | teste: `test/contracts.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 60 | Contratos | Numeração base/renovação (3218/1, 3218/2) | ✅ | publicada | teste: `test/contratos-numeracao.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); P-04; auditoria 151 |
| 61 | Contratos | Renovação ≠ aditivo: aditivo contratual como documento próprio | ✅ | publicada | teste: `test/contratos-vencimento.test.js`, `test/contrato-emissor.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 62 | Contratos | Alerta de contratos a vencer e fluxo de renovação | ✅ | publicada | teste: `test/contratos-vencimento.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 63 | Contratos | Assinatura digital (Clicksign) | ⛔ | dependente de terceiro | auditoria 151 |
| 64 | Contratos | Continuação da numeração do LOCAVIA por CNPJ | ⛔ | dependente do proprietário | teste: `test/contratos-numeracao.test.js`; P-04; auditoria 151 |
| 65 | Frota | Cadastro de veículos, situação e filial | ✅ | publicada | teste: `test/frota.test.js`, `test/e2e-frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 66 | Frota | Com quem está o carro (saída/devolução) | ✅ | publicada | teste: `test/frota.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 67 | Frota | Pendências e agenda (revisão, IPVA, licenciamento, seguro) | ✅ | publicada | teste: `test/frota.test.js`, `test/frente141-frota-pendencias-lote.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 68 | Frota | Importação de planilha | ✅ | publicada | teste: `test/frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 69 | Frota | Rentabilidade por carro | ✅ | publicada | teste: `test/rentabilidade.test.js`, `test/146-frota-rent-r3.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 70 | Patrimônio | Ativos não veiculares, depreciação e baixa/venda | ✅ | publicada | teste: `test/patrimonio.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 71 | Patrimônio | Cadastro de bens não veiculares: código patrimonial sequencial por empresa, categoria, CNPJ dono, unidade, responsável, localização, aquisição, fornecedor/nota, série, vínculo opcional com pedido de… | ✅ | publicada | teste: `test/patrimonio.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 72 | Patrimônio | Foto, nota fiscal, termo assinado e comprovante de baixa anexados cifrados (pasta no backup dos arquivos) | ✅ | publicada | teste: `test/patrimonio.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 73 | Patrimônio | Depreciação linear mensal com vida útil e residual por bem, padrão por categoria editável, taxas da IN RFB 1.700/2017 só como referência (P-18), valor contábil e tabela mês a mês | ✅ | publicada | teste: `test/patrimonio.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 74 | Patrimônio | Lançamento contábil mensal da depreciação só por ação humana, como rascunho na Contabilidade, idempotente por bem/mês | ✅ | publicada | teste: `test/patrimonio.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 75 | Patrimônio | Baixa e venda (venda, perda, furto, doação, sucata) com ganho/perda de capital, anexo e sem apagar | ✅ | publicada | teste: `test/patrimonio.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 76 | Patrimônio | Transferência entre unidades/responsáveis/locais com histórico e termo de responsabilidade imprimível | ✅ | publicada | teste: `test/patrimonio.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 77 | Patrimônio | Inventário conferível por unidade (conferido/não encontrado com data) e etiqueta imprimível com código em texto grande e QR | ✅ | publicada | teste: `test/patrimonio.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 78 | Patrimônio | Permissões patrimonio.ver e patrimonio.gerenciar (só pessoas), audit(), isolamento por empresa, Lion só consulta; relatórios CSV e cartão no Painel | ✅ | publicada | teste: `test/patrimonio.test.js`, `test/isolamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 79 | Patrimônio | Lançamento contábil da baixa/venda (ganho/perda) e escopo por unidade para funcionário restrito | ✅ | publicada | teste: `test/patrimonio-baixa-escopo.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 80 | Manutenção | Lançamento de manutenção com custo e próxima revisão | ✅ | publicada | teste: `test/frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 81 | Manutenção | Agendamento pelo robô (MNT-) | ✅ | publicada | teste: `test/manutencao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 82 | Manutenção | Ordem de serviço com oficina, orçamento e aprovação | ✅ | publicada | teste: `test/manutencao-os.test.js`, `test/e2e-frota.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 83 | Manutenção | Orçamento com itens (peça/serviço, quantidade, valor) e aprovação só humana, registrando quem e quando | ✅ | publicada | teste: `test/manutencao-os.test.js`, `test/e2e-frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 84 | Manutenção | Carro indisponível enquanto a OS está em execução | ✅ | publicada | teste: `test/manutencao-os.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 85 | Manutenção | Anexos da OS (orçamento, nota, fotos) cifrados e no backup | ✅ | publicada | teste: `test/manutencao-os.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 86 | Manutenção | Custo da OS na rentabilidade e conta a pagar em aberto no Financeiro | ✅ | publicada | teste: `test/manutencao-os.test.js`, `test/e2e-frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 87 | Manutenção | Alerta de revisão por km/data com atalho para abrir a OS; histórico de OS no veículo; cartão no Painel | ✅ | publicada | teste: `test/manutencao-os.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 88 | Manutenção | Assistência 24h (fluxo de atendimento) | ✅ | publicada | teste: `test/assistencia24h.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 89 | Vistoria | Vistoria com fotos, comparação e envio ao cliente | ✅ | publicada | teste: `test/vistoria.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 90 | Compras | Pedido de compra, cotação de fornecedores e aprovação | ✅ | publicada | teste: `test/compras-estoque.test.js`, `test/e2e-frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 91 | Compras | Aprovação só humana, com quem/quando/valor e recusa se a requisição mudou | ✅ | publicada | teste: `test/compras-estoque.test.js`, `test/e2e-frota.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 92 | Compras | Recebimento total/parcial com entrada no estoque e conta a pagar em aberto | ✅ | publicada | teste: `test/compras-estoque.test.js`, `test/e2e-frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 93 | Compras | Leitura do XML da NF-e enviado pela pessoa para conferir o recebimento | ✅ | publicada | teste: `test/compras-estoque.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 94 | Compras | Importação/manifestação de NF-e direto da SEFAZ | ⛔ | dependente de terceiro | P-11; auditoria 153 |
| 95 | Estoque | Itens, entradas e saídas, estoque mínimo | ✅ | publicada | teste: `test/compras-estoque.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 96 | Estoque | Custo médio ponderado e saldo nunca negativo sem autorização humana | ✅ | publicada | teste: `test/compras-estoque.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 97 | Estoque | Peça do estoque usada na OS com custo no carro (rentabilidade sem contar duas vezes) | ✅ | publicada | teste: `test/compras-estoque.test.js`, `test/e2e-frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 98 | Estoque | Anexos de compras cifrados e no backup | ✅ | publicada | teste: `test/compras-estoque.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 99 | Fornecedores | Cadastro, análise, aprovação e bloqueio | ✅ | publicada | teste: `test/portal.test.js`, `test/portal-empresa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151/153 |
| 100 | Fornecedores | Portal do fornecedor (pedidos, documentos, financeiro) | ✅ | publicada | teste: `test/portal.test.js`, `test/portal-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151/153 |
| 101 | Fornecedores | Avaliação de fornecedores | ✅ | publicada | teste: `test/compras-avaliacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 102 | Multas | Lançamento, identificação do condutor e prazo | ✅ | publicada | teste: `test/multas.test.js`, `test/e2e-frota.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 103 | Multas | Repasse ao cliente | ✅ | publicada | teste: `test/multas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 104 | Multas | Consulta automática SENATRAN/DETRAN | ⛔ | dependente de terceiro | auditoria 153 |
| 105 | Sinistros | Registro de sinistro com fotos, B.O., franquia e andamento | ✅ | publicada | teste: `test/sinistros.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 106 | Sinistros | Ligação com cliente (CRM), saída da Frota, contrato/reserva e OS do conserto (M09) | ✅ | publicada | teste: `test/sinistros.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 107 | Sinistros | Decisões com dinheiro só humanas (indenização, cobrar cliente) e conta a receber em aberto | ✅ | publicada | teste: `test/sinistros.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 108 | Sinistros | Carro "Sinistrado" (indisponível) na Frota | ✅ | publicada | teste: `test/sinistros.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 109 | Sinistros | Anexos (fotos, B.O., laudos) cifrados e no backup | ✅ | publicada | teste: `test/sinistros.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 110 | Seguros | Apólices, vigência, coberturas e acionamentos | ✅ | publicada | teste: `test/sinistros.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 111 | Seguros | Alerta de apólices vencendo / vencidas sem renovação (lista e Painel) | ✅ | publicada | teste: `test/sinistros.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 112 | Seguros | Conta a pagar do prêmio em aberto no Financeiro, sem contar duas vezes | ✅ | publicada | teste: `test/sinistros.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 113 | Seguros | Integração com seguradoras/corretoras (aviso de sinistro, boletos) | ⛔ | dependente de terceiro | auditoria 153 |
| 114 | Licitações | Funil de licitações | ✅ | publicada | teste: `test/licitacoes.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 115 | Licitações | Contratos públicos, aditivos, reajustes, notas e atraso | ✅ | publicada | teste: `test/licitacoes.test.js`, `test/tender-licitacoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 116 | Licitações | Certidões com validade | ✅ | publicada | teste: `test/licitacoes.test.js`, `test/tender-licitacoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 117 | Financeiro | Cobranças e pagamentos por CPF/CNPJ | ✅ | publicada | teste: `test/financeiro.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 118 | Financeiro | Importação de planilha | ✅ | publicada | teste: `test/financeiro.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 119 | Financeiro | Lembrete automático de cobrança | ✅ | publicada | teste: `test/avisos.test.js`, `test/financeiro.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 120 | Financeiro | Financeiro do cliente/fornecedor no site | ✅ | publicada | teste: `test/financeiro.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 121 | Financeiro | Contas bancárias, caixa e conciliação | ✅ | publicada | teste: `test/caixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 122 | Financeiro | Fluxo de caixa projetado | ✅ | publicada | teste: `test/caixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 123 | Financeiro | Contas (corrente, poupança, caixa, aplicação, cartão) por CNPJ com saldo inicial; saldo = inicial + movimentações | ✅ | publicada | teste: `test/caixa.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 124 | Financeiro | Entradas/saídas com categoria gerencial e centro de custo | ✅ | publicada | teste: `test/caixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 125 | Financeiro | Transferência entre contas (duas movimentações ligadas, total mantido) | ✅ | publicada | teste: `test/caixa.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 126 | Financeiro | Estorno sem apagar (movimentação inversa, original marcada, auditado; reabre a cobrança baixada) | ✅ | publicada | teste: `test/caixa.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 127 | Financeiro | Baixa de cobrança/pagamento escolhendo a conta (atômica; sem conta continua como antes) | ✅ | publicada | teste: `test/caixa.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 128 | Financeiro | Importação de extrato OFX e CSV/XLSX sem duplicar (FITID por conta) | ✅ | publicada | teste: `test/caixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 129 | Financeiro | Conciliação com sugestões (valor exato, data ±3 dias; movimentação ou cobrança em aberto), confirmar/lançar/ignorar/desfazer | ✅ | publicada | teste: `test/caixa.test.js`, `test/e2e-faturamento-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 130 | Financeiro | Plano de categorias gerencial de locadora, editável | ✅ | publicada | teste: `test/caixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 131 | Financeiro | Fluxo projetado 30/60/90/180 dias, diário/semanal/mensal, por conta/CNPJ, realizado, vencidos à parte, alerta de saldo negativo, gráfico SVG e tabela | ✅ | publicada | teste: `test/caixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 132 | Financeiro | Saldo das contas e menor saldo em 30 dias no Painel do gestor | ✅ | publicada | teste: `test/caixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 133 | Financeiro | Extrato direto do banco (API/Open Finance, busca automática) | ⛔ | dependente de terceiro | P-05; auditoria 152 |
| 134 | Financeiro | Pix/boleto com baixa automática | 🟡 | pendente de configuração | teste: `test/pagamentos.test.js`; P-05; auditoria 152 |
| 135 | Faturamento | Fatura interna com numeração própria por CNPJ | ✅ | publicada | teste: `test/faturamento.test.js`, `test/e2e-faturamento-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 136 | Faturamento | Continuação da numeração por CNPJ informada pelo administrador (recusa voltar ou reaproveitar) | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 137 | Faturamento | Itens, desconto e totais calculados no servidor | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 138 | Faturamento | Escolha do CNPJ emissor, cliente por CPF/CNPJ com busca no CRM, placa, competência e contrato | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 139 | Faturamento | Fatura impressa/PDF congelada com dados do CNPJ emissor e código SHA-256 (observações internas nunca saem) | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 140 | Faturamento | Cobrança no Financeiro criada, cancelada e paga junto com a fatura | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 141 | Faturamento | Baixa da fatura com recibo automático do saldo | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 142 | Faturamento | Recibo separado de fatura e de nota fiscal (numeração própria, avulso ou da fatura até o saldo, valor por extenso, cancelamento com motivo) | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 143 | Faturamento | Registro de nota fiscal já emitida (número, série, data, código, valor, PDF/XML cifrado, anulação do registro) | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 144 | Faturamento | Filtros, cartões (a receber, vencidas, emitido e recebido no mês, por CNPJ) e cartão no Painel do gestor | ✅ | publicada | teste: `test/faturamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 145 | Faturamento | Permissões próprias (só pessoas; Lion nunca emite/cancela) e isolamento entre empresas | ✅ | publicada | teste: `test/faturamento.test.js`, `test/e2e-faturamento-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 146 | Faturamento | Migração da sequência de faturas do LOCAVIA | ⛔ | dependente do proprietário | P-04; auditoria 152 |
| 147 | Faturamento | Emissão eletrônica de NFS-e a partir da fatura | ⛔ | dependente de terceiro | P-11; auditoria 152 |
| 148 | Faturamento | Envio da fatura ao cliente (WhatsApp/e-mail) | ✅ | publicada | teste: `test/faturamento-estorno-envio.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 149 | Faturamento | Boleto/Pix na fatura com baixa automática | 🟡 | pendente de configuração | teste: `test/pagamentos.test.js`; P-05; auditoria 152 |
| 150 | Contratos/Frota | Caução no cartão (pré-autorização) na saída do carro, captura total/parcial com motivo ou liberação por pessoa | 🟡 | dependente de terceiro | teste: `test/caucao.test.js`; P-05; auditoria 151/153 |
| 151 | Faturamento | Estorno de baixa (desfazer fatura paga) | ✅ | publicada | teste: `test/faturamento-estorno-envio.test.js`, `test/correcoes122-fatura-baixa.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 152 | Contabilidade | Plano de contas e lançamentos contábeis | ✅ | publicada | teste: `test/contabilidade.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 153 | Contabilidade | Geração assistida de lançamentos a partir do Financeiro, caixa e faturamento | ✅ | publicada | teste: `test/contabilidade.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 154 | Contabilidade | Fechamento do mês por CNPJ | ✅ | publicada | teste: `test/contabilidade.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 155 | Contabilidade | DRE e balancete | ✅ | publicada | teste: `test/contabilidade.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 156 | Contabilidade | Exportação para o contador | 🟡 | dependente de terceiro | teste: `test/contabilidade.test.js`; P-18; auditoria 152 |
| 157 | Contabilidade | Permissões só humanas e isolamento por empresa | ✅ | publicada | teste: `test/contabilidade.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 158 | Contabilidade | Escrituração oficial e transmissão (SPED Contábil/ECD, ECF) | ⛔ | dependente de terceiro | auditoria 152 |
| 159 | Contabilidade | Depreciação, provisões e encerramento do resultado automáticos | ✅ | publicada | teste: `test/contabilidade-encerramento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); P-18; auditoria 152 |
| 160 | Fiscal | Regime tributário por CNPJ e período (Simples, Presumido, Real) | ✅ | publicada | teste: `test/empresas.test.js`, `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); P-11, P-16; auditoria 152 |
| 161 | Fiscal | Tabelas tributárias versionadas (Simples por anexo, Presumido, Real referência, ISS por município, IBS/CBS) | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 162 | Fiscal | Tipos de receita (compõe receita bruta, ISS, anexo do Simples) e tipo nos itens das faturas | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 163 | Fiscal | Apuração estimada mensal/trimestral por CNPJ conforme o regime do período | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 164 | Fiscal | Fotografia da apuração (rascunho → conferido por pessoa; nunca "pago") | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 165 | Fiscal | Guias pagas (registro manual, comprovante cifrado) e diferença estimado × pago | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 166 | Fiscal | Calendário de obrigações por regime com alerta no Painel | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 167 | Fiscal | Transição IBS/CBS | 🟡 | dependente de terceiro | teste: `test/fiscal.test.js`; auditoria 152 |
| 168 | Fiscal | Permissões só humanas e isolamento por empresa | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 169 | Fiscal | Emissão de NFS-e | ⛔ | dependente de terceiro | P-11; auditoria 152 |
| 170 | Fiscal | Geração de DAS/DARF e transmissão de declarações (PGDAS-D, DCTFWeb, EFD, ECF) | ⛔ | dependente de terceiro | auditoria 152 |
| 171 | RH | Cadastro de colaboradores e documentos | ✅ | publicada | teste: `test/rh.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 172 | RH | Dados sensíveis só para quem gerencia o RH (CPF, salário, banco cifrado) | ✅ | publicada | teste: `test/rh.test.js`, `test/e2e-pessoas-governanca.test.js`, `test/escopo-modulos.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 173 | RH | Alertas de CNH/ASO e documentos vencendo | ✅ | publicada | teste: `test/rh.test.js`, `test/empresas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 174 | RH | Férias: períodos aquisitivos, saldo, concessivo e aprovação humana | ✅ | publicada | teste: `test/rh.test.js`, `test/people-gestao.test.js`, `test/rh-ferias.test.js` (+2); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 175 | RH | Férias conforme a CLT (arts. 130, 133–137, 143, 145) e recesso do estágio (Lei 11.788, art. 13) | ✅ | publicada | teste: `test/rh-ferias.test.js`, `test/rh.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 176 | RH | Afastamentos, atestados, licenças e faltas | ✅ | publicada | teste: `test/rh.test.js`, `test/e2e-pessoas-governanca.test.js`, `test/people-gestao.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 177 | RH | Ponto: importação de arquivo e resumo mensal de horas | ✅ | publicada | teste: `test/rh.test.js`, `test/escopo-modulos.test.js`, `test/people-gestao.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 178 | RH | Horas extras e banco de horas | ✅ | publicada | teste: `test/rh-banco-horas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 179 | RH | Ponto eletrônico certificado (REP/AFD, Portaria MTP 671/2021) | ⬜ | não implementada | auditoria 154 |
| 180 | RH | Folha de pagamento | ⬜ | não implementada | auditoria 154 |
| 181 | Jurídico | Processos judiciais/administrativos com prazos e andamentos | ✅ | publicada | teste: `test/juridico.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 182 | Jurídico | Prazos e audiências com alerta (vencidos, 7 dias) e tarefa para o responsável | ✅ | publicada | teste: `test/juridico.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 183 | Jurídico | Custos, honorários, acordos e condenações com lançamento em aberto no Financeiro | ✅ | publicada | teste: `test/juridico.test.js`, `test/frente137-qualidade.test.js`, `test/tender-licitacoes.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 184 | Jurídico | Documentos e peças cifrados, ligação com contrato, sinistro e multa | ✅ | publicada | teste: `test/juridico.test.js`, `test/146-frota-rent-r3.test.js`, `test/2fa-whatsapp.test.js` (+2); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 185 | Jurídico | Modelos de documentos jurídicos | ✅ | publicada | teste: `test/juridico.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 186 | Jurídico | Permissões só humanas e isolamento por empresa | ✅ | publicada | teste: `test/juridico.test.js`, `test/143-comercial-r2.test.js`, `test/146-frota-rent-r3.test.js` (+2); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 187 | Jurídico | Integração com tribunais (PJe, intimações, Diário Oficial) | ⛔ | dependente de terceiro | auditoria 154 |
| 188 | Jurídico | Cálculo automático de prazos processuais (dias úteis, feriados forenses) | ✅ | publicada | teste: `test/juridico-prazos.test.js`, `test/core-horas-uteis.test.js`, `test/tender-licitacoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 189 | Compliance/LGPD | Consentimento, relatório do titular e anonimização | ✅ | publicada | teste: `test/lgpd.test.js`, `test/compliance.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 190 | Compliance/LGPD | Registro de auditoria das ações | ✅ | publicada | teste: `test/seguranca-auditoria-r3.test.js`, `test/e2e-137-fluxos.test.js`; publicação: `40c513f` (19/12/2026 00h53); auditoria 154 |
| 191 | Compliance/LGPD | Matriz de riscos (probabilidade × impacto, nível, mapa de calor 5×5, revisão periódica, tarefa de mitigação, histórico) | ✅ | publicada | teste: `test/compliance.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 192 | Compliance/LGPD | Políticas de retenção configuráveis por categoria de dado com relatório do que passou do prazo (sem apagar nada) | ✅ | publicada | teste: `test/compliance.test.js`, `test/sal-docs.test.js`, `test/seguranca-r2-lgpd.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 193 | Compliance/LGPD | Prazos de guarda definidos e confirmados (contador/jurídico) | ⛔ | dependente do proprietário | P-17; auditoria 154 |
| 194 | Compliance/LGPD | Registro de incidentes de segurança/LGPD (comunicação à ANPD só registrada) | ✅ | publicada | teste: `test/compliance.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 195 | Tecnologia/Segurança | Login com bloqueio por tentativas e sessões | ✅ | publicada | teste: `test/security.test.js`, `test/seguranca-login.test.js`, `test/inatividade.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 196 | Tecnologia/Segurança | Permissões por função e por pessoa | ✅ | publicada | teste: `test/security.test.js`, `test/seguranca-rotas.test.js`, `test/154-auditoria-modulos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 197 | Tecnologia/Segurança | Permissões por setor e unidade | ✅ | publicada | teste: `test/isolamento.test.js`, `test/escopo-modulos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 198 | Tecnologia/Segurança | Criptografia de documentos e segredos | ✅ | publicada | teste: `test/segredos.test.js`, `test/docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 199 | Tecnologia/Segurança | Backup do banco e dos arquivos com chaves de recuperação | ✅ | publicada | teste: `test/backup-arquivos.test.js`, `test/system.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 200 | Tecnologia/Segurança | Autenticação em dois fatores para a equipe | ✅ | publicada | teste: `test/compliance-login.test.js`, `test/compliance.test.js`, `test/2fa-whatsapp.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 201 | Tecnologia/Segurança | 2FA obrigatória para administradores | ✅ | publicada | teste: `test/compliance-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 202 | Comunicação | E-mail de cada pessoa dentro da plataforma (receber, enviar, histórico e anexos) | ✅ | publicada | teste: `test/email.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 203 | Tarefas e setores | Tarefas internas com responsável, prazo, prioridade e setor | ✅ | publicada | teste: `test/tarefas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 204 | Tarefas e setores | Visibilidade por setor e histórico/comentários | ✅ | publicada | teste: `test/tarefas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 205 | Tarefas e setores | Vínculo da tarefa com cliente/placa/contrato e atalhos a partir dessas telas | ✅ | publicada | teste: `test/154-auditoria-modulos.test.js`, `test/tarefas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 206 | Tarefas e setores | Tarefas recorrentes | ✅ | publicada | teste: `test/tarefas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 207 | Tarefas e setores | Anexos cifrados | ✅ | publicada | teste: `test/tarefas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 208 | Tarefas e setores | Tarefas no Painel do gestor | ✅ | publicada | teste: `test/dashboard.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 209 | Tarefas e setores | Checklist dentro da tarefa | ✅ | publicada | teste: `test/tarefas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 210 | Tarefas e setores | Aviso de tarefa por WhatsApp para a equipe | ✅ | publicada | teste: `test/rh.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 211 | Tarefas e setores | Chat interno da equipe | ✅ | publicada | teste: `test/154-auditoria-modulos.test.js`, `test/multiempresa-ativa.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 154 |
| 212 | Marketing | Disparos em massa com opt-out | ✅ | publicada | teste: `test/broadcast.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 213 | Marketing | Avaliação no Google pós-atendimento | ✅ | publicada | teste: `test/avaliacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 214 | Marketing | Site institucional | ✅ | publicada | teste: `test/151-site-paginas.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 215 | Marketing | Campanhas/cupons e origem dos leads | ✅ | publicada | teste: `test/marketing.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 216 | Planejamento | Centros de custo hierárquicos por empresa, com unidade opcional (desativar, nunca apagar) | ✅ | publicada | teste: `test/orcamento-bi.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 217 | Planejamento | Orçamento anual por versões: mês × categoria × centro de custo, rascunho → aprovado só por pessoa (total conferido), aprovado travado, revisão = nova versão | ✅ | publicada | teste: `test/orcamento-bi.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 218 | Planejamento | Orçamento a partir do realizado do ano anterior ± %, cópia de versão e importação/exportação XLSX | ✅ | publicada | teste: `test/orcamento-bi.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 219 | Planejamento | Orçado × realizado (caixa ou competência), variação R$/% no mês e acumulado, estouros, drill-down, gráfico SVG e exportação | ✅ | publicada | teste: `test/orcamento-bi.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 220 | Planejamento | Cartão do Painel: variação do mês contra o orçamento aprovado | ✅ | publicada | teste: `test/orcamento-bi.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 221 | BI | Painel do gestor com indicadores de várias áreas | ✅ | publicada | teste: `test/dashboard.test.js`, `test/painel-unidade.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 222 | BI | Relatórios exportáveis por período (CSV/XLSX) | ✅ | publicada | teste: `test/orcamento-bi.test.js`, `test/bi-r2-139.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 223 | BI | Gráficos dos relatórios (SVG, sem biblioteca externa) | ✅ | publicada | teste: `test/orcamento-bi.test.js`, `test/bi-ds-chart.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 224 | Precificação | Tabela de preços (categorias, km, proteções, adicionais) | ✅ | publicada | teste: `test/pricing.test.js`, `test/e2e-locacao.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 225 | Precificação | Preços sugeridos | ✅ | publicada | teste: `test/suggested-prices.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 226 | Precificação | Custo mensal por carro de cada categoria (rentabilidade da Frota + depreciação informada; sem carro, custo da Tabela de preços) e ponto de equilíbrio | ✅ | publicada | teste: `test/precificacao.test.js`, `test/frente149-custo-documentos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 227 | Precificação | Ocupação por categoria: 30/90 dias, mês a mês (12 meses), mesmo mês do ano passado e futura pelos pedidos confirmados | ✅ | publicada | teste: `test/precificacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 228 | Precificação | Regras por categoria: margem alvo, piso (nunca violado), teto, faixas de ocupação, temporadas/feriados, antecedência, descontos semanal/mensal | ✅ | publicada | teste: `test/precificacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 229 | Precificação | Sugestão explicada (custo, margem, ocupação, sazonalidade) com comparação e impacto estimado; simulador | ✅ | publicada | teste: `test/precificacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 230 | Precificação | Aceite humano grava a diária na Tabela de preços (saveCategory) com histórico; nunca automático; cotação já feita mantém o preço | ✅ | publicada | teste: `test/precificacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 231 | Precificação | Cartão no Painel (abaixo do piso, sugestões pendentes) e relatório no hub de BI | ✅ | publicada | teste: `test/precificacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 232 | Precificação | Comparação com preços de mercado/concorrentes | ⛔ | dependente de terceiro | auditoria 151 |
| 233 | Rastreamento | Integração com a API de rastreamento contratada | ⛔ | dependente de terceiro | P-06; auditoria 153 |
| 234 | Combustível/Pedágio | Lançamento de abastecimentos e pedágios por placa | ✅ | publicada | teste: `test/combustivel-logistica.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 235 | Combustível/Pedágio | Consumo km/l entre tanques cheios e alertas (consumo fora da média, km regressivo, acima do tanque) | ✅ | publicada | teste: `test/combustivel-logistica.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 236 | Combustível/Pedágio | Pedágio ligado a quem estava com o carro e repasse ao cliente (conta a receber só por pessoa, em aberto, oculta) | ✅ | publicada | teste: `test/combustivel-logistica.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 237 | Combustível/Pedágio | Importação CSV/XLSX do arquivo da operadora (colunas por título, conferência, sem duplicar, relatório de erros) | ✅ | publicada | teste: `test/combustivel-logistica.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 238 | Combustível/Pedágio | Combustível e pedágios na rentabilidade por carro, sem contar duas vezes | ✅ | publicada | teste: `test/combustivel-logistica.test.js`, `test/rentabilidade.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 239 | Combustível/Pedágio | Integração automática com operadoras de cartão de combustível e tag (Sem Parar, ConectCar, Veloe, Ticket Log…) | ⛔ | dependente de terceiro | auditoria 153 |
| 240 | Logística | Agenda de entrega/retirada de veículos com motorista | ✅ | publicada | teste: `test/combustivel-logistica.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 241 | Logística | Sugestões a partir das reservas e devoluções previstas | ✅ | publicada | teste: `test/reserva-local-entrega.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 242 | Qualidade/Treinamento | Materiais de treinamento (texto, link, PDF ou vídeo curto) por setor/cargo, com versão e data de revisão | ✅ | publicada | teste: `test/qualidade.test.js`, `test/qualidade-avisos.test.js`, `test/146-frota-rent-r3.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 243 | Qualidade/Treinamento | Questionário simples opcional com nota mínima (gabarito só para quem gerencia; tentativa reprovada registrada) | ✅ | publicada | teste: `test/qualidade.test.js`, `test/qualidade-avisos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 244 | Qualidade/Treinamento | Trilhas por setor/cargo, obrigatória ou opcional, com prazo para novos colaboradores contado da admissão do RH (vínculo usuário ↔ colaborador; sem vínculo, da criação da trilha) | ✅ | publicada | teste: `test/qualidade.test.js`, `test/qualidade-avisos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 245 | Qualidade/Treinamento | Registro de capacitação: quem concluiu qual versão e quando, com "li e entendi"; cada pessoa conclui só por si (nem gestor nem Lion concluem por ninguém) | ✅ | publicada | teste: `test/qualidade.test.js`, `test/146-frota-rent-r3.test.js`, `test/2fa-whatsapp.test.js` (+1); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 246 | Qualidade/Treinamento | Treinamentos externos/presenciais lançados pelo gestor, com carga horária, certificado anexado (cifrado), validade e aviso de vencimento (30 dias) | ✅ | publicada | teste: `test/qualidade.test.js`, `test/docs-bi-rodada2.test.js`, `test/qualidade-avisos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 247 | Qualidade/Treinamento | POPs versionados com aceite obrigatório de cada versão nova pelas pessoas do setor | ✅ | publicada | teste: `test/qualidade.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 248 | Qualidade/Treinamento | Não conformidades (descrição, setor, origem, gravidade, responsável, ação corretiva, prazo, eficácia verificada) com tarefa em 📋 Tarefas | ✅ | publicada | teste: `test/qualidade.test.js`, `test/frente130-painel.test.js`, `test/isolamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 249 | Qualidade/Treinamento | Indicadores: % de trilhas obrigatórias concluídas por setor, treinamentos vencendo em 30 dias, não conformidades abertas/atrasadas; cartão no Painel | ✅ | publicada | teste: `test/qualidade.test.js`, `test/accounting-tax-fiscal.test.js`, `test/combustivel-logistica.test.js` (+2); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 250 | Qualidade/Treinamento | Permissões qualidade.ver e qualidade.gerenciar (só pessoas), audit() em toda mudança, isolamento por empresa, Lion só consulta | ✅ | publicada | teste: `test/qualidade.test.js`, `test/143-comercial-r2.test.js`, `test/146-frota-rent-r3.test.js` (+2); publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 251 | Qualidade/Treinamento | Aviso ativo de treinamento vencendo/vencido, trilha atrasada, POP pendente e não conformidade atrasada (interno/Web Push, resumo diário; WhatsApp/e-mail opcionais; desligado por padrão) | ✅ | publicada | teste: `test/qualidade-avisos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 252 | Qualidade/Treinamento | Certificado gerado pelo sistema para treinamento interno concluído (material aprovado ou trilha completa), com carga horária opcional, empresa do grupo e código de verificação | ✅ | publicada | teste: `test/qualidade-avisos.test.js`, `test/docs-bi-rodada2.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 253 | Marketplace/Franquias | Arquitetura de licenciamento: cada licenciado é uma empresa própria e isolada no modelo de multiempresa (sem usuários; a empresa 1 nunca é alterada) | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 254 | Marketplace/Franquias | Cadastro de licenciados: razão social, fantasia, CNPJ conferido e único, contato da empresa, plano, contrato (início/fim, vencido marcado), observações e histórico | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 255 | Marketplace/Franquias | Responsável (nome, CPF, e-mail, telefone) cifrado no banco, fora do audit, do histórico e dos logs | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 256 | Marketplace/Franquias | Situação prospecção/ativo/suspenso/encerrado com histórico (ativar exige plano; suspender/encerrar exige motivo) | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 257 | Marketplace/Franquias | Documentos do licenciado cifrados (DATA_DIR/licenciamento, pasta no backup dos arquivos), abertura auditada, arquivar sem apagar | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 258 | Marketplace/Franquias | Planos: módulos incluídos (lista dos módulos existentes) e limites de usuários, carros e unidades | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 259 | Marketplace/Franquias | Valores dos planos: taxa de adesão, mensalidade, royalty e base | ⛔ | dependente do proprietário | teste: `test/licenciamento.test.js`; P-22; sem registro nas auditorias 151–154 |
| 260 | Marketplace/Franquias | Territórios por cidade/UF com aviso de conflito entre licenças ativas (acento e caixa ignorados; não bloqueia) | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 261 | Marketplace/Franquias | Exclusividade territorial: território por UF + municípios ou UF inteira; "avisar" (padrão) ou "bloquear"; relatório de sobreposições | ✅ | publicada | teste: `test/lic-regras.test.js`; publicação: `d1d7de7` (19/12/2026 18h32); sem registro nas auditorias 151–154 |
| 262 | Marketplace/Franquias | Isolamento comercial: licenciado não vê dados de outro nem da SAL; licenciamento só na matriz (admin de outra empresa recebe 403) | ✅ | publicada | teste: `test/isolamento.test.js`, `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 263 | Marketplace/Franquias | Indicadores por licenciado: usuários, carros e unidades em uso × limites do plano (somente leitura) | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 264 | Marketplace/Franquias | Módulos fora do plano bloqueados nas rotas para a equipe do licenciado (opção global desligada; nunca a empresa principal nem o atendimento) | ✅ | publicada | teste: `test/lic-regras-servidor.test.js`; publicação: `d1d7de7` (19/12/2026 18h32); sem registro nas auditorias 151–154 |
| 265 | Marketplace/Franquias | Login e usuários do licenciado na própria empresa | ✅ | publicada | publicação: `18bdf3e` (19/12/2026 ~00h40); sem registro nas auditorias 151–154 |
| 266 | Marketplace/Franquias | Bloqueio automático ao passar dos limites do plano ("só avisar" padrão ou "bloquear"; exceção do admin da SAL com motivo) | ✅ | publicada | teste: `test/lic-regras.test.js`; publicação: `d1d7de7` (19/12/2026 18h32); sem registro nas auditorias 151–154 |
| 267 | Marketplace/Franquias | Relatório de royalties/mensalidades "o que seria devido" sem gerar cobrança | ✅ | publicada | publicação: `cc2e781` (19/12/2026 01h02); P-22; sem registro nas auditorias 151–154 |
| 268 | Marketplace/Franquias | Permissões licenciamento.ver/gerenciar (só pessoas, só matriz), audit() em tudo, Lion só consulta contadores | ✅ | publicada | teste: `test/licenciamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 269 | Marketplace/Franquias | Contrato padrão de licenciamento/franquia | ⛔ | dependente do proprietário | P-22; sem registro nas auditorias 151–154 |
| 270 | Marketplace/Franquias | Marketplace (vitrine pública de licenciados/franquias) | ⬜ | não implementada | sem registro nas auditorias 151–154 |
| 271 | Central de integrações | Tela única de integrações (status, credenciais e logs) | ✅ | publicada | teste: `test/integracoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 272 | Central de integrações | Levantamento de todas as integrações reais com status lido sem chamadas externas novas (WhatsApp QR, canal oficial, API do Claude, Dropbox backup/pastas/relatório, SMTP, avaliação no Google, chat do… | ✅ | publicada | teste: `test/integracoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 273 | Central de integrações | Cofre de credenciais por empresa: cifrado (AES-256-GCM amarrado a empresa/integração/campo), nunca devolve o valor (só data, autor e até 4 últimos), rotacionar e revogar sem apagar, audit() em toda m… | ✅ | publicada | teste: `test/integracoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 274 | Central de integrações | Log de eventos de integração (sucesso/erro) com filtro, e logIntegration() chamada pelos módulos sem mudar o fluxo deles | ✅ | publicada | teste: `test/integracoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 275 | Central de integrações | Integrações futuras (M24) no catálogo como "bloqueada — aguardando P-xx", sem simular conexão (gateway P-05, rastreamento P-06, Clicksign P-07, WhatsApp oficial P-09, e-mail P-10, NFS-e P-11, SENATRA… | ✅ | publicada | teste: `test/integracoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 276 | Central de integrações | Permissão só humana (integracoes.gerenciar, HUMAN_ONLY; administrador por padrão), isolamento por empresa e Lion sem acesso ao cofre | ✅ | publicada | teste: `test/integracoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 277 | Central de integrações | Cartão no Painel: integrações com erro nas últimas 24 h | ✅ | publicada | teste: `test/integracoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 278 | Central de integrações | Credenciais das integrações antigas (chave do Claude, senha do SMTP, canal oficial) no mesmo cofre | ✅ | publicada | publicação: `40c513f` (19/12/2026 00h53); sem registro nas auditorias 151–154 |
| 279 | Central de integrações | Botão "testar conexão agora" por integração | ✅ | publicada | teste: `test/integracoes-testar.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 280 | SAL DOCS | Documentos criptografados com aprovação e Dropbox | ✅ | publicada | teste: `test/docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 281 | SAL CONNECT | Hub de mensagens (WhatsApp, site, e-mail) | ✅ | publicada | teste: `test/email-compartilhada.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 282 | SAL CLIENT | Portal do cliente (pedidos, documentos, financeiro) | ✅ | publicada | teste: `test/portal.test.js`, `test/crm-relacionamento.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 283 | SAL FLEET CLIENT | Portal da empresa cliente de frota (veículos, condutores, multas, faturas) | ✅ | publicada | teste: `test/portais.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 284 | SAL FLEET CLIENT | Contratos e renovações, agenda de entregas/retiradas/manutenções e relatório de uso CSV | ✅ | publicada | teste: `test/portais.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 285 | SAL FLEET CLIENT | Motoristas cadastrados pelo cliente (CNH cifrada) com liberar/revogar acesso ao site | ✅ | publicada | teste: `test/portais.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 286 | SAL DRIVER | App/portal do motorista (checklist, ocorrências) | ✅ | publicada | teste: `test/portais.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 287 | SAL OWNER | Portal do proprietário/investidor do veículo | ✅ | publicada | teste: `test/portais.test.js`, `test/com-fin-portais-proprietario.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 151 |
| 288 | SAL PARTNER | Portal do fornecedor/parceiro | ✅ | publicada | teste: `test/portal.test.js`, `test/portal-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 289 | SAL EXECUTIVE | Visão executiva no celular | ✅ | publicada | teste: `test/diretoria.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 295 | RH | Checklist de admissão e integração (modelo por empresa, quem/quando) | ✅ | publicada | teste: `test/people-pessoal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 296 | RH | Checklist de desligamento com devolução conferida e revogação do acesso ao ZapDesk | ✅ | publicada | teste: `test/people-pessoal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 297 | RH | EPI, uniformes, chaves e equipamentos entregues/devolvidos | ✅ | publicada | teste: `test/people-pessoal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 298 | RH | Solicitações do colaborador (atestado, ajuste de ponto, declaração) com aprovação | ✅ | publicada | teste: `test/people-pessoal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 299 | RH | Cargos e salários (CBO, faixa informada pela empresa) | ✅ | publicada | teste: `test/people-pessoal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 300 | RH | Exportação dos eventos do mês para a contabilidade (CSV) | ✅ | publicada | teste: `test/people-pessoal.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 301 | RH | ASO com tipo e periodicidade por cargo, alertas de vencendo/sem ASO/retorno | ✅ | publicada | teste: `test/people-gestao.test.js`, `test/rh.test.js`, `test/sal-docs.test.js` (+1); publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 302 | RH | Avaliação de desempenho periódica (autoavaliação + gestor, feedback, plano; não decide salário) | ✅ | publicada | teste: `test/people-gestao.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 303 | RH | Escalas de trabalho por unidade (turnos, revezamento, conflitos; alertas só com parâmetro) | ✅ | publicada | teste: `test/people-gestao.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 304 | RH | Férias coletivas (CLT 139–140) com proporcional, aviso e confirmação humana | ✅ | publicada | teste: `test/people-gestao.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 305 | RH | Fechamento mensal com trava e reabertura justificada auditada | ✅ | publicada | teste: `test/people-gestao.test.js`, `test/e2e-pessoas-governanca.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 306 | RH | Folha de pagamento / eSocial | ⛔ | dependente de terceiro | auditoria 154 |
| 307 | RH | Ponto certificado REP/AFD | ⛔ | dependente de terceiro | auditoria 154 |
| 308 | Financeiro | Régua de cobrança configurável (etapas, canais, pausa, prévia, histórico) | ✅ | publicada | teste: `test/finance-cobranca.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 309 | Financeiro | Acordo de dívida com parcelamento e aprovação humana (financeiro.negociar) | ✅ | publicada | teste: `test/finance-cobranca.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 310 | Financeiro | Multa e juros por atraso conforme contrato (sem padrão; CDC art. 52 §1º para CPF) | ✅ | publicada | teste: `test/finance-cobranca.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 311 | Financeiro | Aging de recebíveis e contas a pagar (CSV, escopo de unidade) | ✅ | publicada | teste: `test/finance-cobranca.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 312 | Financeiro | Acordo/régua sobre cobrança de fatura | ⬜ | não implementada | auditoria 152 |
| 313 | Financeiro | Fluxo de caixa com cenários | ✅ | publicada | teste: `test/finance-gestao.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 152 |
| 314 | Financeiro | Conciliação por regras configuráveis | ✅ | publicada | teste: `test/finance-gestao.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 152 |
| 315 | Financeiro | Rateio entre centros de custo | ✅ | publicada | teste: `test/finance-gestao.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 152 |
| 316 | Financeiro | Adiantamentos e reembolsos da equipe | ✅ | publicada | teste: `test/finance-despesas.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 152 |
| 317 | Financeiro | Cartões corporativos | ✅ | publicada | teste: `test/finance-despesas.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 152 |
| 318 | Financeiro | Boleto/Pix nas parcelas do acordo | ⛔ | pendente de configuração | P-05; auditoria 152 |
| 319 | Financeiro | Negativação e protesto | ⛔ | dependente de terceiro | auditoria 152 |
| 320 | SAL Security | Minhas sessões e aparelhos (encerrar uma ou as outras) | ✅ | publicada | teste: `test/seguranca-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 321 | SAL Security | Administrador vê e encerra sessões da equipe | ✅ | publicada | teste: `test/seguranca-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 322 | SAL Security | Expiração por inatividade configurável (desligada por padrão) | ✅ | publicada | teste: `test/seguranca-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 323 | SAL Security | Política de senha (só ao criar/trocar) | ✅ | publicada | teste: `test/seguranca-lgpd.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 324 | SAL Security | Bloqueio por tentativas configurável + desbloqueio pelo administrador | ✅ | publicada | teste: `test/seguranca-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 325 | SAL Security | Alerta de login em aparelho novo (auditoria; WhatsApp opcional) | ✅ | publicada | teste: `test/seguranca-lgpd.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 326 | SAL Security | Visualizador da auditoria com filtros e exportação | ✅ | publicada | teste: `test/seguranca-auditoria-r3.test.js`; publicação: `40c513f` (19/12/2026 00h53); auditoria 154 |
| 327 | SAL Security | LGPD: pedidos do titular com protocolo, prazo, identidade e resposta | ✅ | publicada | teste: `test/seguranca-lgpd.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 328 | SAL Security | Trocar a própria senha exige a senha atual (erro não bloqueia o login) e encerra os outros aparelhos | ✅ | publicada | teste: `test/seguranca-r2-login.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 154 |
| 329 | SAL Security | Sessão encerrada, senha trocada ou pessoa desativada derruba na hora o tempo real | ✅ | publicada | teste: `test/seguranca-r2-login.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 154 |
| 330 | SAL Security | LGPD: portabilidade estruturada (JSON/CSV) e registro de comunicação a quem recebeu os dados (art. 18 §6º) | ✅ | publicada | teste: `test/seguranca-r2-lgpd.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 154 |
| 331 | SAL Security | Prazos regulamentares dos demais pedidos LGPD | ⛔ | dependente de terceiro | auditoria 154 |
| 332 | SAL Security | Encarregado (DPO) e canal público do titular | ⛔ | dependente do proprietário | auditoria 154 |
| 333 | SAL Core | Perfis de permissão prontos aplicáveis | ✅ | publicada | teste: `test/seguranca-login.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 334 | SAL Core | Matriz usuário × permissão exportável | ✅ | publicada | teste: `test/seguranca-login.test.js`, `test/escopo-modulos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 335 | SAL Core | Usuários por empresa (lista, criação e edição isoladas) | ✅ | publicada | teste: `test/seguranca-r2-login.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 154 |
| 336 | CRM | Classificação interna do cliente com critérios configuráveis (só informativa) | ✅ | publicada | teste: `test/crm-relacionamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 337 | CRM | Lista de restrição interna com aprovação humana (quem propõe não decide) | ✅ | publicada | teste: `test/crm-relacionamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 338 | CRM | Duplicados e mesclagem auditada (25 referências, cópia guardada) | ✅ | publicada | teste: `test/crm-relacionamento.test.js`, `test/crm.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 339 | CRM | NPS pós-locação | ✅ | publicada | teste: `test/crm-relacionamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 340 | CRM | Programa de fidelidade | 🟡 | dependente do proprietário | teste: `test/crm-relacionamento.test.js`; auditoria 151 |
| 341 | CRM | Convite automático de NPS após a devolução | ✅ | pendente de configuração | teste: `test/marketing-crescimento.test.js`, `test/mkt-crm-gov-nps-whatsapp.test.js`; auditoria 151 |
| 342 | CRM | Aviso de restrição na aprovação de reserva/emissão de contrato | ✅ | publicada | teste: `test/rent-rodada2.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 343 | CRM | Consulta de crédito externa | ⛔ | dependente de terceiro | auditoria 151 |
| 344 | SAL CLIENT | Minhas locações: histórico, 2ª via, pedido de prorrogação e avaliação | ✅ | publicada | teste: `test/crm-relacionamento.test.js`, `test/151-auditoria-comercial.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 345 | SAL DRIVER | Checklist de retirada pelo celular | ✅ | publicada | teste: `test/frota-cuidados.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); sem registro nas auditorias 151–154 |
| 346 | SAL OWNER | Extrato mensal de uso (CSV, sem repasse) | ✅ | publicada | teste: `test/crm-relacionamento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 347 | Comercial | Bloqueios de calendário por categoria/período | ✅ | publicada | teste: `test/rent-locacoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 348 | Comercial | Mapa de disponibilidade categoria × dia com alerta de overbooking | ✅ | publicada | teste: `test/rent-locacoes.test.js`, `test/rent-rodada2.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 349 | Comercial | Prorrogação com preço congelado e decisão humana | ✅ | publicada | teste: `test/rent-locacoes.test.js`, `test/e2e-locacao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 350 | Comercial | Fechamento da locação (atraso, antecipação, km, combustível, avarias, lavagem) com conta a receber | ✅ | publicada | teste: `test/rent-locacoes.test.js`, `test/e2e-locacao.test.js`, `test/e2e-137-fluxos.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 351 | Comercial | Regras de devolução por categoria | ✅ | publicada | teste: `test/rent-locacoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 352 | Comercial | Lista de espera com conversão em pedido | ✅ | publicada | teste: `test/rent-locacoes.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 353 | Comercial | Tarifa semanal/mensal e temporada na cotação | ✅ | pendente de configuração | teste: `test/rent-rodada2.test.js`, `test/pricing-temporada.test.js`; auditoria 151 |
| 354 | Comercial | Disponibilidade por unidade | ✅ | publicada | teste: `test/rent-rodada2.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 355 | Comercial | Troca de categoria com diferença de valor | ✅ | publicada | teste: `test/rent-rodada2.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 356 | Comercial | Política de devolução antecipada e franquia por proteção | ⛔ | dependente do proprietário | auditoria 151 |
| 357 | SAL DOCS | Repositório central de documentos da empresa (pastas, DOC-00001) | ✅ | publicada | teste: `test/sal-docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 358 | SAL DOCS | Versões de documento com SHA-256 | ✅ | publicada | teste: `test/sal-docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 359 | SAL DOCS | Validade, aviso e tarefa de renovação | ✅ | publicada | teste: `test/docs-bi-rodada2.test.js`, `test/sal-docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 360 | SAL DOCS | Etiqueta de confidencialidade | ✅ | publicada | teste: `test/sal-docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 361 | SAL DOCS | Trilha de acesso (viu/baixou/negado) | ✅ | publicada | teste: `test/sal-docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 362 | SAL DOCS | Busca única em todos os módulos com a permissão de cada um | ✅ | publicada | teste: `test/sal-docs.test.js`, `test/docs-bi-rodada2.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 363 | SAL DOCS | Vencimentos unificados | ✅ | publicada | teste: `test/docs-bi-rodada2.test.js`, `test/sal-docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 364 | SAL DOCS | Modelos com campos gerando PDF | ✅ | publicada | teste: `test/sal-docs.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 365 | SAL DOCS | Retenção ligada ao Compliance (só relata) | ✅ | publicada | teste: `test/compliance.test.js`, `test/sal-docs.test.js`, `test/seguranca-r2-lgpd.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 366 | SAL DOCS | Aviso automático de vencimento (tarefa ao responsável, desligado por padrão) | ✅ | publicada | teste: `test/docs-bi-rodada2.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 367 | SAL DOCS | Licenciamento e certificados da Qualidade na busca única e nos vencimentos | ✅ | publicada | teste: `test/docs-bi-rodada2.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 368 | SAL DOCS | Assinatura eletrônica | ⛔ | dependente de terceiro | auditoria 154 |
| 369 | SAL DOCS | Certidões automáticas nos órgãos | ⛔ | dependente de terceiro | auditoria 154 |
| 370 | SAL DOCS | OCR e busca no conteúdo | ⛔ | dependente de terceiro | auditoria 154 |
| 371 | Manutenção | Plano preventivo por modelo com agenda automática | ✅ | publicada | teste: `test/frota-gestao.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 372 | Frota | Documentos do veículo com vencimento e arquivo cifrado | ✅ | publicada | teste: `test/frota-gestao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 373 | Frota | Controle de chaves com histórico e alerta | ✅ | publicada | teste: `test/frota-gestao.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 374 | Frota | Linha do tempo completa do veículo | ✅ | publicada | teste: `test/frota-gestao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 375 | Frota | TCO, mês de menor custo médio e candidatos à renovação | ✅ | publicada | teste: `test/frota-gestao.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 376 | Frota | Desmobilização/venda com frota.vender (HUMAN_ONLY) | ✅ | publicada | teste: `test/frota-gestao.test.js`, `test/e2e-frota.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 377 | Frota | Pneus: posição, sulco, rodízio, recapagem e custo por km | ✅ | publicada | teste: `test/frota-cuidados.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 153 |
| 378 | Vistoria | Checklist de vistoria configurável por empresa | ✅ | publicada | teste: `test/frota-cuidados.test.js`, `test/vistoria.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 153 |
| 379 | Frota | Recall: campanha manual, situação por carro e pendência | ✅ | publicada | teste: `test/frota-cuidados.test.js`, `test/auditoria153-operacao-http.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 153 |
| 380 | Frota | Conta a receber da venda do carro | ✅ | publicada | teste: `test/ligacoes-modulos.test.js`, `test/e2e-frota.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 153 |
| 381 | Frota | Detran/Sefaz-MT, FIPE, recall, portais, ATPV-e, NF de venda | ⛔ | dependente de terceiro | auditoria 153 |
| 382 | BI | Ocupação, diária média, RevPAC e custo por km por categoria/unidade/mês | ✅ | publicada | teste: `test/bi-indicadores.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 383 | BI | Tempo parado e ociosidade por carro | ✅ | publicada | teste: `test/bi-indicadores.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 384 | BI | Funil pedido → aprovado → pago → contrato por canal e vendedor | ✅ | publicada | teste: `test/bi-indicadores.test.js`, `test/core-bi-unidade.test.js`, `test/docs-bi-rodada2.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 385 | BI | Clientes novos × recorrentes, LTV e inadimplência | ✅ | publicada | teste: `test/bi-accounting-r3.test.js`, `test/bi-indicadores.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 386 | BI | Comparativo período × anterior × ano anterior (XLSX/CSV) | ✅ | publicada | teste: `test/bi-indicadores.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 387 | BI | Metas por empresa/CNPJ/unidade/vendedor | ✅ | publicada | teste: `test/bi-indicadores.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 388 | BI | Construtor de relatório salvo e compartilhável | ✅ | publicada | teste: `test/bi-indicadores.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 389 | BI | Envio agendado só para pessoas autorizadas | 🟡 | pendente de configuração | auditoria 154 |
| 390 | BI | Filtro por unidade em comercial e faturamento | ✅ | publicada | teste: `test/core-bi-unidade.test.js`; publicação: `5d06af4` (19/12/2026 00h50); auditoria 154 |
| 391 | BI | XLSX anexo ao e-mail agendado | ✅ | publicada | teste: `test/docs-bi-rodada2.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 392 | BI | Benchmark contra o mercado | ⛔ | dependente de terceiro | auditoria 154 |
| 393 | BI | Painéis em Power BI/Looker | ⛔ | dependente do proprietário | auditoria 154 |
| 394 | Estoque | Inventário por local (contagem às cegas opcional) com ajuste só na aprovação humana e segregação de funções | ✅ | publicada | teste: `test/supply-inventario.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 153 |
| 395 | Compras | Divergência no recebimento registrada e resolvida pelo comprador | ✅ | publicada | teste: `test/supply-compras.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 153 |
| 396 | Estoque | Sugestão de reposição por consumo, prazo e compras em aberto | ✅ | publicada | teste: `test/supply-compras.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 153 |
| 397 | Compras | Mapa comparativo das cotações com justificativa da escolha | ✅ | publicada | teste: `test/supply-compras.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 153 |
| 398 | Compras | Pedido de compra imprimível/PDF | ✅ | publicada | teste: `test/supply-compras.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 153 |
| 399 | Governança | Alçada para ajuste de inventário | ✅ | publicada | teste: `test/alcadas.test.js`, `test/supply-inventario.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 400 | Compras | Justificativa obrigatória (mín. 10 letras) ao escolher cotação que não é a mais barata | 🟡 | pendente de configuração | teste: `test/frente125-opcoes.test.js`; auditoria 153 |
| 401 | Estoque | Inventário cíclico (curva ABC) | ✅ | publicada | teste: `test/stock-avancado.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 153 |
| 402 | Estoque | Lote/validade/série e código de barras | ✅ | publicada | teste: `test/stock-avancado.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 153 |
| 403 | Compras | Requisição direto da OS quando falta peça | ✅ | publicada | teste: `test/ligacoes-modulos.test.js`, `test/e2e-frota.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 153 |
| 404 | Estoque | Custo médio por local | ✅ | publicada | teste: `test/stock-avancado.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 153 |
| 405 | Compras | Envio automático do pedido ao fornecedor | ⛔ | dependente do proprietário | auditoria 153 |
| 406 | Licitações | Prazos de impugnação/esclarecimento/recurso/contrarrazões sugeridos pela Lei 14.133 | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 407 | Licitações | Agenda de sessões, prazos e vencimentos (+ .ics) | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 408 | Licitações | Checklist de habilitação ligado às certidões e documentos das Empresas | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 409 | Licitações | CNPJ do grupo que participa / certidão por CNPJ | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 410 | Licitações | Composição de preço da proposta (custo, tributos, margem) | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 411 | Licitações | Empenhos com saldo e reforço | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 412 | Licitações | Medições mensais com glosa e atesto → nota fiscal | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 413 | Licitações | Saldo contratual e alertas de saldo/empenho/medição | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 414 | Licitações | Atestados de capacidade técnica ligados ao contrato | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 415 | Licitações | Busca e importação no PNCP (API pública) | ✅ | publicada | teste: `test/tender-licitacoes.test.js`; publicação: `91336c7` (18/12/2026 23h28); auditoria 151 |
| 416 | Licitações | Veículos do contrato público ligados à Frota | ✅ | publicada | teste: `test/ligacoes-modulos.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 151 |
| 417 | Licitações | Notas de contrato público no Faturamento/Financeiro | ✅ | publicada | teste: `test/ligacoes-modulos.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 151 |
| 418 | Licitações | Feriados do órgão na contagem de dias úteis | ✅ | pendente de configuração | teste: `test/core-horas-uteis.test.js`; auditoria 151 |
| 419 | Licitações | Proposta/lances no ComprasNet, BLL, Licitanet | ⛔ | dependente de terceiro | auditoria 151 |
| 420 | Licitações | Emissão automática de certidões e SICAF | ⛔ | dependente de terceiro | auditoria 151 |
| 421 | Jurídico | Classificação de risco por pessoa com histórico e fundamento | ✅ | publicada | teste: `test/juridico-gestao.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 422 | Jurídico | Provisão sugerida e contingências pelo CPC 25 | ✅ | publicada | teste: `test/juridico-gestao.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 423 | Jurídico | Relatório jurídico para a diretoria | ✅ | publicada | teste: `test/juridico-gestao.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 424 | Jurídico | Contratos com terceiros com vencimento, aviso prévio, reajuste e renovação | ✅ | publicada | teste: `test/juridico-gestao.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 425 | Jurídico | Notificação extrajudicial de cobrança com aprovação humana | ✅ | publicada | teste: `test/juridico-gestao.test.js`, `test/juridico-notificacao-wa.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 426 | Jurídico | Alertas diários de prazos/audiências/contratos por e-mail e WhatsApp | ✅ | publicada | teste: `test/juridico-gestao.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 427 | Jurídico | Consulta automática ao Datajud (CNJ) | ⛔ | dependente do proprietário | auditoria 154 |
| 428 | Jurídico | Envio da notificação por WhatsApp e PDF no servidor | ✅ | publicada | teste: `test/juridico-notificacao-wa.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 154 |
| 429 | Jurídico | Defesa/recurso de multa gerados direto da multa | ✅ | publicada | teste: `test/ligacoes-modulos.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 154 |
| 430 | Atendimento | SLA de 1ª resposta e resolução por fila com alerta ao gestor | ✅ | publicada | teste: `test/connect-atendimento.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 431 | Atendimento | Distribuição automática por fila (rodízio/menor carga), desligada por padrão | ✅ | publicada | teste: `test/connect-atendimento.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 432 | Atendimento | Motivo de encerramento (opção obrigatório) | ✅ | publicada | teste: `test/connect-atendimento.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 433 | Atendimento | Respostas rápidas por setor com variáveis | ✅ | publicada | teste: `test/connect-atendimento.test.js`, `test/atendimento-canais.test.js`, `test/core-horas-uteis.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 434 | Atendimento | Relatório por atendente, canal, setor e motivo com SLA (CSV) | ✅ | publicada | teste: `test/connect-atendimento.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 435 | Atendimento | Pesquisa de satisfação por canal | ✅ | publicada | teste: `test/com-fin-portais-pesquisa-canal.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 436 | Atendimento | Horário e mensagem fora do horário por canal | ✅ | publicada | teste: `test/atendimento-canais.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 154 |
| 437 | Atendimento | SLA em horas úteis | ✅ | publicada | teste: `test/core-horas-uteis.test.js`; publicação: `5d06af4` (19/12/2026 00h50); auditoria 154 |
| 438 | Atendimento | Etiquetas por equipe | ✅ | publicada | teste: `test/atendimento-canais.test.js`, `test/connect-atendimento.test.js`, `test/core-horas-uteis.test.js` (+1); publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 154 |
| 439 | Atendimento | Instagram e Messenger | ⛔ | dependente de terceiro | auditoria 154 |
| 440 | SAL CONNECT | Webhooks de saída (HMAC, fila, reenvio, segredo cifrado) | ✅ | publicada | teste: `test/connect-webhooks.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 441 | SAL CONNECT | Eventos de negócio nos webhooks (reserva criada/aprovada, contrato emitido, fatura emitida/paga, cobrança paga, veículo devolvido) | ✅ | publicada | teste: `test/connect-eventos.test.js`; publicação: `200be0f` (19/12/2026 00h05); auditoria 154 |
| 442 | Marketing | Consentimento LGPD com histórico e evidência; SAIR revoga sozinho | ✅ | publicada | teste: `test/marketing-crescimento.test.js`, `test/143-comercial-r2.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 443 | Marketing | Envio de campanha por segmento só para quem autorizou, com as travas do motor de Disparos | ✅ | publicada | teste: `test/marketing-crescimento.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 444 | Marketing | Programa de indicação com benefício aprovado pela alçada | ✅ | pendente de configuração | teste: `test/marketing-crescimento.test.js`, `test/mkt-crm-gov-beneficios.test.js`; auditoria 151 |
| 445 | Marketing | Convite automático de NPS depois da devolução | ✅ | pendente de configuração | teste: `test/marketing-crescimento.test.js`, `test/mkt-crm-gov-nps-whatsapp.test.js`; auditoria 151 |
| 446 | Marketing | Desconto de cupom só com aprovação humana pelas alçadas | ✅ | publicada | teste: `test/marketing.test.js`, `test/mkt-crm-gov-beneficios.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 447 | Marketing | ROI por campanha | ✅ | publicada | teste: `test/marketing-crescimento.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 448 | Marketing | UTM e autorização de promoções no pré-cadastro do site | ✅ | publicada | teste: `test/marketing-crescimento.test.js`, `test/marketing.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 151 |
| 449 | Marketing | Calendário editorial | ✅ | publicada | teste: `test/marketing-crescimento.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 450 | Marketing | NPS respondido na própria conversa do WhatsApp | ✅ | publicada | teste: `test/mkt-crm-gov-nps-whatsapp.test.js`; publicação: `ae20ff8` (19/12/2026 ~01h10); auditoria 151 |
| 451 | Marketing | Benefício/cupom lançado direto na fatura | ✅ | publicada | teste: `test/mkt-crm-gov-beneficios.test.js`; publicação: `ae20ff8` (19/12/2026 ~01h10); auditoria 151 |
| 452 | Marketing | Google Ads/Meta, publicação automática e API oficial do WhatsApp | ⛔ | dependente de terceiro | auditoria 151 |
| 453 | Governança | Fila única "aguardando minha decisão" de todos os módulos (só lista e leva ao módulo) | ✅ | publicada | teste: `test/governanca-gestao.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 454 | Governança | SLA das aprovações por tipo | ✅ | publicada | teste: `test/governanca-gestao.test.js`, `test/core-horas-uteis.test.js`, `test/correcoes122-governanca-despesa.test.js` (+1); publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 455 | Governança | Reuniões e atas (ata aprovada travada com SHA-256, retificação, ciência) | ✅ | publicada | teste: `test/governanca-gestao.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 456 | Governança | Plano de ação 5W2H com tarefa e acompanhamento | ✅ | publicada | teste: `test/governanca-gestao.test.js`, `test/mkt-crm-gov-avisos.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 457 | Governança | Calendário de obrigações societárias | ✅ | publicada | teste: `test/governanca-gestao.test.js`, `test/mkt-crm-gov-avisos.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 458 | Governança | Canal de ética interno (anônimo, cifrado, protocolo + chave, impedidos) | ✅ | publicada | teste: `test/governanca-etica.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 154 |
| 459 | Governança | Políticas internas com versão e ciência | ✅ | publicada | teste: `test/qualidade.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 154 |
| 460 | Governança | SLA em horas úteis e por faixa de valor | ✅ | publicada | teste: `test/core-horas-uteis.test.js`, `test/sobras3-governanca.test.js`; publicação: `5d06af4` (19/12/2026 00h50); auditoria 154 |
| 461 | Governança | Avisos ativos de obrigações e ações vencendo | ✅ | publicada | teste: `test/mkt-crm-gov-avisos.test.js`; publicação: `ae20ff8` (19/12/2026 ~01h10); auditoria 154 |
| 462 | Governança | Canal de ética público (sem login) | ⛔ | dependente do proprietário | auditoria 154 |
| 463 | Governança | Assinatura ICP-Brasil da ata | ⛔ | dependente de terceiro | auditoria 154 |
| 464 | Governança | Prazos legais das obrigações societárias | ⛔ | dependente de terceiro | auditoria 154 |
| 465 | Comercial | Aviso de restrição do cliente na aprovação do pedido e na emissão do contrato | ✅ | publicada | teste: `test/rent-rodada2.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 466 | Comercial | Troca de categoria com preço congelado, decisão humana, aditivo e cobrança opcionais | ✅ | publicada | teste: `test/rent-rodada2.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 467 | Comercial | Mapa de disponibilidade pela Frota e por unidade (opção desligada) | ✅ | pendente de configuração | teste: `test/rent-rodada2.test.js`; auditoria 151 |
| 468 | Comercial | Unidade do pedido/contrato | ✅ | publicada | teste: `test/rent-rodada2.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 151 |
| 469 | Precificação | Tarifa semanal/mensal na cotação (opção desligada) | 🟡 | dependente do proprietário | teste: `test/rent-rodada2.test.js`; auditoria 151 |
| 470 | Comercial | Aprovação contando carros da Frota/unidade | ⛔ | dependente do proprietário | auditoria 151 |
| 471 | Comercial | Temporadas aplicadas na cotação | 🟡 | pendente de configuração | teste: `test/pricing-temporada.test.js`, `test/precificacao.test.js`; auditoria 151 |
| 472 | Contabilidade | Acordos de cobrança sem receita em dobro (corrige contagem dupla) | ✅ | publicada | teste: `test/accounting-tax-contabil.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 152 |
| 473 | Contabilidade | Depreciação até a data da venda + taxa anual | ✅ | publicada | teste: `test/accounting-tax-contabil.test.js`, `test/contabilidade-encerramento.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); auditoria 152 |
| 474 | Contabilidade | Baixa do carro vendido com ganho/perda de capital | ✅ | publicada | teste: `test/accounting-tax-contabil.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 152 |
| 475 | Contabilidade | Lote mensal ao escritório (zip com lançamentos, plano, balancete, DRE, retenções; versões e envio) | ✅ | publicada | teste: `test/accounting-tax-contabil.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 152 |
| 476 | Contabilidade | Layout específico do Agilize / plano oficial | ⛔ | dependente de terceiro | P-18; auditoria 152 |
| 477 | Contabilidade | DRE/balancete por unidade | ✅ | publicada | teste: `test/bi-accounting-r3.test.js`; publicação: `5d06af4` (19/12/2026 00h50); auditoria 152 |
| 478 | Contabilidade | Lançamento automático das retenções | ✅ | publicada | teste: `test/accounting-retencoes.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 152 |
| 479 | Fiscal | Retenções na fonte em serviços tomados | ✅ | publicada | teste: `test/accounting-tax-fiscal.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 152 |
| 480 | Fiscal | Obrigações com responsável, aviso, atraso e cumprida com protocolo | ✅ | publicada | teste: `test/accounting-tax-fiscal.test.js`; publicação: `957b6a0` (18/12/2026 23h44); auditoria 152 |
| 481 | Fiscal | Alíquotas e regras de retenção pré-cadastradas | ⛔ | dependente de terceiro | P-18; auditoria 152 |
| 482 | Fiscal | Feriados no vencimento das obrigações | ✅ | publicada | teste: `test/fiscal.test.js`; publicação: `5d06af4` (19/12/2026 00h50); auditoria 152 |
| 483 | Manutenção | Garantia de peças/serviços por OS com alerta de defeito que volta | ✅ | publicada | teste: `test/frota-cuidados.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 153 |
| 484 | Frota | Estoque de pneus no Compras e custo de pneu na Rentabilidade/TCO | ✅ | publicada | teste: `test/ligacoes-modulos.test.js`; publicação: `8068d5c` (19/12/2026 00h20); auditoria 153 |
| 485 | Frota | Consulta automática de recall | ⛔ | dependente de terceiro | auditoria 153 |
| 486 | Frota | Sulco/pressão por telemetria (TPMS) | ⛔ | dependente de terceiro | auditoria 153 |
| 487 | Compliance | Retenção: categoria "Documentos da empresa (SAL DOCS)" | ✅ | publicada | teste: `test/seguranca-r2-lgpd.test.js`; publicação: `9a2f88b` (18/12/2026 23h53); auditoria 154 |
| 488 | SAL Core | Presença (online/ausente) separada por empresa | ✅ | publicada | teste: `test/core-presenca-contabil.test.js`; publicação: `5d06af4` (19/12/2026 00h50); auditoria 154 |
| 489 | SAL Security | Comunicação automática aos operadores e portabilidade direta a outro fornecedor | ⛔ | dependente de terceiro | auditoria 154 |
| 490 | SAL CONNECT | Eventos contrato.aceito, reserva.cancelada, veiculo.retirado, multa.registrada | ✅ | publicada | teste: `test/mkt-crm-gov-eventos.test.js`; publicação: `ae20ff8` (19/12/2026 ~01h10); auditoria 154 |
| 491 | BI | Anexo no WhatsApp agendado | ✅ | publicada | teste: `test/bi-accounting-r3.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 154 |
| 492 | Integrações | PNCP na Central de integrações | ✅ | publicada | publicação: `200be0f` (19/12/2026 00h05); sem registro nas auditorias 151–154 |
| 493 | RH | Alerta automático de ASO de mudança de função | ✅ | publicada | teste: `test/rh-mudanca-funcao.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 154 |
| 500 | Webhooks | reserva.cancelada no cancelamento por estorno do gateway | ✅ | publicada | teste: `test/fin-pag-mkt-estorno-evento.test.js`; publicação: `4299a1e` (19/12/2026 ~00h45); auditoria 154 |
| 501 | Marketing | Benefício na cobrança avulsa do Financeiro (sem fatura) | ✅ | publicada | teste: `test/fin-pag-mkt-beneficio-cobranca.test.js`; publicação: `4299a1e` (19/12/2026 ~00h45); auditoria 151 |
| 503 | Multiempresa | WhatsApp próprio por empresa (company_id nas conversas) | ⬜ | não implementada | teste: `test/146-frota-rent-r3.test.js`, `test/147-csp-paginas.test.js`, `test/2fa-whatsapp.test.js` (+1); auditoria 154 |
| 504 | Atendimento | Etiqueta de outra equipe escondida também no cartão da conversa | ✅ | publicada | teste: `test/sobras3-atendimento.test.js`; publicação: `40c513f` (19/12/2026 00h53); auditoria 154 |
| 505 | Estoque | Lote/série na tela de recebimento do pedido | ✅ | publicada | teste: `test/sobras3-estoque.test.js`, `test/stock-avancado.test.js`; publicação: `40c513f` (19/12/2026 00h53); auditoria 153 |
| 506 | Contabilidade | Provisões e encerramento por unidade | ✅ | publicada | teste: `test/sobras3-contabil.test.js`, `test/bi-accounting-r3.test.js`; publicação: `18bdf3e` (19/12/2026 ~00h40); auditoria 152 |
| 509 | Marketing | Marcar a origem direto no pedido e na ficha | ✅ | publicada | teste: `test/fin-pag-mkt-origem.test.js`, `test/mkt-crm-gov-beneficios.test.js`; publicação: `4299a1e` (19/12/2026 ~00h45); auditoria 151 |
| 510 | Financeiro | Baixa parcial com saldo em nova cobrança em aberto | ✅ | publicada | teste: `test/fin-pag-mkt-rotinas.test.js`, `test/frente152-consistencia-fin-contabil.test.js`; publicação: `4299a1e` (19/12/2026 ~00h45); auditoria 152 |
| 511 | Financeiro | Lançamentos recorrentes (contas fixas e mensalidades) | ✅ | publicada | teste: `test/fin-pag-mkt-rotinas.test.js`; publicação: `4299a1e` (19/12/2026 ~00h45); auditoria 152 |
| 512 | Financeiro | Reajuste de recorrente/contrato por índice (% informado por pessoa, aprovação humana, histórico) | 🟡 | dependente do proprietário | teste: `test/frente125-opcoes.test.js`; auditoria 152 |
| 513 | Financeiro | Pagamento online de reserva lançado como recebido no Financeiro | ✅ | publicada | teste: `test/com-fin-portais-reserva-financeiro.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 152 |
| 514 | Pagamentos | Estorno iniciado pelo sistema (devolver pelo Asaas) | ⛔ | pendente de configuração | P-05; auditoria 152 |
| 516 | Locações | Temporada nas diárias extras por atraso (fechamento) | 🟡 | pendente de configuração | teste: `test/rent-locacoes.test.js`, `test/pricing-temporada.test.js`; auditoria 151 |
| 517 | SAL Security | Envios por WhatsApp de outras empresas (financeiro, vistoria, avisos de governança/GED) pelo número da principal | ⛔ | dependente do proprietário | P-49; auditoria 154 |
| 519 | M25 Migração | Lotes de importação por entidade (XLSX/CSV) com mapeamento salvo; coluna sem par vira observação | ✅ | publicada | teste: `test/migracao-importador.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 520 | M25 Migração | Simulação obrigatória com relatório por linha (CSV) | ✅ | publicada | teste: `test/migracao-importador.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 521 | M25 Migração | Importação real com confirmação, id do lote e permissão só humana | ✅ | publicada | teste: `test/migracao-importador.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 522 | M25 Migração | Desfazer lote inteiro enquanto nada foi alterado | ✅ | publicada | teste: `test/migracao-importador.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 523 | M25 Migração | Histórico de contratos/faturas/recibos do sistema antigo | ✅ | publicada | teste: `test/migracao-importador.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 524 | M25 Migração | Continuação da numeração (contrato base/renovação; fatura/recibo por CNPJ) | ✅ | publicada | teste: `test/migracao-importador.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 525 | M25 Migração | Conferência lado a lado por entidade e CNPJ | ✅ | publicada | teste: `test/migracao-importador.test.js`; publicação: `cc2e781` (19/12/2026 01h02); auditoria 154 |
| 526 | M25 Migração | Mapeamento real do LOCAVIA | ⛔ | dependente de terceiro | teste: `test/checkout-reserva.test.js`, `test/contratos-numeracao.test.js`, `test/faturamento.test.js`; auditoria 154 |
| 527 | M25 Migração | Importação de anexos (CNH, contratos assinados, fotos) | ⛔ | dependente de terceiro | teste: `test/checkout-reserva.test.js`, `test/contratos-numeracao.test.js`, `test/faturamento.test.js`; auditoria 154 |
| 528 | Financeiro | Baixa do gateway como movimentação na conta bancária/caixa | ✅ | publicada | teste: `test/sobras5-gateway-conta.test.js`; publicação: `f828f1f` (19/12/2026 01h18); auditoria 152 |
| 529 | SAL OWNER | Regra padrão de repasse e repasse como conta a pagar | ⛔ | dependente do proprietário | P-19; auditoria 151 |
| 531 | Testes | Testes de ponta a ponta com o servidor real (locação, faturamento/contabilidade, frota, pessoas/governança) | ✅ | publicada | teste: `test/e2e-locacao.test.js`, `test/e2e-faturamento-contabil.test.js`, `test/e2e-frota.test.js` (+1); publicação: `f828f1f` (19/12/2026 01h18); auditoria 154 |
| 532 | Faturamento | Faturar cobrança já existente (fechamento/prorrogação) sem duplicar | ✅ | publicada | teste: `test/e2e-faturamento-contabil.test.js`, `test/correcoes122-fatura-baixa.test.js`; publicação: `f828f1f` (19/12/2026 01h18); auditoria 152 |
| 533 | Contabilidade | Geração sem receita em dobro (cobrança faturada; saldo de baixa parcial) | ✅ | publicada | teste: `test/e2e-faturamento-contabil.test.js`; publicação: `f828f1f` (19/12/2026 01h18); auditoria 152 |
| 534 | RH | Segregação: ninguém aprova as próprias férias | ✅ | publicada | teste: `test/e2e-pessoas-governanca.test.js`; publicação: `f828f1f` (19/12/2026 01h18); auditoria 154 |
| 535 | Faturamento | Baixa/conciliação no Financeiro refletir na fatura | ✅ | publicada | teste: `test/correcoes122-fatura-baixa.test.js`; publicação: `b15325d` (19/12/2026 01h38); auditoria 152 |
| 536 | Governança | Despesa da equipe na fila única e no SLA | ✅ | publicada | teste: `test/correcoes122-fatura-baixa.test.js`, `test/correcoes122-frota-compra.test.js`, `test/correcoes122-governanca-despesa.test.js` (+2); publicação: `b15325d` (19/12/2026 01h38); auditoria 154 |
| 537 | M25 Migração | Importação de reservas futuras do sistema antigo | ✅ | publicada | teste: `test/sobras5-migracao-reservas.test.js`; publicação: `f828f1f` (19/12/2026 01h18); auditoria 154 |
| 538 | M25 Migração | Importação de tarifas do sistema antigo | ⛔ | dependente do proprietário | auditoria 154 |
| 539 | Financeiro | Tarifa do gateway lançada automaticamente | ⬜ | não implementada | auditoria 152 |
| 540 | Plataforma | Guia de uso por módulo (ajuda) | ✅ | publicada | teste: `test/sobras5-ajuda.test.js`; publicação: `f828f1f` (19/12/2026 01h18); auditoria 154 |
| 541 | Faturamento | Baixa/conciliação no Financeiro refletir na fatura | ✅ | publicada | teste: `test/correcoes122-fatura-baixa.test.js`; publicação: `b15325d` (19/12/2026 01h38); auditoria 152 |
| 542 | Faturamento | Recibo parcial abate o saldo da cobrança (resumo, aging, projeção, conciliação) sem receita nova | ✅ | publicada | teste: `test/correcoes122-fatura-baixa.test.js`, `test/e2e-faturamento-contabil.test.js`; publicação: `b15325d` (19/12/2026 01h38); auditoria 152 |
| 543 | Governança | Despesa da equipe na fila única e no SLA | ✅ | publicada | teste: `test/correcoes122-governanca-despesa.test.js`, `test/correcoes122-fatura-baixa.test.js`, `test/correcoes122-frota-compra.test.js` (+2); publicação: `b15325d` (19/12/2026 01h38); auditoria 154 |
| 544 | Frota | Origem própria para a conta a pagar da compra do carro (fora da rentabilidade/TCO) | ✅ | publicada | teste: `test/correcoes122-frota-compra.test.js`; publicação: `b15325d` (19/12/2026 01h38); auditoria 153 |
| 545 | Frota | Reclassificar lançamento antigo com a placa como compra do carro (com auditoria) | ✅ | publicada | teste: `test/correcoes122-frota-compra.test.js`; publicação: `b15325d` (19/12/2026 01h38); auditoria 153 |
| 546 | Contabilidade | Compra do carro vai ao imobilizado pelo de-para (nunca despesa padrão) | ✅ | publicada | teste: `test/correcoes122-frota-compra.test.js`; publicação: `b15325d` (19/12/2026 01h38); auditoria 152 |
| 547 | Plataforma | Registro inexistente/de outra empresa = 404 | ✅ | publicada | teste: `test/correcoes122-nao-encontrado.test.js`, `test/correcoes122-fatura-baixa.test.js`, `test/correcoes122-frota-compra.test.js`; publicação: `b15325d` (19/12/2026 01h38); auditoria 154 |
| 548 | Financeiro | Recibo parcial da fatura gerar movimentação/lançamento contábil do valor recebido | ⬜ | não implementada | P-52; auditoria 152 |
| 549 | Financeiro | Acordo de dívida considerar o saldo da cobrança de fatura | ✅ | publicada | teste: `test/frente124-acordo-saldo.test.js`; publicação: `a43588e` (19/12/2026 01h50); auditoria 152 |
| 550 | Frota | Desfazer a reclassificação de compra do carro | ✅ | publicada | teste: `test/frente124-frota-desfazer-reclass.test.js`; publicação: `a43588e` (19/12/2026 01h50); auditoria 153 |
| 551 | Financeiro | Fatura emitida cuja cobrança ligada vai para acordo (P-53) | 🟡 | dependente do proprietário | teste: `test/frente125-opcoes.test.js`; P-53; auditoria 152 |
| 552 | Plataforma | Ajuda (/ajuda.html) com a identidade visual SAL (logomarca, cores, celular e modo escuro) | ✅ | publicada | teste: `test/sobras5-ajuda.test.js`; publicação: `0ea3995` (19/12/2026 02h12); auditoria 154 |
| 553 | Plataforma | Configurações no celular e tabela de Usuários rolando no computador | ✅ | publicada | publicação: `0ea3995` (19/12/2026 02h12); auditoria 154 |
| 554 | Marketplace/Franquias | Esconder na tela do licenciado os módulos fora do plano (opção global; desligada = nada muda) | ✅ | publicada | publicação: `600fbc5` (19/12/2026 18h44); sem registro nas auditorias 151–154 |
| 555 | Marketplace/Franquias | Limite do plano na migração, na reativação de usuário e linha a linha na planilha da frota | ✅ | publicada | teste: `test/lic-limites-lote.test.js`; publicação: `600fbc5` (19/12/2026 18h44); sem registro nas auditorias 151–154 |
| 556 | Financeiro | Busca automática do índice (IBGE/FGV) | ⛔ | não implementada | auditoria 152 |
| 557 | Marketplace/Franquias | Abas internas fora do plano escondidas (Frota: OS/Sinistros/Combustível/Entregas; Comercial: Contratos/Precificação; Financeiro: abas do Caixa) | ✅ | publicada | teste: `test/lic-abas-plano.test.js`; publicação: `5f83c82` (19/12/2026 18h55); sem registro nas auditorias 151–154 |
| 558 | Multiempresa | Atalhos do atendimento (Equipe, Nova, Disparos; no celular fechadas/web/nova/robô) escondidos quando a empresa ativa está sem atendimento | ✅ | publicada | teste: `test/lic-abas-plano.test.js`; publicação: `5f83c82` (19/12/2026 18h55); auditoria 154 |
| 559 | Multiempresa | Tela "sem atendimento" aplicada mesmo quando /api/me volta antes do empresa-ativa.js, sem apagar os cartões | ✅ | publicada | teste: `test/multiempresa-atendimento-gate.test.js`; publicação: `5f83c82` (19/12/2026 18h55); auditoria 154 |
| 565 | SAL UX/UI | Contrato de componentes e base visual (ds.css/ds.js) | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 566 | SAL CORE | Painel principal: saudação com pessoa, empresa ativa, CNPJ e unidades | ✅ | publicada | teste: `test/frente130-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 567 | SAL CORE | Painel principal: indicadores por permissão e unidade | ✅ | publicada | teste: `test/frente130-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 568 | SAL CORE | Painel principal: pendências e aprovações unificadas abrindo módulo/aba | ✅ | publicada | teste: `test/frente130-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 569 | SAL CORE | Painel principal: atalhos de ação conforme permissão e plano | ✅ | publicada | teste: `test/frente130-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 570 | SAL CORE | Painel principal: personalizar indicadores/atalhos por usuário | ✅ | publicada | teste: `test/frente142-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 571 | SAL CORE | Painel principal: comparação com período anterior/minigráfico | ✅ | publicada | teste: `test/frente142-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 572 | SAL CORE | Painel principal: agenda do dia detalhada, filtro por unidade, tempo real | ✅ | publicada | teste: `test/frente142-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 573 | SAL BI | Gráficos SVG padrão (barras, linha, rosca), tooltip toque/teclado, paleta acessível, escuro | ✅ | publicada | teste: `test/bi-ds-chart.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 574 | SAL BI | Cabeçalho padrão de relatório na tela e na exportação (?cabecalho=1) | ✅ | publicada | teste: `test/bi-relatorio-cabecalho.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 575 | SAL BI | Hub de relatórios, Orçado × realizado, Indicadores, Fluxo de caixa, Cenários, Diretoria no padrão | ✅ | publicada | teste: `test/bi-relatorio-cabecalho.test.js`, `test/bi-r2-139.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 576 | SAL BI | DRE gerencial comparativo mês a mês no hub | ✅ | publicada | teste: `test/bi-r2-139.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 577 | SAL BI | TCO por carro (vida toda), aging de contas a pagar, PDF do relatório | ✅ | publicada | teste: `test/bi-r2-139.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 578 | Lion (IA) | Painel interno do Lion (empresa/pessoa/módulo, sugestões, histórico) | ✅ | publicada | teste: `test/lion-assistente.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 579 | Lion (IA) | Contexto por módulo dentro das permissões; IA nunca recebe dados HUMAN_ONLY nem de outra empresa | ✅ | publicada | teste: `test/lion-assistente.test.js`, `test/143-comercial-r2.test.js`, `test/146-frota-rent-r3.test.js` (+2); publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 580 | Lion (IA) | Avisos operacionais só leitura | ✅ | publicada | teste: `test/lion-assistente.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 581 | Lion (IA) | Coleta e encaminhamento à fila do setor, com protocolo, nota e auditoria | ✅ | publicada | teste: `test/lion-encaminhamento.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 582 | Lion (IA) | Rastreabilidade das ações do Lion | ✅ | publicada | teste: `test/lion-assistente.test.js`, `test/lion-encaminhamento.test.js`, `test/lion-gestao.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 583 | Lion (IA) | O Lion nunca aprova nem executa operações | ✅ | publicada | teste: `test/lion-assistente.test.js`, `test/154-auditoria-modulos.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 584 | Lion (IA) | Tela para escolher o setor de cada assunto; FAQ da empresa; resumo no encaminhamento; indicadores no BI; 👍/👎 | ✅ | publicada | teste: `test/lion-gestao.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 585 | Lion (IA) | Lion responder financeiro do cliente (saldo, 2ª via) | ⛔ | dependente do proprietário | auditoria 154 |
| 586 | Lion (IA) | Áudio do cliente no WhatsApp | ⛔ | dependente de terceiro | auditoria 154 |
| 587 | SAL FLEET | Quadro de disponibilidade da frota por situação e unidade | ✅ | publicada | teste: `test/frente134-frota-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 588 | SAL FLEET | Ficha do veículo em abas com foto e indicadores | ✅ | publicada | teste: `test/frente134-frota-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 589 | SAL FLEET/SERVICE/SUPPLY/STOCK | Telas no padrão SAL, diálogos do padrão, escuro, celular | ✅ | publicada | teste: `test/frente134-frota-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 590 | SAL FLEET | Foto própria do veículo; disponibilidade futura (calendário); exportar/imprimir; ações em lote | ✅ | publicada | teste: `test/frente141-frota-foto-lote-calendario.test.js`, `test/frente141-frota-front.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 591 | SAL CRM | Ficha do cliente em abas com indicadores e 360º automática | ✅ | publicada | teste: `test/135-ux-comercial.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 592 | SAL CRM | Funil em colunas kanban | ✅ | publicada | teste: `test/135-ux-comercial.test.js`, `test/143-comercial-r2.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 593 | SAL RENT | Cotar com busca no cadastro central (cadastro único) | ✅ | publicada | teste: `test/135-ux-comercial.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 594 | SAL RENT | Pedidos com indicadores e filtro por clique | ✅ | publicada | teste: `test/135-ux-comercial.test.js`, `test/143-comercial-r2.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 595 | SAL RENT/CRM/TENDER | Diálogos do padrão nas telas do Comercial no app.js, Solicitações e Licitações | ✅ | publicada | teste: `test/143-comercial-r2.test.js`, `test/145-ux-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 596 | SAL CRM | Arrastar e soltar no funil; órgão público ligado ao cadastro PJ; consentimento com histórico | ✅ | publicada | teste: `test/143-comercial-r2.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 597 | SAL PEOPLE | Ficha do colaborador em cabeçalho + abas | ✅ | publicada | teste: `test/136-ux-pessoas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 598 | SAL CORE | Configurações agrupadas com título/descrição; menu lateral e seletor no celular | ✅ | publicada | teste: `test/136-ux-pessoas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 599 | SAL PEOPLE/LEGAL/DOCS/GOV | Padrão visual, diálogos do padrão, vazio/erro nas listas principais | ✅ | publicada | teste: `test/136-ux-pessoas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 600 | SAL PEOPLE/LEGAL | Formulários longos em .ds-form; vazio padrão nas tabelas secundárias | ✅ | publicada | teste: `test/144-csp-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 601 | SAL CORE | Índices medidos (listas até 900× mais rápidas no banco grande) | ✅ | publicada | teste: `test/frente137-qualidade.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 602 | SAL CORE | Auditoria das rotas antigas de usuários, ajustes, disparos e conexões, sem segredos | ✅ | publicada | teste: `test/e2e-137-fluxos.test.js`, `test/frente137-qualidade.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 603 | SAL CORE | Auditoria grava a pessoa com o ator das rotas | ✅ | publicada | teste: `test/frente137-qualidade.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 604 | SAL CORE | Conferência de integridade entre módulos (15 checagens, só leitura) | ✅ | publicada | teste: `test/frente142-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 605 | SAL FLEET | Segregação na OS: quem enviou o orçamento não aprova | ✅ | publicada | teste: `test/frente137-qualidade.test.js`, `test/e2e-137-fluxos.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 606 | SAL FLEET | Receita de reserva paga online na rentabilidade do carro | ⬜ | não implementada | P-54; auditoria 153 |
| 607 | SAL FLEET | Pendências da frota calculadas em lote | ✅ | publicada | teste: `test/frente141-frota-pendencias-lote.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 608 | SAL Security | Varredura automática de todas as 1.509 rotas (401/permissão/empresa/unidade/Lion) | ✅ | publicada | teste: `test/seguranca-rotas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 609 | SAL Security | Arquivo recebido de fora aberto isolado (anti-XSS) | ✅ | publicada | teste: `test/seguranca-rotas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 610 | SAL Security | Configurações da instalação só na empresa principal | ✅ | publicada | teste: `test/seguranca-rotas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 611 | SAL Security | Escopo por unidade em pedidos, contratos, OS e compras | ✅ | publicada | teste: `test/seguranca-rotas.test.js`, `test/escopo-modulos.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 612 | SAL Security | CSP de base e HSTS | ✅ | publicada | teste: `test/seguranca-rotas.test.js`, `test/144-csp-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 613 | SAL Security | Registro de acesso a dados pessoais (LGPD art. 37) e relatório do titular completo | ✅ | publicada | teste: `test/154-auditoria-modulos.test.js`, `test/seguranca-rotas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 614 | SAL Security | CSP rígida de scripts | ✅ | publicada | teste: `test/144-csp-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 615 | SAL Security | Escopo por unidade em contabilidade, orçamento, jurídico e marketing | ⛔ | dependente do proprietário | auditoria 154 |
| 616 | SAL UX/UI | Design system: tokens claro/escuro com contraste AA e componentes .ds-* completos | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 617 | SAL UX/UI | Refinamento global (botões, campos, abas, diálogos, tabelas, menu, topo, módulos) sem mexer no JS dos módulos | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 618 | SAL UX/UI | Funções padrão acessíveis (dsToast/Confirm/Prompt/Alert/Escolher/Loading/Busy/Badge) | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 619 | SAL UX/UI | Login com a marca SAL | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 620 | SAL UX/UI | Guia vivo de componentes | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 621 | SAL UX/UI | Trocar confirm()/prompt()/alert() por ds* em todos os módulos | ✅ | publicada | teste: `test/145-ux-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 622 | SAL FINANCE | Telas do Financeiro no padrão (3 seções, cabeçalho, indicadores, badges, vazio/erro) | ✅ | publicada | teste: `test/fin-ux-133.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 152 |
| 623 | SAL FINANCE | Baixa parcial em formulário único | ✅ | publicada | teste: `test/fin-ux-133.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 152 |
| 624 | SAL FINANCE | Faturamento e Despesas no padrão | ✅ | publicada | teste: `test/fin-ux-133.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 152 |
| 625 | SAL ACCOUNTING | Contabilidade no padrão (estorno e envio do lote em formulário) | ✅ | publicada | teste: `test/fin-ux-133.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 152 |
| 626 | SAL TAX | Fiscal no padrão (tabelas rolam no celular, aviso de estimativa) | ✅ | publicada | teste: `test/fin-ux-133.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 152 |
| 627 | SAL FINANCE | Lista de Lançamentos refeita no código-fonte (hoje adaptada na tela) | ✅ | publicada | teste: `test/144-csp-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 152 |
| 632 | SAL BI | DRE gerencial mês a mês, TCO por carro, aging de contas a pagar, PDF do hub e favoritos | ✅ | publicada | teste: `test/bi-r2-139.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 633 | SAL BI | Seguro/IPVA no TCO como valores informativos | ✅ | publicada | teste: `test/frente149-custo-documentos.test.js`; publicação: `94c2145` (20/12/2026 22h17); P-57; auditoria 154 |
| 634 | Lion | Setor de cada assunto em Ajustes, resumo no encaminhamento, 👍/👎 e indicadores no BI | ✅ | publicada | teste: `test/lion-gestao.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 635 | Lion | FAQ da empresa com revisão humana antes de publicar | ✅ | publicada | teste: `test/lion-assistente.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 636 | SAL CORE | Painel principal r2: personalizar, comparação, agenda do dia, filtro de unidade, tempo real, SAL DOCS | ✅ | publicada | teste: `test/frente142-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 637 | SAL Security | Tela da conferência de integridade | ✅ | publicada | teste: `test/frente142-painel.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 638 | Frota | Foto própria do veículo (cifrada, no backup) | ✅ | publicada | teste: `test/frente141-frota-foto-lote-calendario.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 639 | Frota | Calendário de disponibilidade por carro, por categoria e por dia | ✅ | publicada | teste: `test/frente141-frota-foto-lote-calendario.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 640 | Frota | CSV da lista, impressão da ficha, ações em lote com motivo e auditoria (frota.lote) | ✅ | publicada | teste: `test/frente141-frota-foto-lote-calendario.test.js`, `test/frente141-frota-front.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 641 | Frota | Pendências calculadas em lote (lista 777→104 ms com 1.500 carros) | ✅ | publicada | teste: `test/frente141-frota-pendencias-lote.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 642 | SAL CRM | Funil com arrastar e soltar, teclado e "Mover para…" no celular | ✅ | publicada | teste: `test/143-comercial-r2.test.js`, `test/frente148-acabamento-r4.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 643 | SAL CRM | Indicadores na lista de clientes; consentimento de marketing com evidência e histórico | ✅ | publicada | teste: `test/143-comercial-r2.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 644 | SAL TENDER | Órgão da licitação/contrato ligado a cliente PJ; bloco na ficha do órgão; selo e indicadores | ✅ | publicada | teste: `test/143-comercial-r2.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 645 | SAL RENT | Comercial, Solicitações, Licitações e Disparos sem diálogo nativo | ✅ | publicada | teste: `test/143-comercial-r2.test.js`, `test/144-csp-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 646 | SAL RENT | Contrato público → reserva/locação; desfazer etapa do funil pelo aviso | ✅ | publicada | teste: `test/146-frota-rent-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 647 | SAL Security | /api/portal/meta sem dados de SMTP/Dropbox fora do admin principal | ✅ | publicada | teste: `test/144-csp-ux.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 648 | SAL Security | CSP com connect-src/img-src restritos; páginas de impressão sem onclick inline | ✅ | publicada | teste: `test/147-csp-paginas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 649 | SAL UX/UI | Formulários longos em .ds-form com erro por campo (RH, Jurídico, Frota, Compras) | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 650 | SAL UX/UI | Demais formulários em rep-filters | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 655 | SAL UX/UI | Nenhum diálogo nativo no painel (trava em teste) | ✅ | publicada | teste: `test/145-ux-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 656 | SAL UX/UI | Tokens de reserva, texto sobre cor e texto de situação no escuro (AA) | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 657 | SAL UX/UI | dsForm* no ds.js; indicador de rolagem nas faixas de KPI; guia com CSP rígida | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 658 | SAL UX/UI | Helpers locais ask/dsAsk migrados para dsPrompt({valor}); módulos chamando dsForm* direto | ✅ | publicada | publicação: `d551175` (20/12/2026 20h18); sem registro nas auditorias 151–154 |
| 659 | SAL UX/UI | dsToast com ação (Desfazer) clicável com diálogo aberto | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 660 | Frota | OS ocupa o carro até a previsão de término; alterar previsão pelo calendário | ✅ | publicada | teste: `test/146-frota-rent-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 661 | Frota | Remarcar manutenção agendada (arrastar ou Remarcar…) com conflito no servidor e auditoria | ✅ | publicada | teste: `test/146-frota-rent-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 153 |
| 662 | Frota | Remarcar OS aprovada ainda não iniciada | ✅ | publicada | teste: `test/frente148-acabamento-r4.test.js`; publicação: `d551175` (20/12/2026 20h18); auditoria 153 |
| 663 | SAL TENDER | Gerar pedido de reserva a partir do contrato público vigente | ✅ | publicada | teste: `test/146-frota-rent-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 664 | SAL TENDER | Preço do contrato público aplicado direto na cotação | ⛔ | dependente do proprietário | P-61; auditoria 151 |
| 665 | SAL CRM | Desfazer mudança de etapa no funil (8 s) | ✅ | publicada | teste: `test/146-frota-rent-r3.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 151 |
| 666 | SAL Security | CSP rígida de scripts em todas as páginas do servidor (impressão, públicas, aceite); chat do site com nonce | ✅ | publicada | teste: `test/147-csp-paginas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 667 | SAL Security | CSP do painel com connect/img/media/font restritos | ✅ | publicada | teste: `test/frente148-acabamento-r4.test.js`, `test/seguranca-rotas.test.js`, `test/147-csp-paginas.test.js`; publicação: `e27b978` (20/12/2026 18h02); auditoria 154 |
| 668 | SAL Security | img-src sem https: (foto do modelo por arquivo) | 🟡 | pendente de configuração | teste: `test/frente148-acabamento-r4.test.js`; P-62; auditoria 154 |
| 669 | SAL Security | style-src sem unsafe-inline | ⬜ | não implementada | auditoria 154 |
| 670 | SAL UX/UI | Formulários r3 em .ds-form (RH documento/afastamento; Jurídico parte/prazo/audiência/documento; Compras emitir/receber) | ✅ | publicada | publicação: `e27b978` (20/12/2026 18h02); sem registro nas auditorias 151–154 |
| 671 | Impressão | Contrato impresso e relatório LGPD estouram a largura no celular | ✅ | publicada | publicação: `d551175` (20/12/2026 20h18); sem registro nas auditorias 151–154 |
| 672 | Comercial | Foto do modelo de veículo por arquivo cifrado (endereço antigo ainda vale) | ✅ | publicada | teste: `test/frente148-acabamento-r4.test.js`; publicação: `d551175` (20/12/2026 20h18); auditoria 151 |
| 679 | Frota/Finanças | Seguro e IPVA/licenciamento como custo do carro pelos documentos, rateados pela vigência (função única) | ✅ | publicada | teste: `test/frente149-custo-documentos.test.js`; publicação: `94c2145` (20/12/2026 22h17); auditoria 152/153 |
| 680 | Frota | Documento de seguro (valor + vigência) e IPVA/licenciamento (valor + exercício) obrigatórios | ✅ | publicada | teste: `test/frente149-custo-documentos.test.js`; publicação: `94c2145` (20/12/2026 22h17); auditoria 153 |
| 681 | Frota | Aviso "Revise o custo fixo mensal" + "Já revisei" auditado (sem alterar valores) | ✅ | publicada | teste: `test/frente149-custo-documentos.test.js`; publicação: `94c2145` (20/12/2026 22h17); auditoria 153 |
| 682 | Financeiro | Conta a pagar ligada ao documento do carro, sem dupla contagem; gerar, ligar e desligar auditados, só humano | ✅ | publicada | teste: `test/frente149-custo-documentos.test.js`; publicação: `94c2145` (20/12/2026 22h17); auditoria 152 |
| 683 | BI | TCO por carro com seguro e IPVA no custo | ✅ | publicada | teste: `test/frente149-custo-documentos.test.js`; publicação: `94c2145` (20/12/2026 22h17); auditoria 154 |
| 684 | Precificação | Pneus nas partes do custo | ✅ | publicada | teste: `test/precificacao.test.js`; publicação: `3287455` (20/12/2026 23h23); P-63; auditoria 151 |
| 685 | Frota | Prêmio da apólice coletiva repartido por carro | ✅ | publicada | teste: `test/frente150-apolice-coletiva.test.js`; publicação: `a6af969` (21/12/2026 01h03); P-64; auditoria 153 |
| 686 | Frota | Valor de IPVA/licenciamento buscado na Sefaz/Detran-MT | ⛔ | dependente de terceiro | auditoria 153 |
| 693 | Frota | Apólice coletiva: prêmio dividido automaticamente entre os carros (mesmo valor na Rentabilidade, TCO, BI e Precificação) | ✅ | publicada | teste: `test/frente150-apolice-coletiva.test.js`; publicação: `a6af969` (21/12/2026 01h03); sem registro nas auditorias 151–154 |
| 694 | Frota | Quadro "Divisão do prêmio por carro" na apólice, com CSV | ✅ | publicada | teste: `test/frente150-apolice-coletiva.test.js`; publicação: `a6af969` (21/12/2026 01h03); sem registro nas auditorias 151–154 |
| 695 | Frota | Documento de seguro ligado à apólice, aviso de provável duplicado e botão para ligar | ✅ | publicada | teste: `test/frente150-apolice-coletiva.test.js`; publicação: `a6af969` (21/12/2026 01h03); sem registro nas auditorias 151–154 |
| 696 | Frota | Conta a pagar do prêmio nunca é custo do carro (mesmo com placa) | ✅ | publicada | teste: `test/frente150-apolice-coletiva.test.js`; publicação: `a6af969` (21/12/2026 01h03); sem registro nas auditorias 151–154 |
| 697 | Frota | Parcela do prêmio lançada à mão no Financeiro com placa reconhecida como pagamento da apólice | ⬜ | não implementada | sem registro nas auditorias 151–154 |
| 698 | Frota | Lista geral de documentos duplicados com apólice na aba Documentos e chaves | ⬜ | não implementada | sem registro nas auditorias 151–154 |
| 699 | Sinistros | Reembolso do prêmio de apólice cancelada | ⛔ | dependente de terceiro | sem registro nas auditorias 151–154 |
| 704 | Contabilidade | Baixa com juros/multa ou desconto contabilizada com a diferença em conta própria (sem resto em Clientes/Fornecedores) | ✅ | publicada | teste: `test/frente152-consistencia-fin-contabil.test.js`; publicação: `71bae9d` (21/12/2026 01h26); P-18; auditoria 152 |
| 705 | Contabilidade | Divergências: baixa sem conta que ganhou movimentação de caixa; valor alterado depois de contabilizado | ✅ | publicada | teste: `test/frente152-consistencia-fin-contabil.test.js`; publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 706 | Contabilidade | Conferência automatizada Caixa × balancete × Financeiro × DRE × BI | ✅ | publicada | teste: `test/frente152-consistencia-fin-contabil.test.js`; publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 707 | Contabilidade | Adiantamentos/reembolsos rateados classificados por categoria e conta de adiantamento | ⬜ | não implementada | P-66; sem registro nas auditorias 151–154 |
| 708 | Frota/Suprimentos | Rotas de reprovação, transferência, chaves, preventiva, pneus, recall, venda, sinistro, pedágio e patrimônio testadas por HTTP com permissão e isolamento | ✅ | publicada | teste: `test/auditoria153-operacao-http.test.js`; publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 709 | Multiempresa | Varredura automática de todas as rotas GET (empresa do grupo e licenciado) | ✅ | publicada | teste: `test/154-auditoria-multiempresa.test.js`; publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 710 | Multiempresa | Setores da SAL escondidos da empresa de licenciado (RH, Tarefas, Qualidade, Lion) | ✅ | publicada | teste: `test/154-auditoria-modulos.test.js`; publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 711 | SAL Security | 2FA por WhatsApp (código no WhatsApp; autenticador como alternativa) | ✅ | publicada | teste: `test/2fa-whatsapp.test.js`; publicação: `ef6f9b3` (18/12/2026 23h21); sem registro nas auditorias 151–154 |
| 712 | Governança | Manual de operação do dia a dia por módulo (não técnico) | ✅ | publicada | publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 713 | Governança | Manual administrativo (permissões, opções desligadas, integrações, 2FA, auditoria) | ✅ | publicada | publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 714 | Governança | Documentação de backup, recuperação e rollback | ✅ | publicada | publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 715 | Governança | Lista de integrações operacionais e dependências externas | ✅ | publicada | publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |
| 716 | Comercial/Portais | Auditoria final 151: isolamento entre empresas, permissões e Minha conta pelo servidor de verdade; site sem diálogo nativo | ✅ | publicada | teste: `test/151-auditoria-comercial.test.js`, `test/151-site-paginas.test.js`; publicação: `71bae9d` (21/12/2026 01h26); sem registro nas auditorias 151–154 |

## Limitações deste relatório

- **Nada foi conferido em produção.** "Publicada" significa que o código estava em um commit listado na tabela de Publicações; a própria tabela registra uma publicação recusada pelo build (frente 148, 20/12 18h47, corrigida às 20h18) — a conferência no ar é a anotada pela coordenação em cada linha, não refeita aqui.
- A data de publicação de cada item é inferida pela existência do arquivo de evidência na árvore do commit (ou pelo número da frente). Um arquivo de teste ou de código antigo pode ter recebido a funcionalidade depois; nesses casos o commit indicado pode ser anterior ao real. Como todas as frentes até a 149 estão cobertas por alguma linha da tabela, isso afeta o *qual* commit, não o *se* foi publicado.
- As auditorias 152–154 também corrigiram funcionalidades já publicadas antes (`ef0820d`, `cd6662c`, `8cba974`); o commit indicado para elas é o da primeira publicação, e as correções entraram em `71bae9d`.
- "Testada" quer dizer que existe arquivo de teste que cita ou cobre a funcionalidade; não é medida de cobertura de código. Telas conferidas só no Playwright (sem teste em `test/`) não contam como teste automatizado.
- A classificação de ⛔/🟡 depende do que as auditorias 151–154 registraram; 70 linhas não têm auditoria e foram classificadas só pela observação do catálogo.
- Opções que existem prontas mas **desligadas por padrão** (ex.: 2FA opcional, inatividade, avisos automáticos, opções de licenciamento) só foram classificadas como "pendente de configuração" quando a auditoria assim registrou; a lista completa das opções desligadas está em `docs/MANUAL-ADMINISTRATIVO.md`.
- O site público (`site-aluguenasal/`) é publicado à parte pelo dono no terminal da hospedagem; estar em `main` não significa estar no ar no site (ver P-70, republicação pendente da versão 20261221a).
- Nenhuma funcionalidade foi classificada como validada operacionalmente por falta de registro de uso real; isso não quer dizer que não funcione, e sim que a validação cabe ao dono e à equipe.
- Os nomes de módulos são os do catálogo, sem unificação (o mesmo assunto aparece com nomes diferentes em ondas diferentes).
