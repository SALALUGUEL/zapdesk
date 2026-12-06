# Chat do site (Missão 004 — primeiro canal além do WhatsApp)

O visitante do site conversa por uma janelinha. A conversa entra na **mesma fila** do ZapDesk, com o selo 🌐. O atendente responde como sempre: texto, arquivos, respostas rápidas, nota interna e transferência. O robô (menu de setores, horário, avaliação) também funciona.

## Como ligar
1. Abra **Ajustes › Chat do site**.
2. Marque **Ligar o chat do site**.
3. Confira os **sites autorizados**. Já vêm `https://aluguenasal.com.br` e `https://www.aluguenasal.com.br`.
4. Peça para quem cuida do site colar o código antes do fechamento do `body`:
   ```html
   <script src="https://atendimento.aluguenasal.com.br/webchat.js" async></script>
   ```
   Para o botão ficar à esquerda, acrescente `data-position="left"`.
5. **Link direto** (bio do Instagram, Google Meu Negócio, assinatura de e-mail): `https://atendimento.aluguenasal.com.br/webchat`.

## Como funciona
- **Arquivos:**
  - `src/webchat.js`: conversas, limites e envio.
  - `src/webchat-routes.js`: rotas públicas, a janela e o script do site.
- **Identificação da conversa:** `w<código>@web`.
- **Respostas:** as funções de envio de `whatsapp.js` (`sendText`, `sendMedia`, `sendContacts`) desviam para o chat do site quando o id termina em `@web`. Assim, todo o painel, o robô e os agendamentos funcionam sem mudança.
- **Recebimento:** o visitante busca mensagens novas a cada 3 segundos com a janela aberta, ou a cada 20 segundos em segundo plano.
- **Leitura:** quando o visitante vê a resposta, o painel mostra ✓✓ azul.
- **Ficha do cliente:** usa o WhatsApp e o e-mail que o visitante informou. Se já existir um cliente com esse contato, liga a ele, sem duplicar.

## Segurança e LGPD
- **Padrão:** vem desligado.
- **Onde aparece:** a janela só pode ser colocada dentro dos sites autorizados (`Content-Security-Policy: frame-ancestors`).
- **Código do visitante:** cada visitante recebe um código secreto, guardado no servidor só como hash. Sem ele, ninguém lê a conversa nem os arquivos.
- **Limites:**
  - 5 conversas novas por IP a cada 10 minutos;
  - 20 mensagens por minuto por conversa;
  - até 2000 caracteres por mensagem.
- **Consentimento:** o visitante aceita o aviso de privacidade antes de começar.
- **Dados guardados:** IP e navegador são apagados depois de 180 dias. A conversa fica como as do WhatsApp.
- **Disparos:** conversas do site nunca entram em disparos em massa.

## Limitações desta versão
- O visitante manda só texto. O atendente pode mandar arquivos.
- Mensagem apagada ou editada pelo atendente só muda para o visitante quando ele abre o chat de novo.
- Os outros canais (Instagram, Messenger, e-mail, Telegram, WhatsApp Cloud API oficial) dependem das contas e credenciais de cada serviço.
