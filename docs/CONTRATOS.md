# Contratos (Missão 013)

Contrato de locação gerado a partir de uma **reserva aprovada**, com aceite eletrônico por link ou registro do papel assinado.

## Onde fica
- **Comercial › Pedidos › (pedido)**: cartão **📄 Contrato** com os botões emitir, ver/imprimir, enviar para aceite, copiar link, assinado em papel e cancelar.
- **Comercial › 📄 Contratos**:
  - lista de contratos emitidos;
  - **Modelo do contrato** (administrador);
  - **Dados da empresa** (administrador).

## Regras
1. **Só uma pessoa emite.** É preciso ter a permissão `contratos.emitir`, que vem junto com a chave "Aprova reservas" na lista de usuários. O Lion nunca emite, envia nem cancela. Atendentes veem os contratos, mas não emitem.
2. **Só de reserva aprovada:** a reserva precisa estar aprovada, aguardando pagamento ou confirmada, e na **mesma versão** que foi aprovada.
3. **Um contrato ativo por reserva.** Para emitir outro, cancele o atual com o motivo.
4. **O que impede emitir:**
   - falta razão social ou CNPJ da locadora;
   - a reserva não está ligada a um cliente do CRM;
   - falta CPF/CNPJ válido, endereço, CNH (pessoa física) ou representante legal (pessoa jurídica).
5. **O que exige justificativa:** documentos obrigatórios ainda não aprovados no LION DOCS, ou CNH que vence antes do fim da locação. A justificativa fica registrada com o nome de quem emitiu.
6. **Texto congelado:** o HTML do contrato e um código SHA-256 são gravados na emissão. Mudanças posteriores no modelo, no cadastro ou na tabela não alteram contratos já emitidos. A página mostra um aviso se o texto não conferir com o código.
7. **Reserva alterada depois da emissão:** o contrato fica **desatualizado**. Ele não pode mais ser aceito nem enviado, e é preciso cancelar e emitir outro.

## Aceite eletrônico (link)
- **Enviar para aceite** manda o link pela conversa da reserva. **Copiar link** serve para enviar por outro meio.
- O link é pessoal e vale **7 dias**. O banco guarda só o hash do link. Gerar um link novo invalida o anterior.
- **Na página do link, o cliente:**
  - lê o contrato;
  - digita o **CPF/CNPJ**, que precisa ser igual ao do contrato;
  - marca "li e aceito".
- **Tentativas erradas:** depois de 5 tentativas com documento diferente, o link é bloqueado e é preciso gerar outro.
- **Prova registrada:**
  - data e hora;
  - IP e navegador;
  - CPF/CNPJ mascarado;
  - código do texto aceito;
  - um código de prova que junta tudo isso.
- **Depois do aceite:**
  - a prova aparece no rodapé do contrato;
  - a conversa recebe uma nota;
  - o mesmo link passa a só mostrar o contrato aceito, até vencer.
- **Validade jurídica:** isto é uma **assinatura eletrônica simples** (Lei 14.063/2020). Não há certificado ICP-Brasil nem integração com plataforma de assinatura: isso depende de contrato com um fornecedor. Confirme com o jurídico se esse tipo de aceite atende ao que a empresa precisa.

## Assinado em papel
**Ver / imprimir** abre a página do contrato. Use "Imprimir / salvar PDF", colha as assinaturas e use **✍️ Assinado em papel** para anexar a foto ou o PDF. O arquivo vai para os documentos do cliente (tipo "Contrato assinado"), criptografado como os outros.

## Modelo
- É texto simples:
  - `# Título`;
  - `## Seção` (as linhas logo abaixo formam o parágrafo da seção);
  - `**negrito**`;
  - uma linha em branco separa parágrafos.
- **Campos:** `{{cliente.nome}}`, `{{valores.tabela}}` e outros. A lista completa está no editor. Campos desconhecidos impedem salvar.
- **Segurança:** HTML digitado no modelo aparece como texto, e todo valor do cadastro é escapado.
- **Versões:** cada vez que o modelo é salvo, vira uma versão nova, com quem salvou, quando e a descrição. Dá para carregar versões anteriores ou o modelo padrão.
- **O modelo padrão é só um ponto de partida e precisa ser revisado pelo jurídico** (multas, caução, franquia da proteção, combustível, limpeza etc.).

