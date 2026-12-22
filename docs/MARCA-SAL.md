# Marca SAL — regras obrigatórias (Manual de Aplicação da Marca)

Fonte: `docs/marca/Brandbook_SAL.pdf` (Manual de Aplicação da Marca SAL Aluguel de Carros, Agência Panorama), enviado pelo dono em 21/12/2026 com a ordem: **tudo o que for vinculado à SAL segue este manual**. Em caso de dúvida, vale o PDF.

## 1. Logo
- Existe **um único logo**: caixa vermelha de cantos arredondados com "SAL" e "ALUGUEL DE CARROS" em amarelo (p. 2–3). Nunca redesenhar, nunca recriar em texto/CSS, nunca montar com outra fonte.
- Arquivos oficiais (vetor extraído do próprio PDF, cores exatas do manual) em `public/marca/`:
  | Arquivo | Uso (p. 5) |
  |---|---|
  | `sal-logo.svg` | **aplicação preferencial**: caixa #B62025, letras #FFD41B — sobre fundo branco ou claro |
  | `sal-logo-preto.svg` | monocromático: caixa preta, letras brancas — impressão em 1 cor / fundo claro |
  | `sal-logo-branco-fundo-preto.svg` | caixa branca, letras pretas — sobre fundo **preto** |
  | `sal-logo-branco-fundo-vermelho.svg` | caixa branca, letras vermelhas — sobre fundo **vermelho #B62025** |
- **Proibido** (p. 6): fundo amarelo com letras vermelhas; girar/inclinar; achatar/esticar (mudar a proporção); caixa preta com letras amarelas; qualquer outra combinação de cores.
- **Proporção** (p. 7): 22x de largura × 12,5x de altura — sempre `height: auto` (ou só a largura definida), nunca `object-fit` que distorça.
- **Área de segurança** (p. 9): espaço livre mínimo de 3x em volta (x = 1/22 da largura do logo; para um logo de 220 px, 30 px livres em cada lado). Nada de texto, borda ou outro elemento dentro dessa área.
- **Sobre imagens/fotos** (p. 10): nunca direto sobre a foto; o logo vai dentro de um bloco **branco** sobre a imagem.
- **Redução mínima** (p. 11): impressão 30 mm de largura (silk 35 mm). Na tela (decisão técnica, o manual não trata): não menor que 96 px de largura; ícones menores (favicon, ícone do app) usam o logo inteiro, sem recorte.
- **Tipografia do logo** (p. 12): Neo Sans Std — faz parte do desenho do logo (já está no vetor). A fonte é comercial: **não** está licenciada para uso como fonte de texto no site/painel (pendência do dono se quiser licenciar; sem compra autorizada).

## 2. Cores oficiais (p. 4)
| Cor | RGB | HEX | CMYK |
|---|---|---|---|
| Vermelho SAL | 182, 32, 37 | **#B62025** | 20/100/100/10 |
| Amarelo SAL | 255, 212, 27 | **#FFD41B** | 0/15/95/0 |
- Em CSS: `--sal-red: #B62025; --sal-yellow: #FFD41B;` (public/css/ds.css). Tons derivados (hover, escuro) só para estados de interface, derivados do vermelho oficial.
- Texto sobre amarelo: preto/quase-preto (contraste). Texto sobre vermelho: branco ou amarelo SAL.

## 3. Outras marcas
- Pantanal Locadora é marca própria: este manual não se aplica a ela; não misturar as duas num logo composto.
- Empresa de outra marca (CNPJ que não é SAL ou empresa licenciada) pode enviar o **logo próprio** para os documentos em
  Compliance › ⚙️ Sistema (frente 176, docs/EMPRESAS.md). O logo SAL nunca é substituído nem combinado: o sistema recusa logo
  próprio para emissor SAL.
- O mascote (leão) não é logo: pode aparecer como ilustração, separado do logo, sem invadir a área de segurança.

