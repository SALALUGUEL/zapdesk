# Pedido de exportação dos dados do LOCAVIA (para o dono enviar à InfoSistemas)

Texto pronto para copiar e enviar pelo canal de suporte do LOCAVIA. É um pedido de cópia dos dados da própria SAL; não cancela nem altera nenhum serviço. Liga com as pendências P-04, P-23, P-171a, P-177a/b e P-179a.

---

Assunto: Solicitação de exportação completa dos dados — SAL Aluguel de Carros

Prezados,

Solicitamos a exportação completa dos dados da nossa base no LOCAVIA, para conferência e cópia de segurança interna.

1. Formato: planilhas em .xlsx ou .csv (não .xls antigo), uma por cadastro ou relatório, com a linha de títulos das colunas. Pedimos que informem a codificação dos arquivos e o formato das datas e dos valores (separador de milhar e de decimal).

2. Conteúdo, com todos os campos de cada tela:
   - Pessoas: clientes PF e PJ, condutores, fornecedores, endereços, contatos, situação e análise de crédito.
   - Veículos: cadastro completo, movimentações, taxas (IPVA, licenciamento, seguro), implementos e contratos de alienação com as parcelas.
   - Tarifas: RAC, tarifas acordo e CaaS.
   - Contratos master (Fleet), com os itens (modelo, quantidade, valores, franquia, serviços adicionais) e os contratos por placa, abertos e encerrados.
   - Contratos RAC, abertos e encerrados, e reservas futuras.
   - Financeiro: contas a receber e a pagar (em aberto e histórico), faturas, recibos, notas de débito e a numeração atual de cada documento por CNPJ.
   - Multas, ordens de serviço, plano de manutenção, sinistros, requisições, ordens de compra e notas fiscais de entrada.

3. Anexos: os arquivos anexados aos cadastros e contratos (CNH, contratos assinados, comprovantes), em lote, com a indicação de a qual registro cada arquivo pertence (por exemplo, o número do contrato ou o código do cliente no nome do arquivo ou em uma planilha de índice).

4. Chaves: em cada planilha, o código interno do registro e os códigos que ligam um cadastro ao outro (cliente do contrato, veículo do contrato, item do contrato master).

Pedimos também que informem o prazo para a entrega e se há custo.

Atenciosamente,
SAL Aluguel de Carros Ltda.

---

## Depois que o arquivo chegar

1. Não envie o arquivo por chat nem coloque no repositório (tem dados de clientes). Guarde na pasta do Dropbox da empresa.
2. Avise na conversa de desenvolvimento que o arquivo chegou e em qual pasta está.
3. O ensaio de migração (docs/ENSAIO-MIGRACAO-177.md) é refeito com o formato real antes do dia do corte.
