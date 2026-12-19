# 🤝 Licenciados e franquias (Missão M22)

Botão **🤝 Licenciados** na barra lateral (computador). Ele **só aparece para a matriz (SAL)**: usuários da empresa 1 com "Licenciamento: ver" (o administrador tem sempre) ou o superadministrador. O administrador de qualquer outra empresa, inclusive a de um licenciado, **não** vê o botão nem consegue usar as rotas. Alterar exige "Licenciamento: gerenciar". As duas permissões são **só de pessoas**: o Lion nunca recebe.

**Nada comercial vem pré-cadastrado.** Não há planos, valores, percentuais de royalty, territórios nem cláusulas prontos. A SAL preenche quando decidir o modelo comercial (pendência **P-22**). Até lá, a tela mostra **"definir (P-22)"**.

Código: `src/licenciamento.js` (migração `062_licenciamento`), tela `public/licenciamento.js`, rotas `/api/licenciamento`, testes `test/licenciamento.test.js`.

## Decisão de modelo: cada licenciado é uma empresa isolada

O licenciado (parceiro ou franqueado que opera com a Plataforma SAL) **ganha uma empresa própria** na tabela `companies`, o mesmo modelo de multiempresa que já existe (`src/core/tenancy.js`). Motivos:

- Tudo o que os módulos novos gravam leva o `company_id` da empresa e é filtrado por ele. O isolamento já é coberto por `test/isolamento.test.js` (empresa B não lista nem abre dados da A em 18 módulos). Usando uma empresa por licenciado, esse isolamento vale para ele **sem nenhum código novo**.
- Os indicadores de uso (usuários, carros e unidades) saem direto da empresa do licenciado.
- Os módulos e limites do plano ficam gravados nas configurações da empresa dele (`company_settings`), prontos para o bloqueio quando houver login.

O cadastro comercial (`lic_*`) pertence à **matriz** (empresa 1). A empresa do licenciado:

- é criada **sem nenhum usuário**, com o nome fantasia (ou a razão social);
- fica **inativa** (`companies.active = 0`) fora da situação "ativo" e ativa quando o licenciado é ativado (hoje esse campo é só informativo);
- recebe `licenciamento.licenciado_id`, `licenciamento.situacao`, `licenciamento.plano_id` e `licenciamento.modulos` em `company_settings`.

A empresa 1 **nunca** é alterada. Este módulo não cria login nem mexe em autenticação ou 2FA (o login do licenciado é da migração 111, abaixo).

### Login do licenciado (migração 111)

O núcleo antigo do atendimento (conversas, mensagens, respostas rápidas, etiquetas e agendamentos do WhatsApp, em `src/db.js`) **não tem `company_id`**: ele é da empresa principal (há um WhatsApp só). Desde a migração 111 (`src/core/empresa-ativa.js`) o licenciado pode ter login com segurança:

- **Usuários do licenciado:** o administrador da matriz libera a si mesmo o acesso à empresa do licenciado como administrador (menu do usuário › **🏢 Acessos a outras empresas**), troca a empresa ativa no topo e cadastra a equipe em Configurações › Usuários. Os usuários ficam **presos à empresa do licenciado** (empresa de origem = a dele); o administrador do licenciado também cadastra a própria equipe.
- **Sem conversas da SAL:** quem está com a empresa do licenciado ativa recebe **403** em todas as rotas do atendimento (conversas, mensagens, arquivos, setores, respostas rápidas, etiquetas, chat interno, relatórios, configurações gerais, backup, WhatsApp), o tempo real recusa a conexão, a fila e o chat interno não o avisam e o CRM dele não puxa conversa nem arquivo pelo número. A tela mostra só os módulos.
- **Licenciado suspenso ou encerrado** (empresa inativa): a equipe dele não entra (login 403 `EMPRESA_INATIVA`) e as sessões abertas caem.
- **Ainda não:** WhatsApp próprio do licenciado (outra conexão por empresa e `company_id` nas conversas) e o bloqueio dos módulos fora do plano e dos limites (dependem de P-22). Veja "O que falta".

