# Portais SAL FLEET CLIENT, DRIVER e OWNER (Missão M19)

Três perfis novos dentro da **Minha conta** do site (`minha-conta.html`). Eles usam **o mesmo login** do portal do cliente: CPF/CNPJ + código pelo WhatsApp ou e-mail, ou CPF/CNPJ + senha. A sessão é a mesma (token de 30 dias). Não há login novo. O login da equipe (ZapDesk) e a verificação em duas etapas não mudaram.

Código: `src/portal/portais.js` (regras), rotas em `src/portal/routes.js`, telas do site em `site-aluguenasal/html/assets/js/portal.js` e telas da equipe em `public/portais.js`. Migração `058_portais`. Testes: `test/portais.test.js`.

## Quem vê o quê

| Perfil | Quem é | Como é liberado | Aba no site |
|---|---|---|---|
| **Cliente de frota** (SAL FLEET CLIENT) | Empresa (ou pessoa) com frota terceirizada ou locação mensal. É o **cadastro do CRM com o mesmo CPF/CNPJ** da conta do site. | A equipe liga o perfil "Cliente de frota" no cadastro do CRM (bloco 🌐 Portais do site). | 🚚 Minha frota |
| **Motorista** (SAL DRIVER) | Motorista autorizado de um cliente de frota (os "condutores autorizados" do CRM). | O cliente de frota libera o acesso pelo CPF na aba 🚚 Minha frota › Motoristas, ou a equipe libera no CRM. O motorista precisa de CPF válido e WhatsApp **dele** (não pode ser o WhatsApp da empresa cliente de frota: `WHATSAPP_DO_CLIENTE`). O código de entrada vai **só para o celular cadastrado do motorista** (ver "Código de acesso do motorista" abaixo). | 🪪 Motorista |
| **Proprietário / investidor** (SAL OWNER) | Dono de carro que está na frota da SAL em parceria. É um cadastro do CRM (CPF ou CNPJ). | A equipe liga o carro ao proprietário na Frota (detalhe do veículo › 🤝 Proprietário / investidor) **e** liga o perfil "Proprietário / investidor" no CRM. As duas coisas são necessárias. | 📈 Meus carros |

Uma mesma conta pode ter mais de um perfil: por exemplo, cliente comum e motorista de uma empresa.

### 🚚 Minha frota (cliente de frota)
- **Carros:** carros que estão com o cliente agora, pelas saídas da Frota (locação ou carro substituto em aberto). Mostra placa, modelo, desde quando, devolução prevista, km, próxima revisão e os motoristas atribuídos.
- **Contratos:** contratos do cliente, exceto os cancelados, com período, valor, situação e renovações (3218/1 → 3218/2). Aviso quando o último contrato da série termina em até 30 dias. O link de aceite não aparece aqui.
- **Faturas e recibos:** só as faturas **com cobrança visível no Financeiro** (`fin_entries.visible = 1`) e os recibos dessas faturas. As observações internas nunca saem. "Abrir" mostra a fatura ou o recibo para imprimir ou salvar em PDF. Recibos avulsos (sem fatura) não aparecem.
- **Multas:** multas atribuídas ao cliente (pelo cadastro ou pelo CPF/CNPJ), com situação, prazo para indicar o condutor, condutor indicado e cobrança. As multas na situação "Recebida (falta avisar o cliente)" não aparecem, porque ainda estão em conferência pela equipe. A indicação do condutor continua pela solicitação da multa, em 📋 Meus pedidos.
- **Pedágios:** só os pedágios **repassados** cuja conta a receber foi lançada pela equipe **e** está visível. Os ocultos não aparecem.
- **Agenda:** devoluções previstas, entregas e retiradas (logística) e manutenções agendadas ou em andamento dos carros do cliente.
- **Motoristas:** cadastrar (nome, CPF, CNH, categoria, validade, WhatsApp), enviar a foto ou o PDF da CNH (arquivo **cifrado**), atribuir um dos carros que estão com a empresa, liberar ou revogar o acesso ao site, desativar ou reativar. Nada é apagado. Se o cliente troca o CPF ou o WhatsApp de quem tem acesso, o acesso é suspenso até ser liberado de novo.
- **Ocorrências:** ocorrências comunicadas pelos motoristas do cliente, com protocolo e situação.
- **Relatório de uso (CSV):** saídas do período (padrão: 12 meses), com placa, veículo, saída, devolução, km e dias. O arquivo abre direto no Excel.
- **+ Abrir solicitação:** usa os formulários já existentes da Área do cliente.

