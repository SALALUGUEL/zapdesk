# Integrações e dependências externas — Plataforma SAL

Situação de cada integração com serviços de fora, o que falta e quem faz. Baseado em `docs/INTEGRACOES.md` (Central de
integrações), `sal/CATALOGO-MODULOS.md` e `sal/PENDENCIAS.md` (números P-xx). Situação de 21/12/2026.

A situação **ao vivo** de cada integração está na tela **🔌 Integrações** (Ativa / Inativa / Pendente / Bloqueada). Este
documento explica o porquê e o próximo passo. Como ativar cada uma: `docs/MANUAL-ADMINISTRATIVO.md`, seção 4.

## Legenda

| Situação | Quer dizer |
|---|---|
| ✅ **Operacional** | Pronta e em uso, ou não precisa de credencial (só ligar/usar) |
| 🟡 **Preparada — pendente de configuração** | O código está pronto e testado; falta uma conta, chave, senha ou um "ligar" na tela |
| ⛔ **Dependente de terceiro** | O código da integração **não existe**, porque depende de contrato, convênio, API ou decisão; nada é simulado |
| ➖ **Fora do escopo** | Não será feito no sistema de propósito (é feito por outro profissional ou sistema oficial) |

---

## 1. Atendimento e comunicação

| Integração | Situação | O que falta | Quem faz |
|---|---|---|---|
| WhatsApp por QR Code (Baileys, não oficial) | ✅ Operacional | Manter o celular da empresa conectado (⚙️ › WhatsApp) | Administrador |
| WhatsApp API oficial (Meta direto, Telnyx ou 360dialog — Coexistence) | 🟡 Preparada (nada ligado) | Conta empresarial verificada, número e credenciais; as credenciais vão nas variáveis do servidor (mudança no servidor, exige autorização do dono); troca do provedor só com autorização (P-09) | Dono (conta e autorização) + desenvolvimento |
| Chat do site | 🟡 Preparada | Já colado nas páginas do site; falta publicar o site pelo terminal do hPanel (se ainda não foi) e **ligar** em ⚙️ › Chat do site | Dono/administrador |
| Notificações no aparelho (Web Push) | ✅ Operacional | Cada pessoa ativa no próprio aparelho (🔔 Avisos) | Cada pessoa |
| Avaliação no Google (convite após nota 4 ou 5) | 🟡 Preparada | Ligar e informar o link de avaliação em ⚙️ › Setores e robô | Administrador |
| E-mail de saída do sistema (SMTP) — códigos de acesso, faturas, régua, relatórios agendados | 🟡 Preparada | Digitar servidor e senha do e-mail na tela (Solicitações › ⚙️ Ajustes) (P-10) | Dono |
| E-mail de cada pessoa (IMAP/SMTP dentro da plataforma) | 🟡 Preparada | Cada pessoa cadastra a própria caixa e senha na tela (P-10) | Cada pessoa |
| Instagram e Messenger | ⛔ Dependente de terceiro | Conta Meta e credenciais | Dono |
| Webhooks de saída (enviar eventos a outros sistemas) | ✅ Operacional | Cadastrar as URLs de destino, se houver (⚙️ › 🔗 Webhooks de saída) | Administrador |

## 2. Comercial, pagamentos e contratos

