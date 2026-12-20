# 🗂️ Documentos da empresa (SAL DOCS)

Botão **🗂️ Documentos** (cartão **Gestão** no centro da tela). Aparece para o administrador e para quem tem "Documentos da empresa: ver". Seis abas: **Repositório**, **Busca única**, **Vencimentos**, **Modelos**, **Retenção** (quem gerencia ou vê o Compliance) e **Quem acessa** (só o administrador).

Código: `src/ged/store.js` (repositório, versões, trilha, modelos, retenção, acesso), `src/ged/indice.js` (busca única e vencimentos de todos os módulos), `src/ged/pdf.js` (gerador de PDF sem biblioteca nova), `src/ged/routes.js` (rotas `/api/ged`), `public/ged.js` (telas). Migração **090_ged**; aviso automático de vencimento em `src/ged/avisos.js` (migração **106_ged_avisos**). Testes: `test/sal-docs.test.js` e `test/docs-bi-rodada2.test.js`.

Os documentos de clientes (CNH, comprovantes, contrato assinado) continuam no **LION DOCS** (`docs/LION-DOCS.md`).

## 1. O que vai no repositório (e o que não vai)

Vai aqui o que **não tem casa em outro módulo**: contratos com fornecedores e prestadores, contratos de imóvel, contratos corporativos com clientes, alvarás e licenças que não são do cadastro da empresa, apólices não veiculares (imóvel, responsabilidade civil), laudos e AVCB, procurações, atas, políticas internas, registro de marca e domínio, declarações, notificações e termos.

**Não é copiado** o que já mora em outro módulo. A busca única e os vencimentos apontam para lá:

| Onde mora | O quê | Permissão exigida para aparecer na busca |
|---|---|---|
| Ajustes › Empresas do grupo | contrato social, alterações, alvará, certificado digital, inscrições | `empresas.gerenciar` |
| RH | documentos dos colaboradores (ASO, CNH, contratos) | `rh.gerenciar` |
| Licitações › Certidões | CND, CRF/FGTS, CNDT, SICAF, atestados | `licitacoes.ver` |
| Frota › Sinistros e seguros | apólices da frota (vigência) e anexos de sinistros/apólices | `sinistros.ver` |
| Jurídico | peças, decisões, procurações dos processos | `juridico.ver` |
| CRM (LION DOCS) | documentos dos clientes (exceto anonimizados) | `docs.ver` |
| Patrimônio | fotos, notas, termos dos bens | `patrimonio.ver` |
| Frota › Ordens de serviço | orçamentos, notas, fotos das OS | `manutencao.ver` |
| Compras | cotações, notas e XML | `compras.gerenciar` |
| 🤝 Licenciados (só na matriz SAL, empresa 1) | documentos dos licenciados e vigência dos contratos de licença (licenciados ativos ou suspensos) | `licenciamento.ver` ou `licenciamento.gerenciar` |
| 🏅 Qualidade | certificados de treinamentos externos/presenciais (com validade) e certificados internos emitidos (pelo código) | `qualidade.ver` ou `qualidade.gerenciar` |

Quem não tem a permissão de um módulo **não recebe nada dele** (nem a contagem). Funcionário **restrito às suas unidades** não recebe OS nem sinistros/apólices na busca (fontes ligadas a carros): consulta pelo próprio módulo, que aplica o escopo. A busca devolve só os dados de identificação (tipo, de quem, número, validade) e onde abrir; o arquivo é aberto pelo módulo de origem, que registra o download na auditoria dele. Cada busca fica na auditoria (`ged.busca_unica`, sem o termo).

## 2. Repositório

- Cada documento recebe o número **DOC-00001** (por empresa), título, **tipo**, **pasta**, fornecedor/órgão, número do documento, **CNPJ do grupo**, **unidade**, emissão, **validade / fim da vigência**, **aviso com N dias de antecedência** (padrão 30), **responsável**, **etiqueta de confidencialidade**, **categoria de retenção** e etiquetas livres.
- **Pastas**: criadas pela equipe. O botão "💡 Criar pastas sugeridas" cria só a estrutura (Contratos com fornecedores, Imóveis, Licenças e alvarás, Certidões, Seguros, Laudos e vistorias, Políticas internas, Atas e deliberações, Declarações e termos, Notificações), sem nenhum documento. Clicar de novo não duplica. Pasta com documento ativo não pode ser arquivada.
- **Arquivo**: PDF ou imagem (JPG, PNG, WEBP), até 20 MB. O tipo é conferido pelo conteúdo. Fica **cifrado** (AES-256-GCM, mesma chave dos documentos) em `data/ged`. Pode cadastrar só o vencimento e anexar depois.
- **Versões**: "📎 Versão nova / renovar" grava o arquivo como versão nova e pode trocar emissão e validade. **A versão anterior continua guardada** e pode ser vista e baixada. Cada versão guarda o SHA-256; ao abrir, o servidor confere (`X-Integridade: ok`).
- **Arquivar** exige motivo. **Nada é apagado**: o documento sai das listas e dos alertas, o arquivo continua guardado e pode ser reativado. Arquivado não aceita alteração nem versão nova.