### Código de acesso do motorista (decisão do dono, dez/2026)

- O motorista entra com **CPF + código**. O código vai **só para o celular CADASTRADO do motorista**: o WhatsApp do cadastro de motoristas (que o cliente de frota ou a equipe informou) ou, se ele não tiver, o WhatsApp do cadastro do CRM com o **mesmo CPF** (mantido pela equipe).
- **Nunca** vai para um número digitado na hora (por exemplo, o de uma solicitação aberta no site com aquele CPF) e **nunca** para o cliente de frota (um celular igual ao da empresa não vale).
- E-mail como alternativa só se já existir esse caminho: o e-mail do cadastro do CRM do próprio CPF (e o envio de e-mail configurado).
- Sem celular cadastrado: a tela mostra **"Não há um celular cadastrado para você como motorista… Peça à empresa (cliente de frota) ou à equipe da SAL para atualizar o seu celular"** (`MOTORISTA_SEM_CELULAR`) e **nada é enviado**.
- O número aparece mascarado na tela: "Enviamos o código para o WhatsApp (65) •••••-1234".
- Código: `driverContact()` e `contactOptions()` em `src/portal/accounts.js`; teste em `test/portais.test.js`.

### 🪪 Motorista
- Só leitura: o carro que a empresa atribuiu a ele, **enquanto o carro está com a empresa**. Mostra as vistorias desse carro na locação atual (tipo, km, combustível e número de observações, sem fotos) e a agenda do carro.
- **Comunicar uma ocorrência:** vira uma solicitação "Avaria, batida ou sinistro" (mesmo formulário e fluxo do site), com a placa do carro atribuído, ligada ao cliente de frota. **O sistema não abre sinistro, não cobra e não decide nada**: a equipe analisa na aba 📥 Solicitações e decide (sinistro, OS, cobrança). O motorista acompanha em 📋 Meus pedidos.
- **📋 Checklist de retirada (migração 101):** com carro atribuído, o motorista marca pelo celular os itens do checklist da empresa (os marcados "motorista vê" em Frota › 📋 Checklist), km, combustível, observações e fotos (até 12). Vira uma **vistoria de saída aguardando conferência da equipe**: não muda o km do carro, não fecha nem abre nada, não cobra. Um envio pendente por retirada; depois de enviado, a aba mostra "a equipe está conferindo" e a tabela de vistorias mostra a situação (aguardando / conferida / com divergência). Ver docs/VISTORIA.md.
- Quando a empresa revoga o acesso, desativa o motorista ou tem o perfil desligado, o acesso acaba na hora, mesmo com a sessão aberta.
- **Entregas e retiradas da logística:** os motoristas da agenda 🚚 (Frota › Entregas e retiradas) são colaboradores ou usuários da SAL. Eles usam o ZapDesk (tarefa do motorista) e não fazem parte deste portal.

### 📈 Meus carros (proprietário)
- Só os carros ligados a ele. Por carro: ocupação (dias locado ÷ dias na frota), número de locações, km, **receita bruta** e **custos** (manutenção e peças, combustível e pedágio, fornecedores, multas não cobradas e custo fixo), e resultado. Os números vêm da Rentabilidade da Frota (`src/frota/rentabilidade.js`) e contam **a partir do início da parceria** (`owner_since`).
- Não mostra quem alugou o carro.
- **Repasse:** não há regra padrão. A equipe cadastra a regra de cada carro conforme o contrato (seção "Repasse 'o que seria devido'" abaixo, 119); sem ela o carro fica "Repasse a definir" (PENDENCIAS **P-19**). Nenhum percentual foi inventado e nenhum pagamento é gerado.
- Hoje o proprietário precisa ser um cadastro do CRM. Fornecedor como proprietário não está previsto.

