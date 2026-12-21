# Migração do LOCAVIA para a plataforma SAL (M25)

Iniciada em 17/12/2026 por decisão do dono ("migração do LOCAVIA já podemos começar a trabalhar").

**Regra que não muda:** o LOCAVIA continua funcionando normalmente até a SAL estar implementada, testada,
homologada e o dono autorizar o corte por escrito. Nada é desligado, cancelado ou alterado no LOCAVIA.

## Fases

| Fase | O que é | Quem | Situação |
|---|---|---|---|
| 1. Inventário | O que existe no LOCAVIA: cadastros, contratos, faturas, financeiro, multas, anexos; volumes; últimos números por CNPJ | Suporte do LOCAVIA + dono | em andamento (conversa com o suporte) |
| 2. Exportação | Como tirar os dados: exportação completa (banco/planilhas/API), formato, custo, prazo | Suporte do LOCAVIA | aguardando resposta |
| 3. Mapeamento | Cada campo do LOCAVIA → campo da SAL; o que não tem par vira observação; nenhuma informação inventada | SAL (Claude) | ferramenta pronta (docs/MIGRACAO.md); depende da fase 2 |
| 4. Importação de teste | Importar numa base de teste (cópia), nunca direto em produção; relatório de linhas importadas, recusadas e por quê | SAL (Claude) | ferramenta pronta (docs/MIGRACAO.md); depende da fase 2 |
| 5. Validação lado a lado | Conferir amostras: clientes, carros, contratos abertos, saldos a receber, últimos números | Dono/equipe | depende da fase 4 |
| 6. Corte | Data combinada, importação final, numeração continua (contrato 3218/1 → 3218/2; fatura por CNPJ) | Só com autorização do dono | — |

## O que a SAL já tem pronto para receber

- Continuação da numeração de contratos (padrão base/renovação 3218/1, 3218/2) e de faturas/recibos por CNPJ: falta só o último número de cada CNPJ.
- Importação por planilha (XLSX) de cadastros em vários módulos (CRM, frota, caixa, contabilidade, combustível, RH, orçamento).
- Pastas de clientes no Dropbox já vinculadas ao CRM.
- Importador genérico de planilhas (📥 Migração, migração 118, docs/MIGRACAO.md): um arquivo XLSX/CSV por entidade, mapeamento de colunas salvo e reaproveitável, simulação obrigatória com relatório por linha, importação com id do lote e desfazer, tela de continuação da numeração (último contrato e última fatura/recibo por CNPJ) e conferência lado a lado para a fase 5. Fazer primeiro numa base de teste (cópia).
- Frente 171 (21/12/2026): o importador cobre **todas as entidades das frentes 167–170** — cadastro completo de cliente e veículo, condutores, endereços, contatos, crédito, Tarifas Acordo, tarifas RAC e CaaS, taxas do veículo, contrato master e contratinhos abertos (operacionais, ciclo atual), contratos RAC abertos, faturas em aberto com parcelas, alienações com parcelas restantes, OS e itens, sinistros, desmobilizações e NF de entrada. A linha inteira de cada planilha fica guardada (nenhum campo perdido, consultável na ficha), simulação com relatório de conferência (em aberto por cliente, divergências, colunas sem par), chave de origem contra duplicidade, nada de cobrança/mensagem automática e anexos por ZIP ligados pela chave. Layout provável por entidade em docs/MIGRACAO.md — **formato real ainda não confirmado** (depende da exportação da InfoSistemas).

## Perguntas para o suporte do LOCAVIA

1. É possível exportar **todos** os dados da nossa conta? Em que formato (planilhas, arquivo do banco de dados, API)? Tem custo e prazo?
2. Quais relatórios/exportações já existem prontos no sistema para: clientes (PF/PJ, contatos, CNH), veículos (placa, chassi, Renavam, km), contratos (abertos e encerrados, valores, datas), faturas e recibos, contas a receber e a pagar, multas, manutenções, caução?
3. Os documentos anexados (CNH, contratos assinados, fotos de vistoria) podem ser baixados em lote?
4. Qual o último número de contrato e de fatura emitidos em cada CNPJ da nossa conta? (Ou como consultar.)
5. Existe API documentada? Se sim, onde fica a documentação e como gerar a chave de acesso?
6. Depois que pararmos de usar, por quanto tempo os dados continuam disponíveis para consulta/exportação?

## Mensagens

As mensagens ao suporte saem pelo WhatsApp da SAL no ZapDesk. Cada mensagem escrita pelo Claude
precisa ser **aprovada por um administrador** no painel antes de sair (Configurações › Canal oficial ›
Pedidos do Claude). Nenhuma senha ou dado de cliente é enviado ao suporte.

Primeira mensagem (o dono envia do ZapDesk para abrir a conversa):

> Olá! Aqui é da SAL – Aluguel de Veículos (cliente LOCAVIA). Estamos organizando uma cópia completa dos
> nossos dados e queremos entender as opções de exportação. Pode nos ajudar com algumas perguntas?
> 1) Dá para exportar todos os dados da nossa conta (clientes, veículos, contratos, faturas, financeiro,
> multas)? Em qual formato (planilha, banco de dados ou API) e há custo?
> 2) Os anexos (CNH, contratos assinados, fotos de vistoria) podem ser baixados em lote?
> 3) Existe API documentada? Onde fica a documentação?
> Obrigado!

## Registro da conversa

| Data | Pergunta/resposta | Próximo passo |
|---|---|---|
| — | — | — |
