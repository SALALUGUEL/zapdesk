# 🏛️ Licitações e contratos públicos

Botão **Licitações** na barra lateral. Aparece para quem tem a permissão (Ajustes › Usuários › coluna **Licitações**); administradores sempre veem.

## Abas

- **⚠️ Pendências**: resumo (licitações em andamento, sessões em 7 dias, contratos vigentes, receita mensal, veículos em contrato, a receber, pagamento atrasado, certidões vencendo) e a lista do que precisa de atenção:
  - sessão/prazo de licitação em até 7 dias;
  - contrato terminando em até 90 dias (hora de pedir a prorrogação);
  - reajuste anual (data-base + 12 meses) em até 60 dias;
  - garantia contratual vencendo em até 30 dias;
  - notas fiscais com pagamento atrasado (vencimento = emissão + prazo do contrato, padrão 30 dias);
  - certidões vencendo em até 15 dias ou vencidas.
- **📑 Licitações**: órgão, modalidade, número, objeto, veículos, data da sessão, valor estimado, nosso lance, situação (prospecção → análise → proposta → disputa → habilitação → recurso → ganha/perdida/desistida/cancelada) e link do edital. Em uma licitação, **🏆 Ganhamos: criar o contrato** cria o contrato já com órgão, objeto, veículos e valor, e marca a licitação como ganha.
- **📄 Contratos**: vigência, valor mensal e total, veículos, garantia, empenho/ata, fiscal, prazo de pagamento.
  - **Notas fiscais e pagamentos**: lance a nota por competência (MM/AAAA); o sistema calcula o vencimento e marca o atraso; clique **recebido** quando o órgão pagar.
  - **Aditivos, reajustes e ocorrências**: aditivo de prazo muda o fim da vigência; aditivo de valor muda o valor total; reajuste muda o valor mensal e a data-base; apostilamento e ocorrência ficam só no histórico.
- **🗂️ Certidões**: CND federal, FGTS, CNDT, estadual, municipal, falência etc., com validade e o arquivo (PDF/imagem, guardado criptografado).

O painel do gestor mostra **Licitações: pendências** e **Órgãos públicos: pagamento atrasado**.

## Permissões

- `licitacoes.ver` / `licitacoes.editar`: só pessoas (não entram no padrão de agentes). O botão "Licitações" na tabela de usuários concede as duas.

## API

`/api/licitacoes`: `GET /meta`, `/resumo`, `/pendencias`; `GET|POST /licitacoes`, `GET|PUT /licitacoes/:id`; `GET|POST /contratos`, `GET|PUT /contratos/:id`, `POST /contratos/:id/eventos`, `POST /contratos/:id/notas`, `PUT /notas/:id`; `GET|POST /certidoes`, `PUT /certidoes/:id`, `GET /certidoes/:id/arquivo`.