### 📄 Minhas locações (cliente — SAL CLIENT, migração 092)
Dentro de **Meus pedidos**, abaixo de "Minhas reservas" (`src/portal/cliente.js`):
- Lista os contratos do cliente: os ligados ao cadastro do CRM com o mesmo CPF/CNPJ da conta e os cuja reserva foi feita com esse CPF/CNPJ. Período, carro (categoria/modelo ou similar), valor e situação.
- **2ª via do contrato**: o mesmo texto congelado na emissão, com o código de verificação (HTML para imprimir/salvar PDF). Contrato cancelado não tem 2ª via; contrato de outra pessoa dá 404.
- **Prorrogar ou antecipar devolução** (locação em andamento): vira uma solicitação "Prorrogar ou antecipar devolução" para a equipe, com o número do contrato e a placa da saída aberta. Nada muda no contrato: a equipe confere a disponibilidade, informa o valor e emite o aditivo.
- **Avaliar** (NPS 0–10 + comentário): depois da devolução, uma vez por contrato. Vai para o CRM (aba Relacionamento › NPS).
- Nível de fidelidade, se a SAL ligou o programa.

### Extrato mensal do proprietário
Em **📈 Meus carros**, "Baixar extrato do mês" gera um CSV (AAAA-MM) com ocupação, locações, km, receita bruta e custos de cada carro no mês (mesmos números da tela) e o aviso de que o **repasse está a definir (P-19)**. Fica no audit `portal.proprietario_extrato`.

### Repasse "o que seria devido" e documentos do carro (migração 119)
Código: `src/portal/proprietario-repasse.js`. Testes: `test/com-fin-portais-proprietario.test.js`.
- **Regra da parceria por carro** (Frota › veículo › 🤝 Proprietário / investidor): a equipe cadastra, conforme o contrato daquele carro, a **base** (receita bruta do carro, ou resultado = receita − custos da Rentabilidade) e o **% do proprietário**, com a referência do contrato. **Não há padrão**: sem regra o carro aparece "Repasse a definir (P-19)". Alterar = `frota.editar`, só pessoa; auditado `frota.repasse_regra` / `frota.repasse_regra_removida`.
- **O que seria devido no mês** (site › 📈 Meus carros › "💰 O que seria devido no mês", `GET /portal/api/me/proprietario/repasse?mes=AAAA-MM`): base × percentual, carro a carro, e o total dos carros com regra. Resultado negativo dá base zero. É **estimativa**: não cria conta a pagar, não paga, não agenda (se vira conta a pagar, a periodicidade e a data são decisão do dono — P-19). Auditado `portal.proprietario_repasse`.
- **Relatório da equipe** (`GET /api/portal/proprietario/repasse?mes=`, permissão `financeiro.ver`): por proprietário (com o portal ligado) e carro, o que seria devido; também no bloco do proprietário do veículo.
- **Documentos do carro**: na mesma tela, a equipe marca quais documentos válidos (CRLV, IPVA, seguro…) o proprietário vê e baixa no site (padrão: nenhum). `PUT /api/portal/proprietario/documentos/:id { visivel }` (`frota.editar`, só pessoa; auditado `frota.documento_proprietario`). Site: `GET /portal/api/me/proprietario/documentos` e `/documentos/:id` (download auditado `portal.proprietario_documento`); só os carros dele, só os liberados.
- Equipe: `GET/PUT /api/portal/proprietario/veiculos/:id/repasse` (`{ base, owner_percent, notes }`; `base` vazio tira a regra), `GET /api/portal/proprietario/veiculos/:id/documentos`.

## Isolamento (como é garantido)
- Toda consulta parte da **conta logada**, nunca de um id enviado pelo navegador:
  - cliente de frota = cadastro do CRM com **o mesmo CPF/CNPJ** da conta, com o perfil "frota" ativo;
  - motorista = linhas de `customer_drivers` com **o CPF da conta**, ativas, com acesso liberado e com o perfil "frota" do cliente ativo;
  - proprietário = carros com `owner_customer_id` = cadastro do CRM da conta, com o perfil "proprietario" ativo.
- Registros sem cadastro (`customer_id` vazio) só entram quando o CPF/CNPJ gravado no registro é o mesmo da conta.
- Um item de outro cliente devolve "não encontrado" (404). Um perfil desligado devolve 403. Tudo isso tem teste em `test/portais.test.js`.
- Todas as rotas exigem a sessão do portal (401 sem ela) e têm limite de acessos.

