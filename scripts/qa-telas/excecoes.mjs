// Frente 205 — QA de telas: EXCEÇÕES ACEITAS. Cada linha diz o tipo da medição, o texto que ela aceita e POR QUÊ.
// Não acrescente uma exceção para "passar": só quando o texto é literal de integração, exemplo de preenchimento ou
// identificador que a pessoa precisa copiar exatamente como está. As quatro primeiras são as da frente 201 (P-201b).
//
// { tipo, texto?: RegExp, dentro?: seletor CSS, motivo }
//   medições de texto (data-crua, telefone-cru, codigo-interno): `texto` é testada no trecho achado e na frase inteira;
//     `dentro`, se houver, limita a exceção a um bloco da tela;
//   medições de elemento (toque, texto-cortado, fora-da-tela, imagem-quebrada): `dentro` é obrigatório (o elemento, ou
//     um bloco em volta dele) e `texto`, se houver, é testada no texto do elemento.
export const EXCECOES = [
  // ---- frente 201 (P-201b): identificadores que são literais de integração ou de modelo
  { tipo: 'codigo-interno', texto: /./, dentro: '#paneWebhooks, [data-pane-id="paneWebhooks"]', motivo: 'eventos dos Webhooks de saída: o nome do evento é o que o sistema do outro lado recebe' },
  { tipo: 'codigo-interno', texto: /\{\{\s*[a-z0-9_.]+\s*\}\}|\{[a-z0-9_]+\}/, motivo: 'variáveis dos modelos de mensagem e de documento: a pessoa copia a variável como está' },
  { tipo: 'codigo-interno', texto: /^(files|sharing|account_info)\.[a-z_.]+$/, motivo: 'escopos do Dropbox: nomes exigidos pelo painel do Dropbox' },
  { tipo: 'codigo-interno', texto: /^codigo_referencial$/, motivo: 'coluna do plano de contas referencial (nome do arquivo oficial)' },
  // ---- frente 205
  { tipo: 'codigo-interno', texto: /^utm_(source|medium|campaign|content|term)$/, motivo: 'parâmetros UTM dos links de campanha: nomes padrão que vão no endereço do anúncio' },
  { tipo: 'texto-cortado', dentro: '.r2-ev', motivo: 'barra do calendário da frota: a largura da barra é a duração do evento; o texto inteiro está na dica e na ficha que abre ao tocar' },
  // ---- frente 206 (apareceu quando a data da simulação deixou a reserva com barra de um dia só)
  { tipo: 'texto-cortado', dentro: '.f174-bar', motivo: 'barra do mapa de reservas: a largura da barra é a duração da reserva; o texto inteiro está na dica e na ficha que abre ao tocar' },
];

/** Mensagens do console do navegador que não são defeito da tela. */
export const RUIDO_DE_CONSOLE = [
  /Failed to load resource: the server responded with a status of 40[134]/, // recusa esperada (sem permissão/sem cadastro): a tela trata; 5xx continua contando
];
