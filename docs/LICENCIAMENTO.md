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

A empresa 1 **nunca** é alterada. Este módulo não cria login nem mexe em autenticação ou 2FA.

### Por que o licenciado ainda não tem login

O núcleo antigo do atendimento (conversas, mensagens, respostas rápidas, etiquetas e agendamentos do WhatsApp, em `src/db.js`) **não tem `company_id`**. Além disso, a criação de usuários em Ajustes sempre grava a empresa 1. Se um usuário fosse criado na empresa de um licenciado hoje, ele veria as conversas da SAL. Por isso o login do licenciado fica para uma missão própria (veja "O que falta").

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

## Permissões

| Permissão | O que libera |
|---|---|
| `licenciamento.ver` | Ver licenciados (com o responsável), planos, territórios, indicadores, o relatório e os documentos |
| `licenciamento.gerenciar` | Cadastrar e alterar licenciados, planos, territórios, situação e documentos |

As duas estão em `HUMAN_ONLY` e valem **só na matriz** (empresa 1) ou para o superadministrador. Ficam em Ajustes › Usuários (colunas "Licenciamento"). Toda mudança e toda abertura de documento passam por `audit()`, sem dados pessoais.

## Rotas (`/api/licenciamento`)

`GET /meta`, `GET /resumo`, `GET /indicadores`, `GET /royalties` · `GET|POST /planos`, `PUT /planos/:id`, `POST /planos/:id/arquivar` · `GET|POST /licenciados`, `GET|PUT /licenciados/:id`, `POST /licenciados/:id/situacao`, `POST /licenciados/:id/territorios`, `POST /licenciados/:id/documentos` (multipart, campo `file`) · `GET /territorios`, `POST /territorios/:id/remover` · `POST /documentos/:id/arquivar`, `GET /documentos/:id/arquivo`.

## O que falta

- **Modelo comercial (P-22):** planos reais, valores, royalties e a base de cálculo, território e exclusividade, contrato padrão. Dono e jurídico.
- **Login do licenciado:** antes, isolar por empresa o núcleo do atendimento (conversas e mensagens em `src/db.js`), permitir criar usuários na empresa do licenciado e decidir o número de WhatsApp de cada um. Só depois disso vale ligar o **bloqueio dos módulos fora do plano** nas rotas (o `moduleAllowed` já existe) e o **bloqueio por limite** ao criar usuário, carro ou unidade.
- **Marketplace** (vitrine pública de licenciados/franquias): fora do escopo desta missão.
- Cartão no Painel do gestor e aviso de contrato de licenciado vencendo.