## Lado da equipe (ZapDesk)
- **CRM › cadastro do cliente › 🌐 Portais do site:** ligar ou desligar "Cliente de frota" e "Proprietário / investidor" (exige o CPF/CNPJ no cadastro). Também mostra a conta do site (último acesso), os carros do proprietário e os motoristas, com liberar/revogar acesso e a CNH enviada. Permissões: ver = `crm.ver`; ligar, desligar, liberar e revogar = `crm.editar`, só por pessoa (o Lion não pode).
- **Frota › veículo › 🤝 Proprietário / investidor:** CPF/CNPJ de um cadastro do CRM e data de início da parceria; vazio = carro próprio da SAL. Permissões: ver = `frota.ver`; alterar = `frota.editar`, só por pessoa.
- Nenhuma permissão nova foi criada. Toda mudança fica na auditoria: `portal.perfil_ligado/desligado`, `portal.motorista_*`, `frota.proprietario_definido/removido`, `portal.fatura_vista`, `portal.relatorio_uso`.
- O site atende só a empresa principal (empresa 1), como o resto do portal.

## Dados (migração 058_portais)
- `portal_profiles` (kind `frota` | `proprietario`, customer_id, active, quem/quando ligou e desligou).
- `customer_drivers` (condutores do CRM) ganhou: `portal_access`, `portal_granted_at/by`, `portal_revoked_at`, `vehicle_id` (carro atribuído), `source` (equipe | portal), `doc_*` (CNH cifrada em `DATA_DIR/portais`, com backup na pasta `portais`).
- `fleet_vehicles` ganhou: `owner_customer_id`, `owner_since`, `owner_set_by`, `owner_set_at`.
- `portal_requests` ganhou: `fleet_customer_id` (ocorrência comunicada por motorista).
- LGPD: ao anonimizar um cliente, o CRM já apaga os condutores. Junto, os arquivos de CNH enviados pelo site para esse cliente são removidos, os perfis são desligados e a ligação de proprietário é desfeita.

## Rotas
Site (sessão `Authorization: Bearer`): `GET /portal/api/me` (campo `portais`), `GET /portal/api/me/frota` e `/frota/contratos|faturas|multas|pedagios|agenda|ocorrencias|motoristas`, `GET /frota/faturas/:id/imprimir`, `GET /frota/recibos/:id/imprimir`, `GET /frota/relatorio.csv?de=&ate=`, `POST /frota/motoristas[/:id]`, `POST /frota/motoristas/:id/acesso|carro|ativo|cnh`, `GET /frota/motoristas/:id/cnh`, `GET /portal/api/me/motorista`, `POST /portal/api/me/motorista/ocorrencia`, `POST /portal/api/me/motorista/checklist` (101; multipart `km`, `fuel`, `items`, `notes`, `positions`, `photos[]`), `GET /portal/api/me/proprietario?periodo=30|90|180|365|ano|mes`, `GET /portal/api/me/proprietario/extrato.csv?mes=AAAA-MM`, `GET /portal/api/me/locacoes`, `GET /portal/api/me/locacoes/:id/contrato`, `POST /portal/api/me/locacoes/:id/prorrogacao` (`action`, `new_date`, `details`), `POST /portal/api/me/locacoes/:id/avaliar` (`score`, `comment`).

Equipe (login do ZapDesk): `GET/PUT /api/portal/perfis/clientes/:id[/:kind]`, `PUT /api/portal/perfis/clientes/:id/motoristas/:driver`, `GET /api/portal/perfis/motoristas/:driver/cnh`, `GET/PUT /api/portal/proprietario/veiculos/:id`.

## Publicação do site
Atualização da frente SAL DRIVER (migração 101, checklist de retirada pelo celular): mudou só `assets/js/portal.js` (versão `?v=20261219drv` em `minha-conta.html`, `cliente.html`, `fornecedores.html` e `acompanhar.html`). Publicar pelo modo **arquivos** do `site-aluguenasal/deploy/no-servidor.sh` (`... | bash -s arquivos`) **depois** de o ZapDesk com a migração 101 estar no ar; antes disso o formulário não aparece (o campo `checklist` não vem em `/portal/api/me/motorista`).

Atualização de 19/12/2026 (Minhas locações e extrato mensal): mudou só `assets/js/portal.js` (versão `?v=20261219crm` em `minha-conta.html`, `cliente.html`, `fornecedores.html` e `acompanhar.html`). O dono publica rodando no terminal do servidor o modo **arquivos** do `site-aluguenasal/deploy/no-servidor.sh` (o mesmo comando já usado: `... | bash -s arquivos`). Enquanto o ZapDesk não tiver a versão nova, o site simplesmente não mostra o quadro "Minhas locações" (a chamada falha em silêncio).

O site é estático e publicado à parte: os arquivos novos são `assets/js/portal.js` e `assets/css/site.css` (versão `?v=20261216m19` em `minha-conta.html`). Ver P-13.