| Integração | Situação | O que falta | Quem faz |
|---|---|---|---|
| Gateway Asaas — Pix, boleto e link na fatura, com baixa automática | 🟡 Preparada | Abrir a conta (sandbox, depois produção), colar a chave no cofre e cadastrar o webhook (P-05) | Dono |
| Asaas — pagamento online da reserva (Minha conta) | 🟡 Preparada | A mesma chave e webhook acima (P-05) | Dono |
| Asaas — caução no cartão (pré-autorização) | 🟡 Preparada | Mesma chave (P-05); pedir ao Asaas o enquadramento MCC 7512 e o prazo estendido; conferir no sandbox três pontos que a documentação do Asaas não deixa claros (`docs/PAGAMENTOS.md`) | Dono + desenvolvimento (teste no sandbox) |
| Estorno iniciado pelo sistema (devolver pelo Asaas) | ⛔ Dependente de terceiro | Chave do Asaas (P-05); hoje o estorno é feito no painel do Asaas | Dono |
| Boleto/Pix nas parcelas dos acordos de dívida | ⛔ Dependente de terceiro | P-05 | Dono |
| Assinatura digital de contratos (Clicksign) | ⛔ Dependente de terceiro | Conta e token de API, sandbox primeiro (P-07). Hoje: aceite eletrônico simples por link com CPF/CNPJ, ou papel assinado | Dono |
| Plataformas de reserva externas | ⛔ Dependente de terceiro | Decidir quais plataformas e obter documentação/credenciais (P-21, adiada pelo dono) | Dono |
| Comparação com preços de concorrentes | ⛔ Dependente de terceiro | Fonte externa de dados | Dono |
| Consulta de crédito (birôs) | ⛔ Dependente de terceiro | Contrato com birô | Dono |
| Negativação e protesto | ⛔ Dependente de terceiro | Birô/cartório | Dono |
| Lion (IA) responder assuntos financeiros ao cliente | ⛔ Decisão | Decisão do dono e regra de confirmação de identidade (P-56) | Dono |

## 3. Frota

| Integração | Situação | O que falta | Quem faz |
|---|---|---|---|
| Rastreamento/telemetria | ⛔ Dependente de terceiro | Nome do fornecedor já contratado, documentação e credencial (P-06) | Dono |
| Consulta automática de multas (SENATRAN/DETRAN) | ⛔ Dependente de terceiro | Convênio ou credencial (P-12). Hoje: lançamento manual com localização automática do cliente | Dono |
| Detran/Sefaz-MT, FIPE, recall, ATPV-e, NF de venda do carro | ⛔ Dependente de terceiro | Fontes com API e credenciais | Dono |
| Sulco/pressão de pneus por telemetria (TPMS) | ⛔ Dependente de terceiro | Fornecedor e credencial | Dono |
| Operadoras de combustível e tag (Sem Parar, ConectCar, Veloe, Ticket Log…) | ⛔ Dependente de terceiro | Nenhuma API disponível. ✅ Hoje funciona a **importação do arquivo** exportado pela operadora (CSV/XLSX, sem duplicar) | Equipe da frota (importar) |
| Seguradoras e corretoras (aviso de sinistro, boletos) | ⛔ Dependente de terceiro | Nenhuma API/credencial disponível | Dono |

## 4. Financeiro, fiscal e contábil

| Integração | Situação | O que falta | Quem faz |
|---|---|---|---|
| Importação de extrato bancário (OFX/CSV/XLSX) e conciliação | ✅ Operacional | Baixar o extrato no banco e importar | Financeiro |
| Extrato direto do banco (API/Open Finance) | ⛔ Dependente de terceiro | Escolha do banco e credenciais (P-05) | Dono |
| Emissão de NFS-e | ⛔ Dependente de terceiro | Certificado digital, acesso à prefeitura e regime confirmado de cada CNPJ (P-11, adiada pelo dono). Hoje: registra-se a nota emitida fora | Dono + contador |
| NF-e de entrada na SEFAZ (consulta/manifestação para Compras) | ⛔ Dependente de terceiro | Certificado digital (P-11). Hoje: leitura do XML enviado pela pessoa | Dono |
| Exportação ao contador no layout do sistema dele / plano de contas oficial | ⛔ Dependente de terceiro | O contador informar o sistema, o layout e o plano oficial (P-18). Hoje: exportação genérica CSV/XLSX | Contador (Agilize) + dono |
| Alíquotas, retenções e tabelas tributárias conferidas | ⛔ Dependente de terceiro | Contador confirmar (P-11, P-18, P-40). Hoje: estimativa marcada "conferir com o contador" | Contador |
| Índice de reajuste (IPCA, IGP-M…) buscado sozinho | ➖ Fora do escopo | De propósito: o percentual é informado por uma pessoa, com a fonte | — |
| Escrituração oficial e transmissão (SPED/ECD, ECF) | ➖ Fora do escopo | Feito pelo contador nos sistemas oficiais | Contador |
| DAS/DARF e declarações (PGDAS-D, DCTFWeb, EFD) | ➖ Fora do escopo | Feito pelo contador | Contador |