## Regras e valores
Ficam em **Comercial › 📄 Contratos › Dados da empresa e valores** (administrador) e entram no texto pelos campos `{{regras.*}}`. Os valores sugeridos são comuns no mercado; ajuste à realidade da empresa. Ao emitir, os valores são congelados no contrato.

| Regra | Sugerido |
|---|---|
| Caução (pré-autorização no cartão) | R$ 1.000,00 |
| Tolerância na devolução | 1 hora (depois: 1/6 da diária por hora, até 6 h; acima, diária cheia) |
| Combustível faltante | R$ 9,90 por litro |
| Limpeza simples / especial | R$ 60,00 / R$ 300,00 |
| Taxa administrativa por multa de trânsito | R$ 50,00 |
| Idade mínima / tempo de CNH | 21 anos / 2 anos |
| Área de circulação | Mato Grosso e Mato Grosso do Sul |
| Perda da chave ou do documento | R$ 600,00 |
| Cancelamento sem custo | até 48 h antes; depois, retenção de uma diária |
| Franquia Bronze / Prata / Ouro | R$ 6.000,00 / R$ 4.000,00 / R$ 2.000,00 |

A franquia escrita no plano (Tabela de preços › Proteções) tem prioridade sobre o valor desta tabela. Sem proteção, o cliente responde pelo dano até o valor FIPE.

O modelo padrão tem 17 cláusulas:
1. objeto e vistoria;
2. período, atraso e prorrogação;
3. condutores;
4. quilometragem;
5. valores e pagamento (multa de 2% e juros de 1% ao mês);
6. caução;
7. combustível;
8. limpeza;
9. proteção e danos;
10. acidente, roubo ou furto;
11. multas, pedágios e despesas;
12. uso do veículo;
13. manutenção e panes;
14. rastreamento e LGPD;
15. cancelamento;
16. rescisão;
17. aceite eletrônico e foro.

## LGPD
Na anonimização de um cliente:
- contratos **emitidos e não aceitos** são cancelados e têm o texto apagado;
- contratos **aceitos ou assinados** ficam guardados, porque são execução de contrato e servem de defesa em processo (LGPD art. 7º, V e VI, e art. 16).

## Variáveis de ambiente
- Os dados da SAL (razão social, CNPJ, endereço, telefone, e-mail, site e foro) são preenchidos automaticamente na atualização (migração `010_sal_dados_contrato`), só nos campos vazios. Podem ser alterados no painel.
- `PUBLIC_URL` (opcional): endereço público do painel usado nos links, por exemplo `https://atendimento.exemplo.com.br`. Sem ela, o sistema usa o endereço do próprio pedido.

## Numeração e renovação (padrão SAL)

Fica em **Comercial › Contratos › Dados da empresa e valores › Numeração dos contratos** (só o administrador muda).

- **CT-AAAA-00001:** formato antigo, que continua como padrão.
- **Número-base/renovação:** o primeiro contrato de uma locação sai como `3218/1`. Cada renovação é um **contrato novo** (novo período, nova reserva) com a mesma base e o próximo sufixo: `3218/2`, `3218/3`…
  - Renovação **não é aditivo contratual**: o aditivo altera o contrato vigente e será um documento próprio.
- "Próximo número-base": para continuar a sequência do sistema anterior. Não aceita número já usado.
- Ao emitir, se o cliente tiver contrato **aceito ou assinado**, o sistema pergunta se é renovação. Só o último contrato de cada série pode ser renovado.
- O modelo de contrato pode usar `{{contrato.renova}}` (número do contrato renovado).
- API:
  - `PUT /api/contracts/numbering` `{mode: 'ct'|'base', next_base}`
  - `GET /api/contracts/renewals/:reservationId`
  - `POST /api/contracts` com `renews_contract_id`
  - `GET /api/contracts/:id/series`