## 1. Licenciados

- Razão social, nome fantasia, **CNPJ** (dígitos conferidos, único), e-mail e telefone **da empresa**, plano, **situação**, início e fim do contrato e observações.
- **Responsável** (nome, CPF conferido, e-mail e telefone): fica **cifrado no banco** (AES-256-GCM, mesma chave dos documentos) e só aparece descifrado para quem vê o licenciamento. **Nunca** entra em `audit()`, no histórico nem nos logs.
- **Situação:** prospecção → ativo → suspenso → encerrado (qualquer ordem), com histórico. **Ativar exige plano** (e plano não arquivado). **Suspender e encerrar exigem motivo.** Ativar com conflito de território mostra um aviso.
- **Contrato vencido:** licenciado ativo com fim do contrato no passado aparece marcado.
- **Documentos** (contrato assinado, documentos societários etc.): PDF ou imagem de até 10 MB, **cifrados** em `DATA_DIR/licenciamento`, pasta incluída no backup dos arquivos (`src/backup-arquivos.js`). Abrir fica registrado no audit. Arquivar mantém o arquivo.
- **Histórico** (`lic_events`): criação, alterações (só os nomes dos campos, sem os valores pessoais), plano, situação, território e documentos, com quem e quando.
- Nada se apaga: licenciado é encerrado, território é removido (marcado) e documento é arquivado.

## 2. Planos

- Nome, descrição e **módulos incluídos**, escolhidos na lista dos módulos que já existem na plataforma (atendimento, comercial, CRM, contratos, solicitações/portais, frota, manutenção, sinistros, logística, licitações, financeiro, caixa, faturamento, compras, RH, jurídico, contabilidade, fiscal, orçamento/BI, precificação, compliance, integrações, qualidade, tarefas, empresas/unidades).
- **Limites:** usuários, carros e unidades. Vazio = limite não definido.
- **Valores:** taxa de adesão (R$), mensalidade (R$), royalty (%) e base do royalty (texto). **Ficam vazios até a SAL preencher**: na tela aparecem "definir (P-22)". O sistema não sugere nenhum valor.
- Mudar módulos ou limites do plano atualiza a empresa de todos os licenciados dele.
- Arquivar só é possível quando nenhum licenciado em prospecção, ativo ou suspenso usa o plano.

## 3. Territórios

- Cidade e UF por licenciado. A comparação ignora acentos, maiúsculas e espaços ("Cuiabá" = "cuiaba").
- **Conflito:** duas licenças **ativas** na mesma cidade e UF. O sistema **avisa** (ao incluir a cidade, ao ativar o licenciado, na aba Territórios, no detalhe do licenciado e no selo do botão), mas **não bloqueia**: a exclusividade depende do contrato (P-22). Um licenciado em prospecção na mesma cidade gera aviso "vale quando este licenciado for ativado".
- Remover uma cidade a marca como removida (fica no histórico).

## 4. Isolamento comercial e indicadores

- **Um licenciado não vê dados de outro nem da SAL:** cada um tem a sua empresa, e todo módulo novo filtra por empresa (provado em `test/isolamento.test.js` e em `test/licenciamento.test.js`).
- **O licenciamento é exclusivo da matriz:** qualquer usuário de outra empresa recebe 403, mesmo sendo administrador. O Lion consulta só os contadores da matriz.
- **Módulos do plano:** `moduleAllowed(empresa, módulo)` diz se o módulo está no plano da empresa. A matriz e as empresas que não são de licenciado têm tudo. Licenciado suspenso, encerrado ou sem plano não tem nenhum. **Hoje isso é relatório.** O bloqueio efetivo nas rotas e o botão oculto só fazem sentido quando o licenciado tiver login.
- **Indicadores** (aba 📈, somente leitura): por licenciado ativo ou suspenso, usuários ativos, carros em operação (sem vendidos e inativos) e unidades ativas na empresa dele × limites do plano, com "no limite" e "acima do limite". Contadores gerais: ativos, prospecção, suspensos, encerrados, planos, conflitos, acima do limite e contratos vencidos. **Nada é bloqueado automaticamente.**