## 5. RH, jurídico, licitações e documentos

| Integração | Situação | O que falta | Quem faz |
|---|---|---|---|
| Importação do ponto (CSV/XLSX) | ✅ Operacional | Exportar do relógio e importar | RH |
| Folha de pagamento / eSocial / holerite | ➖ Fora do escopo | Feito pela contabilidade | Contabilidade |
| Ponto certificado (REP/AFD) | ⛔ Dependente de terceiro | Equipamento certificado | Dono |
| Layout do CSV mensal do RH para a contabilidade | ⛔ Dependente de terceiro | A contabilidade confirmar o layout (P-28) | Contabilidade |
| Tribunais (PJe, intimações, Diário Oficial) | ⛔ Dependente de terceiro | Não há API/credencial disponível; andamentos e prazos lançados à mão | — |
| Datajud do CNJ (andamentos automáticos) | ⛔ Decisão | Termo de uso "não comercial": decisão do dono/jurídico (P-33) | Dono + jurídico |
| PNCP — Portal Nacional de Contratações Públicas (busca de licitações) | ✅ Operacional | API pública, sem credencial; consulta quando alguém clica em Buscar | Equipe de licitações |
| ComprasNet, BLL, Licitanet (propostas e lances) | ⛔ Dependente de terceiro | Credencial do licitante (P-36) | Dono |
| Emissão automática de certidões e SICAF | ⛔ Dependente de terceiro | Captcha, certificado, gov.br (P-36) | Dono |
| Assinatura eletrônica de documentos da empresa / ICP-Brasil das atas | ⛔ Dependente de terceiro | Fornecedor e certificado | Dono |
| OCR e busca no conteúdo dos documentos | ⛔ Dependente de terceiro | Serviço de OCR | Dono |

## 6. Inteligência artificial, backup e acesso externo

| Integração | Situação | O que falta | Quem faz |
|---|---|---|---|
| API do Claude (Sugerir resposta, Resumir, Fiscalização, Ler documento, Lion) | 🟡 Preparada | Chave cadastrada em ⚙️ › IA e geral (confira na Central se já está "Configurada"); teto de custo do Lion interno (P-56) | Dono |
| Lion — cotação automática no WhatsApp | 🟡 Preparada | Chave do Claude + ligar em Comercial › Tabela de preços › Configurações | Administrador |
| FAQ do Lion | 🟡 Preparada | O dono revisa e ativa cada resposta (P-58, `lion.faq.revisar`) | Dono |
| Dropbox — backup do banco e dos arquivos | ✅ Operacional quando conectado | Conferir "✅ Conectado" e o último backup em ⚙️ › Backup; baixar e guardar as chaves de recuperação (P-14, P-50) | Dono/administrador |
| Dropbox — pastas da empresa (7-CLIENTES e 5-FORNECEDORES) | 🟡 Preparada | Conexão própria em Solicitações › ⚙️ Ajustes; revisar o nome de 129 pastas (P-15) | Administrador + equipe |
| Dropbox — relatório de saúde do WhatsApp | ✅ Operacional quando o Dropbox do backup está conectado | — | — |
| Acesso do Claude ao sistema (MCP) | 🟡 Preparada | Gerar a chave em ⚙️ › Canal oficial › Chaves do Claude (MCP); cada ação pedida só acontece após aprovação de um administrador | Dono |
| Painéis em Power BI/Looker | ⛔ Dependente de terceiro | Decisão e credenciais | Dono |
| Benchmark de indicadores contra o mercado | ⛔ Dependente de terceiro | Fonte externa | Dono |

