# Empresas do grupo (CNPJs) e unidades

Em **Ajustes › 🏢 Empresas e unidades** ficam as empresas (CNPJs) do grupo SAL que emitem contratos e faturas, e as unidades/filiais com os funcionários de cada uma. Esse cadastro é a base do faturamento por CNPJ (M06), do fiscal (regime por CNPJ e período) e da contabilidade.

> A "empresa do sistema" (`companies`, o grupo todo) continua separando os dados entre clientes do sistema. As empresas do grupo e as unidades ficam **dentro** dela.

## Como usar

### Empresas (CNPJs)
- **➕ Nova empresa (CNPJ):** razão social e CNPJ (obrigatórios e conferidos), nome fantasia, inscrição estadual e municipal, CNAE, endereço, cidade, UF, CEP, telefone e e-mail.
- **Empresa padrão:** sempre existe exatamente uma. É a usada quando nenhuma outra for escolhida. A primeira cadastrada vira a padrão. Para trocar, abra a outra empresa e marque "Empresa padrão". A padrão não pode ser desativada nem desmarcada.
- **CNPJ repetido** na mesma empresa do sistema é recusado.
- **Desativar:** a empresa sai das listas de escolha e dos vencimentos, mas o histórico fica guardado.
- **Carga inicial:** na instalação da SAL (empresa 1), a migração 042 cria a empresa padrão com a razão social, o CNPJ, o endereço, o telefone e o e-mail do contrato (Comercial › Ajustes do contrato). O regime tributário **não** é preenchido: ele precisa ser informado pela empresa ou pelo contador.

### Regime tributário por período
- Cada linha diz o regime (MEI, Simples Nacional, Lucro Presumido, Lucro Real) **a partir de** uma data.
- O regime de um dia é o da linha com o início mais recente até esse dia. Exemplo: Simples desde 01/01/2020 e Presumido desde 01/01/2026 → em 15/06/2025 é Simples; em 10/03/2026 é Presumido.
- Há um campo de observação e outro para notas da transição **IBS/CBS**.
- Não pode haver duas linhas começando na mesma data. Uma linha errada pode ser retirada (fica no registro de auditoria).

### Quadro societário
- Nome, CPF ou CNPJ (conferido), qualificação (sócio, administrador, sócio-administrador ou procurador), participação (0 a 100%), desde e até.
- A soma das participações dos **ativos** não pode passar de 100%. A tela mostra a soma.
- Sócio que saiu: **Desativar** (e informar o "até"). Ele continua na lista, apagado.

### Documentos societários e licenças
- Tipos: contrato social, alteração contratual, procuração, alvará, certificado digital, inscrição estadual, inscrição municipal, outro.
- Número, emissão, validade, observação e um arquivo opcional (PDF ou imagem, até 10 MB).
- O arquivo fica **cifrado** no servidor (pasta `empresas`) e entra no backup do Dropbox.
- Marcação da validade: **vencido** (vermelho), **vence em breve** (amarelo, até 30 dias), **em dia** ou sem validade.
- No topo da aba aparece a lista dos documentos vencidos ou vencendo em até 30 dias. O **Painel do gestor** mostra o cartão "Documentos da empresa vencendo".

### Unidades / filiais
- Nome, código (único, ex.: VG, CBA), empresa (CNPJ) da unidade, cidade, UF, endereço e telefone.
- **Funcionários da unidade:** marque as caixas. Uma pessoa pode estar em várias unidades.
- Unidade desativada deixa de contar para os funcionários.

## Permissões
- Permissão **`empresas.gerenciar`**: "Cadastrar empresas do grupo, CNPJs, sócios, documentos societários e unidades". O administrador já tem. Ela é **só para pessoas**: o Lion (IA) e as automações nunca recebem.
- Sem essa permissão, o funcionário só consegue a lista resumida (`GET /meta`): empresas ativas e unidades, para escolher um CNPJ ou uma unidade em outras telas.
- Hoje a aba aparece só para o administrador. Um funcionário com a permissão avulsa pode usar a API.
- Inclusões, alterações, downloads de arquivo e mudanças de unidade ficam no registro de auditoria (sem dados pessoais no detalhe).

## O que ainda não faz
- As unidades ainda **não filtram os dados** dos outros módulos (frota, financeiro, tarefas). O vínculo usuário × unidade já existe (`unitsOf`) para isso.
- Os outros módulos ainda não pedem para escolher o CNPJ. Isso entra no Faturamento (M06) e nos contratos.
- Não há troca de "empresa ativa" pelo usuário.

## Funções para os outros módulos (`src/empresas.js`)
- `listEntities(cid)`: empresas ativas, a padrão primeiro (com o regime de hoje).
- `defaultEntity(cid)`: a empresa padrão, ou `null`.
- `entityById(cid, id)`: a empresa. Dá erro se não existir ou for de outra empresa do sistema.
- `regimeAt(entityId, 'AAAA-MM-DD')`: `mei` | `simples` | `presumido` | `real` | `null`.
- `listUnits(cid)`: unidades com a empresa e os usuários (`user_ids`).
- `unitsOf(userId)`: unidades ativas do usuário.
- `documentsExpiring(cid, dias = 30)`: documentos vencidos ou vencendo.

## API (`/api/empresas`)
- `GET /meta` (qualquer funcionário logado)
- `GET /`
- `POST /`
- `GET /:id`
- `PUT /:id` (inclui `is_default` e `active`)
- `POST /:id/regimes` `{regime, valid_from, note, ibs_cbs_note}`
- `DELETE /:id/regimes/:regimeId`
- `POST /:id/socios` `{name, doc, role, share_pct, since, until}`
- `PUT /:id/socios/:partnerId` (inclui `active`)
- `POST /:id/documentos` (formulário; campo `file` opcional)
- `PUT /documentos/:docId` (formulário; campo `file` opcional troca o arquivo; o anterior fica guardado)
- `DELETE /documentos/:docId` (arquiva: sai das listas e alertas, mas a linha e o arquivo continuam guardados)
- `GET /documentos/:docId/arquivo` (`?view=1` abre no navegador)
- `GET /documentos/vencendo?dias=30`
- `GET /unidades` (unidades e usuários da empresa)
- `POST /unidades`
- `PUT /unidades/:unitId`
- `PUT /unidades/:unitId/usuarios` `{user_ids: []}`

Todas, menos `/meta`, exigem `empresas.gerenciar`. Sem ela a resposta é 403 com `code: "SEM_PERMISSAO"`.

## Banco (migração 042)
- `legal_entities`: empresas do grupo (`company_id`, CNPJ único por empresa do sistema, `is_default` único por empresa).
- `entity_tax_regimes`: regime por período.
- `entity_partners`: quadro societário.
- `entity_documents`: documentos e licenças (arquivo cifrado em `DATA_DIR/empresas`).
- `units`: unidades (`company_id`, `entity_id` opcional, código único por empresa).
- `user_units`: usuário × unidade.

Testes: `test/empresas.test.js`.