## 3. Etiqueta de confidencialidade

| Etiqueta | Quem vê |
|---|---|
| Público | quem tem "ver" (pode sair da empresa) |
| Interno (padrão) | quem tem "ver" |
| Confidencial | quem tem "Documentos: confidencial", quem cadastrou, o responsável e o administrador |
| Restrito | quem cadastrou, o responsável, as pessoas escolhidas no documento e o administrador |

Documento com **unidade** não aparece para quem é restrito a outras unidades. Documento sem unidade vale para a empresa toda.

Quem tenta abrir um documento que não pode ver recebe "não encontrado" e a tentativa fica na trilha como **acesso negado** (e na auditoria, `ged.acesso_negado`). Trocar a etiqueta fica na auditoria (de → para).

## 4. Trilha de acesso

Cada abertura grava **quem**, **quando**, **o quê** (👁️ viu no navegador, ⬇️ baixou, ⛔ acesso negado), a **versão** e o **IP**. A trilha aparece no documento para o administrador, quem gerencia e o responsável. Também vai para a auditoria (`ged.documento_visualizado`, `ged.documento_baixado`).

## 5. Vencimentos e alertas

- Situação: **vencido**, **vence em breve** (dentro da antecedência do documento), **em dia**, **sem validade**.
- O contador do botão 🗂️ mostra vencidos + vencendo que a pessoa pode ver.
- A aba **⏰ Vencimentos** junta, em ordem de data, os documentos do repositório e os dos módulos com validade (Empresas, RH, certidões das Licitações, apólices ativas da frota), conforme a permissão de cada um. Período: 15 a 180 dias (padrão 60).
- A aba **⏰ Vencimentos** também traz a vigência dos contratos de licença (Licenciados) e a validade dos certificados externos da Qualidade, com as mesmas permissões da busca.
- **📋 Tarefa de renovação**: cria uma tarefa em 📋 Tarefas para o responsável, com prazo na validade (ou hoje, se já venceu, com prioridade alta). Só uma em aberto por vez; ao anexar a versão nova com validade nova, o documento libera uma tarefa nova.

### 5.1 Aviso automático de vencimento (106)

Fica na aba **⏰ Vencimentos**, no quadro **🔔 Aviso automático de vencimento** (só para quem tem `ged.gerenciar`).

- **Vem desligado.** Ligado, o servidor confere **a cada hora** e cria **uma tarefa** em 📋 Tarefas para o responsável quando o documento entra na antecedência, com prazo na validade. É **uma vez por documento e vencimento** (fica gravado em `ged_expiry_notices`): renovou com validade nova, o próximo vencimento gera um aviso novo.
- **Repositório:** usa o "aviso com N dias de antecedência" de cada documento e o **responsável do documento**; sem responsável, o **responsável padrão**. Se já houver tarefa de renovação aberta, não cria outra; a tarefa criada vira a tarefa de renovação do documento.
- **Módulos** (Empresas, RH, certidões das Licitações, apólices, contratos de licença e certificados da Qualidade): só com **"Incluir os módulos"** ligado. Usam a **antecedência configurada** (1 a 180 dias, padrão 30) e o **responsável padrão**, e só se ele tiver a permissão daquele módulo. Sem a permissão, o aviso não é criado e conta como "sem permissão", para não mostrar dado do módulo a quem não pode ver.
- Documento que **já venceu** quando o aviso é ligado não gera tarefa (evita uma enxurrada de tarefas). Ele continua na lista de vencidos; use o botão "📋 Tarefa de renovação".
- As tarefas saem **em nome de quem salvou a configuração**. Se essa pessoa for desativada, os avisos param até alguém salvar de novo.
- **▶️ Conferir agora** roda na hora e mostra o resumo: criadas, já avisados, sem responsável, sem permissão e com tarefa aberta.
- O Lion não configura nem roda. Fica na auditoria: `ged.aviso_vencimento_config`, `ged.aviso_vencimento` (um por tarefa) e `ged.aviso_vencimento_rodar`.

## 6. Modelos que geram PDF

