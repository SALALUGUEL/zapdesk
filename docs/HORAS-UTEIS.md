# Calendário de horas úteis (SAL CORE, migração `108_horas_uteis`)

Calendário compartilhado para contar prazos **só dentro do expediente** da empresa. Fica em
**Ajustes › 🏢 Empresas e unidades › ⏰ Calendário de horas úteis**.

- Código: `src/core/horas-uteis.js` (cálculo, sem migração — pode ser importado por qualquer módulo) e
  `src/horas-uteis.js` (migração, configuração e rotas `/api/horas-uteis`).
- Testes: `test/core-horas-uteis.test.js`.

## Regra de ouro: desligado, nada muda

- **Não existe expediente padrão.** Enquanto a empresa não salvar o seu, o calendário é "não configurado" e toda
  função devolve o tempo **corrido** (exatamente como antes).
- Cada módulo tem a sua **opção**, desligada por padrão (`company_settings`, `'1'` = ligada). Uma opção só pode ser
  ligada depois de salvar o expediente.

| Opção | Módulo | O que muda quando ligada |
|---|---|---|
| `horas_uteis_atendimento_sla` | Atendimento (`src/atendimento-avancado.js`) | o SLA de 1ª resposta e de resolução conta só minutos dentro do expediente (o alerta continua só no horário de atendimento) |
| `horas_uteis_governanca_sla` | Governança (`src/governanca.js`) | idade dos pedidos, situação do prazo e indicadores de SLA em horas úteis (a tela avisa na nota) |
| `horas_uteis_fiscal_sugestao` | Fiscal (`src/fiscal.js`) | vencimento que cai em feriado ganha `due_sugerido`/`due_feriado`/`due_sugestao_nota` (antecipa ou posterga conforme a regra da obrigação). **O vencimento calculado (`due`) não muda.** |
| `horas_uteis_licitacoes_sugestao` | Licitações (`src/licitacoes/tender.js`) | `suggested_feriados`: segunda sugestão que também pula os feriados do calendário. **A sugestão de sempre não muda**; o edital e o calendário do órgão prevalecem |

## Expediente

Por dia da semana (0 = domingo … 6 = sábado), até 4 faixas `HH:MM-HH:MM` (ex.: `08:00-12:00, 13:00-18:00`), em
ordem e sem sobreposição. Dia sem faixa = sem expediente. Fuso de Cuiabá (UTC−4 fixo, como no resto da plataforma).

## Feriados (sem tabela nova)

1. **Nacionais de data fixa** (opção "considerar feriados nacionais", marcada por padrão no formulário):
   Lei 662/1949 art. 1º na redação da Lei 10.607/2002 (01/01, 21/04, 01/05, 07/09, 02/11, 15/11, 25/12 —
   planalto.gov.br, consultada em 19/12/2026), Lei 6.802/1980 (12/10) e Lei 14.759/2023 (20/11, a partir de 2024).
   Carnaval, Sexta-feira Santa e Corpus Christi **não** entram (não são feriado nacional do expediente comum por lei
   federal): a empresa cadastra se valerem na sua cidade.
   **Feriado estadual de Mato Grosso (frente 200, P-196e; conferido em 22/12/2026):** o único é o 20 de novembro — Lei
   Estadual nº 7.879, de 27/12/2002, art. 1º (al.mt.gov.br). Desde 2024 a mesma data é feriado nacional (Lei 14.759/2023),
   então já está na lista acima e **nenhuma data estadual a mais foi cadastrada**. Os decretos anuais do Estado (nº
   1.787/2025 para 2026 e nº 2.376/2026 para 2027, Diário Oficial de MT) só trazem feriados nacionais e pontos
   facultativos; ponto facultativo não é feriado e não entra. O acréscimo de tarifa por feriado (docs do calendário de
   tarifa) não muda: continua só com os feriados nacionais de data fixa definidos pelo dono.
2. **Feriados da empresa** (estaduais/municipais, dias sem expediente): gravados na **mesma tabela do Jurídico**
   (`legal_holidays`, migração 063) com a coluna nova `expediente`:
   - `0` — só prazos do Jurídico (padrão; todas as linhas que já existiam);
   - `1` — Jurídico **e** expediente (marcar "vale também para os prazos do Jurídico");
   - `2` — só expediente: **não** entra na contagem dos prazos processuais nem aparece na lista do Jurídico.
   Arquivar em vez de apagar (motivo na auditoria).

## Funções (`src/core/horas-uteis.js`)

- `makeCalendar(cfg, holidayFn)` — calendário puro: `addMinutes(ts, min)`, `minutesBetween(a, b)`,
  `addBusinessDays(iso, n)`, `isWorkday(iso)`, `isHoliday(iso)`, `nextBusinessDay`, `prevBusinessDay`.
- `calendarFor(cid)` — calendário da empresa; `calendarIfOn(cid, opção)` — calendário só se a opção estiver ligada
  **e** o expediente salvo (senão `null`, e o módulo segue o cálculo de sempre).
- `holidayAwareWeekend(cid)` — "não útil" = sábado, domingo ou feriado do calendário (para prazos de terceiros).

## Permissões e auditoria

- Ver: qualquer pessoa da empresa. Alterar expediente, opções e feriados: `empresas.gerenciar` (HUMAN_ONLY). O Lion
  não vê nem altera.
- Auditoria: `horas_uteis.expediente`, `horas_uteis.opcoes`, `horas_uteis.feriado`, `horas_uteis.feriado_arquivado`.
- Isolamento por `company_id` (expediente, opções e feriados de uma empresa não valem para outra).

## API (`/api/horas-uteis`, login obrigatório)

| Método | Rota | O quê |
|---|---|---|
| GET | `/` | expediente, opções, feriados da empresa e nacionais do ano |
| PUT | `/expediente` | `{ dias: { "1": [["08:00","12:00"],["13:00","18:00"]], ... }, feriados_nacionais }` |
| PUT | `/opcoes` | `{ horas_uteis_atendimento_sla: true, ... }` |
| GET/POST | `/feriados` | lista / inclui (`date`, `end_date`, `description`, `source`, `juridico`) |
| POST | `/feriados/:id/arquivar` | arquiva (`reason`) |
| GET | `/simular?inicio=AAAA-MM-DDTHH:MM&minutos=N` (ou `&fim=`) | soma/mede horas úteis |

## Limites conhecidos

- O relatório de atendimento (tempos médios e % no SLA) continua em tempo corrido; só o alerta de SLA usa horas úteis.
- Fuso fixo de Cuiabá; uma empresa em outro fuso precisaria de configuração própria.