## 4. Painel interno (zapdesk)
- **Sem marca d'água transparente** (frente 164, decisão do dono em 21/12/2026): o manual não prevê logo esmaecido, translúcido, sob véu de cor nem atrás de cartões, listas ou mensagens. O logo aparece sempre inteiro, opaco e com área de segurança livre — nada passa por cima dele.
- Tela principal (painel de módulos), módulos do celular, lista de conversas e lista da equipe: **fundo liso do tema** (`var(--bg)` / `var(--panel)`), cartões opacos.
- **Estados vazios** (lista sem conversa, conversa não selecionada): logo oficial centralizado, 150 px de largura (faixa permitida 120–180 px), 21 px livres em volta (3x de 150/22) e texto fora dessa área. Tema claro: `sal-logo.svg` direto no fundo. Tema escuro: o fundo do painel (#172131 / #0d1420) não é preto, então vai `sal-logo.svg` dentro de um bloco branco (o bloco é a área de segurança); `sal-logo-branco-fundo-preto.svg` só sobre preto ou quase preto. Regras em `public/css/marca.css`.
- **Papéis de parede da conversa**: nenhum leva logo. Os antigos "SAL + Pantanal" e "Só SAL" (logo sob véu claro) saíram; "SAL" agora é o fundo areia liso (#f6f0e8), padrão da empresa. Logo num canto foi descartado porque as mensagens rolam por cima do fundo e cobririam o logo. As imagens antigas continuam no servidor, só sem uso (apagar depende de confirmação do dono).
- Onde o logo aparece no painel: tela de entrada (sobre o vermelho oficial e no formulário branco, ao lado do logo da Pantanal, separado), menu lateral (bloco branco), impressões/PDFs e estados vazios.

## 5. E-mails (frente 173)
- **Todo e-mail que a plataforma manda pelo SMTP** (`src/core/mailer.js` › `sendMail`: códigos e avisos do portal, fatura, medição e contrato do Fleet, notificação extrajudicial, relatórios agendados do BI, avisos da Qualidade, teste de e-mail) sai em **multipart/alternative**: o **texto de sempre, idêntico**, e uma **versão HTML simples** (`src/core/mailer-marca.js` › `montarEmail`). Quem lê sem HTML/imagens recebe exatamente o texto de antes.
- **Logo**: `public/marca/sal-logo-email.png` — o SVG oficial `sal-logo.svg` **rasterizado** (sem redesenho) em 352×198 px, fundo branco, gerado com `sharp('public/marca/sal-logo.svg', { density: 600 }).resize({ width: 352 }).flatten({ background: '#ffffff' }).png()`. Vai **embutido por cid** (`cid:sal-logo@aluguenasal`, anexo inline), porque muitos leitores não mostram SVG nem imagem de endereço externo. Se o SVG oficial mudar, gere o PNG de novo com o mesmo comando.
- Regras do manual aplicadas: logo no topo, inteiro, sobre bloco **branco**, só a largura definida (176 px na tela, acima do mínimo de 96 px; `height:auto`), **área de segurança** de 3x (x = 176/22 = 8 px → 24 px livres em volta), fio vermelho oficial **#B62025** separado do logo, links em #B62025, texto em quase-preto sobre branco; **rodapé** com o nome da empresa (o "Nome do remetente" dos ajustes quando tem "SAL"; senão "SAL Aluguel de Carros").
- **Pantanal e outras empresas sem a marca**: `ehMarcaSal()` (`src/core/marca.js`) decide com a empresa (só a 1) e os nomes do remetente (nome e e-mail do SMTP) e do emissor que o módulo informar (`sendMail({ ..., companyId, emissor: [razão, fantasia] })` — fatura, medição, contrato do Fleet e notificação extrajudicial já passam). Remetente ou emissor com "Pantanal", ou empresa ≠ 1: sai só o texto, como antes.
- **Empresa de outra marca com logo próprio (frente 179)**: o e-mail sai em HTML com o logo **dela** (cadastrado em
  Compliance › ⚙️ Sistema), sem o logo, o fio e o vermelho da SAL. Sem logo próprio: só texto. A marca SAL nunca entra
  em e-mail de outra empresa, e o arquivo oficial `sal-logo-email.png` não é alterado. Detalhes em docs/EMPRESAS.md.
- **Desligar**: Ajustes › Portal do site › "E-mail para os códigos de acesso" › caixa **"E-mails com a marca SAL"** (ajuste `smtp_html_marca`; padrão ligado). Desligada, todos os e-mails voltam a ser só texto.
- Testes: `test/frente173-email-marca.test.js` (monta a mensagem MIME real com o nodemailer, sem rede).