- **Nenhum modelo vem pronto**: o texto de cada declaração, notificação ou termo é escrito pela empresa (com o jurídico quando for o caso).
- Campos automáticos: `{{empresa.razao}}`, `{{empresa.fantasia}}`, `{{empresa.cnpj}}`, `{{empresa.endereco}}`, `{{empresa.cidade}}`, `{{empresa.uf}}`, `{{empresa.telefone}}`, `{{empresa.email}}` (do CNPJ escolhido; sem escolha, o padrão), `{{data.hoje}}`, `{{data.extenso}}`, `{{usuario.nome}}`, `{{documento.numero}}`.
- Campos livres: `{{campo.qualquer_nome}}` (minúsculas, números e _). São pedidos na hora de gerar e **todos são obrigatórios**. Campo desconhecido impede salvar o modelo.
- Formatação: `# ` título centralizado, `## ` subtítulo, linha em branco separa parágrafos (justificados).
- **👁️ Prévia** mostra o texto com os valores (tudo escapado). **📄 Gerar** cria o PDF (A4, Helvetica, acentos, quebra de página, rodapé com número DOC, data, quem gerou e "página N de T") e guarda como **documento novo do repositório** (versão 1, SHA-256, origem "modelo"). **Nada é enviado**: quem gerou imprime, assina e envia.
- Arquivar um modelo não mexe nos documentos já gerados.

## 7. Retenção (só relata)

Cada documento pode ter uma **categoria de retenção**, a mesma das políticas do 🛡️ Compliance (`docs/COMPLIANCE.md`). A aba **🗄️ Retenção** lista, por categoria, os documentos que passaram do prazo: data de referência = fim da vigência (validade) ou, sem validade, a data do arquivamento; documento ativo sem validade não conta. Sem prazo definido no Compliance (pendência P-17), nada vence. **Nada é apagado nem arquivado sozinho**: uma pessoa decide caso a caso.

## 8. Permissões

| Permissão | O que libera |
|---|---|
| `ged.ver` | Ver o repositório (respeitando as etiquetas), versões, vencimentos, modelos (prévia) e a busca única |
| `ged.gerenciar` | Cadastrar e alterar documentos, versões, pastas, etiquetas, arquivar e reativar, modelos e gerar PDF, tarefa de renovação, ver a trilha e o relatório de retenção |
| `ged.confidencial` | Ver e baixar os documentos "Confidencial" |
| administrador | Tudo, e a aba **👥 Quem acessa** para ligar e desligar as três permissões de cada pessoa (auditado, `ged.acesso_alterado`) |

As três são **só de pessoas** (HUMAN_ONLY): o Lion (IA) não vê, não busca e não altera nada aqui. A busca única e os vencimentos exigem, além disso, a permissão de cada módulo de origem.

## 9. Rotas (`/api/ged`)

- `GET /meta`, `GET /resumo`
- Pastas: `GET /pastas`, `POST /pastas`, `POST /pastas/sugeridas`, `PUT /pastas/:id`, `POST /pastas/:id/arquivar`
- Documentos: `GET /documentos`, `POST /documentos` (multipart, campo `file`), `GET /documentos/:id`, `PUT /documentos/:id`, `POST /documentos/:id/versoes` (multipart), `POST /documentos/:id/arquivar`, `POST /documentos/:id/reativar`, `POST /documentos/:id/tarefa-renovacao`, `GET /documentos/:id/arquivo?versao=N&view=1`
- Busca e vencimentos: `GET /busca?q=`, `GET /vencimentos?dias=`, `GET /fontes`
- Aviso automático de vencimento (`ged.gerenciar`): `GET /aviso-vencimento`, `PUT /aviso-vencimento` (`{ ativo, dias, responsavel_id, incluir_modulos }`), `POST /aviso-vencimento/rodar`
- Retenção: `GET /retencao`
- Modelos: `GET /modelos`, `POST /modelos`, `PUT /modelos/:id`, `POST /modelos/:id/arquivar`, `POST /modelos/:id/previa`, `POST /modelos/:id/gerar`
- Acesso: `GET /acesso`, `PUT /acesso/:userId`

## 10. Backup

A pasta `data/ged` entra no backup dos arquivos no Dropbox (`src/backup-arquivos.js`), cifrada como as demais.

## 11. O que ainda não faz

- Assinatura eletrônica (ICP-Brasil ou plataforma de assinatura) — depende de contratação e credencial.
- Emissão/consulta automática de certidões nos órgãos (Receita/PGFN, FGTS, TST, SEFAZ, prefeitura) — depende de integração.
- OCR e busca dentro do texto dos arquivos — depende de serviço de OCR.
- Aviso de vencimento por WhatsApp ou e-mail direto: o aviso automático cria a tarefa, e a tarefa notifica o responsável pelos canais das 📋 Tarefas.

## Aparência e avisos (frente 136)
- Tela no padrão visual da SAL (docs/UX-PADRAO.md e public/css/pessoas.css): indicadores em cartões, filtros em
  linha, tabelas com cabeçalho e linhas alternadas (rolam dentro da própria caixa no celular), etiquetas de situação
  com as cores do padrão (legíveis no modo escuro) e alvos de toque de pelo menos 40 px no celular.
- Confirmações, motivos e justificativas usam a janela padrão do sistema (dsConfirm/dsPrompt) e os avisos aparecem
  no canto da tela (dsToast); mensagens longas que precisam ser lidas abrem numa janela com "Entendi".
  Cancelar a janela não faz nada. As regras e o que cada botão faz continuam os mesmos.
