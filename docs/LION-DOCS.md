# LION DOCS — documentos dos clientes

> Documentos da **empresa** (contratos com fornecedores, licenças, apólices, laudos, modelos em PDF) e a busca única em todos os módulos ficam em **🗂️ Documentos (SAL DOCS)**: veja `docs/SAL-DOCS.md`.

## Como funciona
1. O documento chega de duas formas:
   - **pelo WhatsApp**: na conversa, 🪪 Ficha › 📁 arquivos › botão **🪪** no arquivo. O cliente do CRM é achado ou criado automaticamente;
   - **pelo painel**: 📇 Clientes › ficha do cliente › card **🪪 Documentos** › Enviar documento.
2. Fica **Recebido** e é guardado **criptografado**.
3. Opcional: **✨ Ler com IA** transcreve os dados (nome, CPF, nº da CNH, validade, endereço) e aponta **divergências** com o cadastro. O documento passa para **Em conferência**.
   > A IA só ajuda a ler. Ela **não comprova** que o documento é verdadeiro.
4. Uma **pessoa autorizada** confere com o arquivo aberto e **aprova** ou **recusa**. A recusa exige motivo; a CNH exige validade; documento vencido não pode ser aprovado. Ao aprovar, a versão anterior do mesmo tipo vira **Substituída** e a validade da CNH vai para o cadastro.
5. Uma rotina (a cada 6 horas) marca como **Vencido** o documento aprovado que passou da validade.
6. **Faltando:** a ficha mostra o que falta e tem o botão **📲 Pedir pelo WhatsApp**, que manda a lista ao cliente.

Documentos exigidos: **PF** CNH e comprovante de endereço. **PJ** contrato social, cartão CNPJ, documento do representante e comprovante de endereço.

## Quem pode o quê
| Ação | Permissão |
|---|---|
| Ver a lista e abrir os arquivos | `docs.ver` (todo atendente) |
| Enviar documento | `crm.editar` (todo atendente) |
| Aprovar ou recusar | `docs.validar` (só pessoas; vem junto com **"Aprova reservas"** em Ajustes › Usuários; administrador sempre) |
| Apagar o arquivo | administrador, com motivo |
| Lion (IA) | não vê, não envia e não confere documentos |

Toda abertura de arquivo fica registrada no `audit_log` (`docs.visualizado`) com quem abriu.

## Segurança do armazenamento
- **AES-256-GCM** com nonce aleatório por arquivo e o nome do arquivo como dado autenticado. Arquivos em `data/docs/` com permissão `0600`.
- O tipo do arquivo é conferido pelo **conteúdo** (JPG, PNG, WEBP ou PDF). Arquivo disfarçado é recusado. Limite de 15 MB. O mesmo arquivo não é salvo duas vezes.
- A API nunca devolve o nome do arquivo no disco nem o hash.
- **Chave:** se a variável `DOCS_ENCRYPTION_KEY` (64 caracteres hex) não existir, o sistema cria `data/docs.key` na primeira vez.
  - ⚠️ **Risco:** nesse modo, a chave fica no mesmo disco dos arquivos. Quem copiar a pasta `data` inteira consegue abrir os documentos. Para produção, recomenda-se gerar a chave e colocá-la no `.env`:
    `openssl rand -hex 32` → `DOCS_ENCRYPTION_KEY=...`
  - ⚠️ **Não perca a chave.** Sem ela os documentos não abrem. Se for migrar de `docs.key` para a variável, use **o mesmo valor** que está no arquivo.
- O arquivo original recebido pelo WhatsApp continua na pasta de mídias da conversa (sem criptografia), como todas as mídias do ZapDesk.

## Backup
O backup automático atual copia **só o banco de dados**. A pasta `data/docs/` e o `data/docs.key` ficam no volume `data` do servidor. Inclua essa pasta no backup do servidor (o snapshot da VPS na Hostinger cobre).

## Guarda e LGPD
- Arquivos **recusados** ou **substituídos** são apagados depois de **180 dias** (configuração `docs_retention_days` da empresa). O registro de que existiram continua.
- **Anonimizar** o cliente (CRM) apaga todos os arquivos dele.
- O administrador pode apagar um arquivo a qualquer momento, com motivo.
