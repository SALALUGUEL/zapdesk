# Restrição por carteira de vendedor (frente 196, P-182a)

Origem: decisão do dono de 22/12/2026 (`docs/DECISOES-2026-12-21.md` § 9 item 6 e § 11): "a restrição por carteira vale
para acordos, taxa administrativa e ficha do cliente". A frente 182 não aplicou porque o sistema não tinha nenhuma regra
de carteira; a 196 criou a regra, **desligada por padrão**.

Arquivos: `src/crm/carteira-196.js` (migração `196_carteira_restricao`, só acrescenta a tabela `crm_carteira_restritos`),
`public/carteira-196.js`. Testes: `test/196-carteira-restricao.test.js` (servidor de verdade, por HTTP).

## A regra

1. **Opção da empresa, desligada por padrão.** Fica em `company_settings` (`crm_carteira_restricao` = `1`). Só o
   **administrador** liga ou desliga. Enquanto estiver desligada, nada muda em lugar nenhum.
2. **Marca por pessoa.** O administrador ou quem tem a permissão `crm.carteira` (transferir carteira) marca quem é
   "restrito à própria carteira" (tabela `crm_carteira_restritos`, por empresa). A marca pode ser feita com a regra
   desligada; só passa a valer quando a regra for ligada.
3. **O que a pessoa restrita deixa de fazer:** ALTERAR dados de cliente cujo **Responsável** (`customers.owner_id`, a
   carteira da frente 174) é outra pessoa, em três pontos:
   - **ficha do cliente**: dados do cadastro (inclusive trocar o responsável), condutores, endereços, contatos,
     categorias, "gerar condutor" e "unir cadastros" (nos dois sentidos);
   - **Tarifa Acordo** do cliente: incluir, alterar e desativar;
   - **taxa administrativa** do cliente.
4. **O que não muda:**
   - **leitura**: todo mundo continua vendo todos os clientes, acordos e taxas (nada é escondido nesta frente);
   - cliente **sem responsável**: segue a regra de hoje (qualquer um com a permissão altera);
   - **administrador**, quem tem `crm.carteira` (gerência) e quem **não está marcado**: seguem como hoje — marcar uma
     dessas pessoas não as restringe;
   - as travas que já existiam (permissões `crm.editar`, `precos.acordos`, alçada de desconto, cliente anonimizado)
     continuam valendo antes e depois desta regra;
   - criar cliente novo continua como hoje.
5. **Recusa:** resposta 403, código `CARTEIRA_DE_OUTRO`, com a frase "Este cliente é da carteira de Fulano. Você está
   restrito(a) à própria carteira e não pode alterar … Peça a Fulano ou à gerência."
6. **Auditoria:** `crm.carteira_restricao_ligada` / `_desligada`, `crm.carteira_restrito_marcado` / `_desmarcado` e
   `crm.carteira_recusa` (cada tentativa recusada, com o cliente, o que se tentou alterar e de quem é a carteira).
7. **Lion e rotinas:** a regra só se aplica a pessoa logada. O Lion e as rotinas não alteram ficha, Tarifa Acordo nem
   taxa administrativa em nome de ninguém: as funções exigem funcionário (`humano`) ou permissão que o Lion não tem
   (`crm.editar`, `precos.acordos` — esta é HUMAN_ONLY). Ligar a regra e marcar pessoas também são só de funcionário.
8. **Empresas:** a opção e as marcas são por empresa; ligar numa empresa não liga em outra.

## Na tela

- **📇 Clientes › 🗂️ Tabelas e regras** (bloco "Carteira de vendedores") e **📇 Clientes › 💼 Carteira de vendedores**:
  botão **🔒 Restrição por carteira**. A janela mostra se a regra está ligada, o botão **Ligar a regra / Desligar a
  regra** (administrador) e a lista de pessoas com a caixa **só a própria carteira** (administrador ou quem transfere
  carteira). Quem não pode marcar vê só a própria situação.
- **Ficha do cliente**: selo **🔒 Carteira de Fulano — só leitura para você** quando a pessoa não pode alterar aquele
  cliente por causa da carteira.

## API (`/api/crm-196`)

| Rota | Quem | O que faz |
|---|---|---|
| `GET /carteira/restricao` | `crm.ver` | situação da regra; a lista de pessoas só vem para quem pode marcar |
| `PUT /carteira/restricao` `{ ligada }` | administrador | liga/desliga |
| `PUT /carteira/restritos/:userId` `{ restrito }` | administrador ou `crm.carteira` | marca/desmarca |
| `GET /carteira/clientes/:id/acesso` | `crm.ver` | selo da ficha (`pode_alterar`, `carteira_de`) |

Para outro módulo conferir a regra: `conferirCarteira(companyId, actor, clienteOuId, 'o que')` (lança o 403) ou
`acessoCarteira(...)` (não lança).

## O que ficou de fora (de propósito)

- **Esconder clientes de outra carteira (leitura).** A decisão do dono fala em "não vê nem altera"; esta frente aplicou
  só o "não altera". Esconder exige passar por todas as telas que mostram cliente (lista, busca global, 360º, reservas,
  faturamento, BI, dados de origem da migração — P-180f) e decidir o que cada uma mostra; fica como pendência.
- **Dados de origem da migração** (P-180f): são só leitura, então seguem visíveis.
- **Registros de atendimento na ficha**: notas, lembretes, oportunidades do funil, documentos do cliente (têm fluxo e
  permissões próprios), NPS e pedido de restrição continuam abertos a quem atende o cliente — o atendente que recebe a
  conversa de um cliente de outra carteira precisa conseguir anotar e receber documento.
- **Situação e análise de crédito** (`credito.analisar`), desbloqueio (`crm.desbloquear`), consentimento de marketing e
  anonimização LGPD: são funções do financeiro/administrador, não do vendedor; não passam pela carteira.
- **Reservas, contratos, fechamento e faturamento** do cliente de outra carteira: não mudam (o balcão atende qualquer
  cliente). A regra é sobre o cadastro e as condições comerciais do cliente, não sobre atender.
- **Criar cliente já com outro responsável** e **passar um cliente próprio para outra pessoa pela ficha**: continuam
  permitidos (depois disso o cliente deixa de ser da carteira de quem passou).
- **Responsável inativo ou fora da empresa**: o cliente continua "da carteira dele" até a gerência transferir a carteira
  (💼 Carteira de vendedores › Transferir).
- **Esconder o botão ✏️ Editar** na ficha para quem está restrito: a tela mostra o selo e o servidor recusa com a
  mensagem; os botões não foram retirados um a um.