## 5. Royalties

**Nenhuma cobrança é gerada**: nenhuma conta a receber, fatura ou lançamento, porque operação financeira é humana. Na aba Planos há só o relatório **"O que seria devido"**: para cada licenciado ativo, a mensalidade do plano (se definida) e o royalty (texto). O royalty em % **não é calculado**, porque a base (sobre o quê) depende do contrato. Sem valores definidos, o total aparece como "definir (P-22)".

### Relatório mensal do que seria devido (119)

Logo abaixo, **📅 Por mês** (`src/licenciamento-royalties.js`, migração `119_lic_royalty_bases`): escolha o mês e veja, por licenciado ativo, a **mensalidade** do plano, a **taxa de adesão** (só no mês do início do contrato) e o **royalty = % do plano × base do mês**. A base do mês (ex.: o faturamento que o licenciado declarou, conforme a base escrita no plano) é **informada pela equipe** na própria tabela (`licenciamento.gerenciar`; auditado `licenciamento.royalty_base`); o sistema não estima base nenhuma. Sem percentual aparece "definir (P-22)"; sem base, "informe a base do mês". "Total calculável" soma só o que tem valor, e a linha fica marcada "incompleto". **⬇️ CSV** para conferência (auditado `licenciamento.royalties_csv`). Continua **sem gerar cobrança** nem lançamento. Testes: `test/com-fin-portais-royalties.test.js`.

## Permissões

| Permissão | O que libera |
|---|---|
| `licenciamento.ver` | Ver licenciados (com o responsável), planos, territórios, indicadores, o relatório e os documentos |
| `licenciamento.gerenciar` | Cadastrar e alterar licenciados, planos, territórios, situação e documentos |

As duas estão em `HUMAN_ONLY` e valem **só na matriz** (empresa 1) ou para o superadministrador. Ficam em Ajustes › Usuários (colunas "Licenciamento"). Toda mudança e toda abertura de documento passam por `audit()`, sem dados pessoais.

## Rotas (`/api/licenciamento`)

`GET /meta`, `GET /resumo`, `GET /indicadores`, `GET /royalties`, `GET /devido?mes=AAAA-MM`, `GET /devido.csv?mes=`, `PUT /devido/:id/base` (`{ mes, base, note }`; base vazia limpa) · `GET|POST /planos`, `PUT /planos/:id`, `POST /planos/:id/arquivar` · `GET|POST /licenciados`, `GET|PUT /licenciados/:id`, `POST /licenciados/:id/situacao`, `POST /licenciados/:id/territorios`, `POST /licenciados/:id/documentos` (multipart, campo `file`) · `GET /territorios`, `POST /territorios/:id/remover` · `POST /documentos/:id/arquivar`, `GET /documentos/:id/arquivo`.

## O que falta

- **Modelo comercial (P-22):** planos reais, valores, royalties e a base de cálculo, território e exclusividade, contrato padrão. Dono e jurídico.
- **WhatsApp do licenciado:** o login já existe (migração 111), mas sem atendimento: falta decidir se cada licenciado terá número próprio (outra conexão por empresa e `company_id` nas conversas de `src/db.js`). O **bloqueio dos módulos fora do plano** nas rotas (o `moduleAllowed` já existe) e o **bloqueio por limite** ao criar usuário, carro ou unidade dependem das regras de suspensão do P-22.
- **Marketplace** (vitrine pública de licenciados/franquias): fora do escopo desta missão.
- Cartão no Painel do gestor e aviso de contrato de licenciado vencendo.