## 7. Migração do sistema antigo (LOCAVIA)

| Item | Situação | O que falta | Quem faz |
|---|---|---|---|
| Importador de planilhas (clientes, veículos, contratos, faturas, recibos, contas, multas, manutenções) | ✅ Operacional | Receber as planilhas exportadas (📥 Migração) | Responsável pela migração |
| Continuação da numeração de contratos e faturas por CNPJ | 🟡 Preparada | Último número de contrato e de fatura de cada CNPJ (P-04) | Dono, com o suporte do LOCAVIA |
| Mapeamento real do LOCAVIA e importação de anexos (CNH, contratos assinados, fotos) | ⛔ Dependente de terceiro | Formato de exportação e download em lote pelo suporte do LOCAVIA (P-04, P-23) | Dono + suporte LOCAVIA |
| Conversa com o suporte do LOCAVIA e com a contabilidade pelo ZapDesk | ⛔ Dependente de terceiro | Números de WhatsApp e primeira mensagem enviada pelo dono (P-23) | Dono |

> O LOCAVIA continua em uso e **não deve ser interrompido nem substituído** sem homologação e decisão do dono.

---

## 8. Dependências de infraestrutura (serviços contratados)

Nada nesta lista deve ser alterado, cancelado ou contratado sem autorização expressa do dono.

| Serviço | Para quê | Observação |
|---|---|---|
| Servidor VPS (Hostinger) | Roda o ZapDesk/SAL e o site | Mudanças no servidor só com autorização do dono |
| Caddy + Let's Encrypt | HTTPS com certificado automático | Configuração não deve ser alterada sem autorização |
| GitHub (repositório privado) | Código e atualização automática (o servidor confere o `main` a cada 10 min e roda os testes) | O mecanismo de testes antes da publicação não deve ser enfraquecido |
| Locaweb | DNS do domínio e e-mail | **Não cancelar nada** |
| Dropbox | Backup e pastas de clientes/fornecedores | Conta da empresa |
| Anthropic (Claude) | Inteligência artificial | Uso cobrado por chamada; chave do dono |
| WhatsApp (celular da empresa) | Atendimento por QR Code | O celular precisa ficar conectado |
| Ambiente de homologação separado | Testar antes da produção | ⛔ Não existe; decisão de infraestrutura e possível custo (P-08) |

---

## 9. Resumo: o que depende de quem

### Só do dono
- Conta e chave do **Asaas** e webhook (P-05).
- Conta empresarial e credenciais do **WhatsApp oficial** e autorização para mudar o servidor e o provedor (P-09).
- Senha do **SMTP** digitada na tela (P-10).
- Chave do **Claude** e teto de custo do Lion (P-56); revisar a **FAQ do Lion** (P-58).
- Baixar e guardar as **chaves de recuperação** do backup (P-14, P-50).
- **Clicksign** (P-07), **rastreamento** (P-06), **SENATRAN/DETRAN** (P-12), **plataformas de reserva** (P-21),
  **ComprasNet/certidões** (P-36), **Datajud** (P-33), **homologação** (P-08).
- Inventário do **LOCAVIA** e números finais por CNPJ (P-04, P-23).

### Do dono com o contador
- **NFS-e**, certificado digital e regime de cada CNPJ (P-11); cadastro dos demais CNPJs (P-16).
- Plano de contas oficial e layout de exportação (P-18); retenções e depreciação (P-40); layout do RH (P-28).
- Prazos de guarda dos dados (P-17, também com o jurídico).

### De cada pessoa da equipe
- Cadastrar a própria caixa de e-mail (P-10), ativar as notificações no aparelho e ligar a verificação em duas
  etapas.
