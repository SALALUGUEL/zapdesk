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
   Para subir o botão (e não cobrir outro botão flutuante, como o do WhatsApp), acrescente `data-bottom="94"` (distância da base da tela, em px; padrão 20).
5. **Link direto** (bio do Instagram, Google Meu Negócio, assinatura de e-mail): `https://atendimento.aluguenasal.com.br/webchat`.

## No site aluguenasal.com.br
- **Já colado** em todas as páginas de `site-aluguenasal/html/` (início, institucional, reservar, área do cliente, fornecedores, acompanhar e minha conta), no fim do `body`:
  ```html
  <script src="https://atendimento.aluguenasal.com.br/webchat.js?v=20261219a" data-bottom="94" defer></script>
  ```
- **Posição:** o botão vermelho do chat fica logo acima do botão verde do WhatsApp, sem cobrir.
- **No celular** (tela de até 520px), o chat abre em tela inteira e fecha pelo ✕ do cabeçalho.
- **Falha silenciosa:** com o chat desligado em Ajustes, ou com o ZapDesk fora do ar, o botão simplesmente não aparece. O site continua normal, sem mensagem de erro.
- **Sites autorizados:** `https://aluguenasal.com.br` e `https://www.aluguenasal.com.br` já vêm no padrão. Não acrescente outros endereços sem necessidade.
- **Para aparecer no ar:**
  1. Publicar o ZapDesk com esta versão (o script `webchat.js` ganhou o `data-bottom` e o modo celular).
  2. Publicar o site: no terminal do navegador do hPanel, rodar o comando `no-servidor.sh ... | bash -s arquivos` (ver `site-aluguenasal/LEIA-ME.md`).
  3. Ligar em **Ajustes › Chat do site**. Enquanto estiver desligado, nada aparece no site.
- **Teste feito em 19/12/2026** (ZapDesk local e cópia do site apontando para ele): o botão aparece acima do WhatsApp no computador e no celular, a mensagem do visitante chega na fila do ZapDesk, e com o chat desligado ou o ZapDesk parado o site não mostra botão nem erro.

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
