// Frente 209 — ENSAIO DA MIGRAÇÃO: gerador da BASE DE ORIGEM FICTÍCIA e GRANDE (docs/ENSAIO-MIGRACAO-209.md).
// Ferramenta de quem desenvolve: não roda no servidor, não entra em `npm test` nem na imagem.
//
// NADA AQUI É DADO REAL. CPFs/CNPJs são calculados (só o dígito verificador é válido), placas são inventadas, nomes são
// combinações de listas com o sufixo "Fictício/Fictícia". O LAYOUT TAMBÉM É INVENTADO: o formato real da exportação do
// LOCAVIA não está confirmado (P-23/P-04). Os títulos das colunas imitam um relatório de sistema antigo só para exercitar
// o mapeamento da tela — não são os títulos do LOCAVIA.
//
// O gerador é reproduzível (mesma semente → mesmos arquivos, byte a byte) e devolve, para cada linha, o que se ESPERA
// dela (importaria / recusada / duplicada) e os valores em centavos calculados AQUI, sem usar o importador — é a conta
// independente que o roteiro (scripts/ensaio-migracao.mjs) compara com o que o sistema fez.
import fs from 'node:fs';
import path from 'node:path';

// ------------------------------------------------------------------ sorteio reproduzível
export function semente(seed = 209) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (min, max) => min + Math.floor(rnd() * (max - min + 1));
  const um = (lista) => lista[Math.floor(rnd() * lista.length)];
  return { rnd, int, um };
}

// ------------------------------------------------------------------ documentos fictícios (só o dígito confere)
const dvCpf = (a) => { const s = a.reduce((t, d, i) => t + d * (a.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
export function cpfDe(n) {
  const b = String((n * 104729 + 7300111) % 1000000000).padStart(9, '0').split('').map(Number);
  const d1 = dvCpf(b); const d2 = dvCpf([...b, d1]);
  return [...b, d1, d2].join('');
}
const dvCnpj = (a) => { const p = a.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = a.reduce((t, d, i) => t + d * p[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
export function cnpjDe(n) {
  const b = `${String((n * 7919 + 41002003) % 100000000).padStart(8, '0')}0001`.split('').map(Number);
  const d1 = dvCnpj(b); const d2 = dvCnpj([...b, d1]);
  return [...b, d1, d2].join('');
}
const mascCpf = (d) => d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
const mascCnpj = (d) => d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
export const mascDoc = (d) => (d.length === 14 ? mascCnpj(d) : mascCpf(d));

// ------------------------------------------------------------------ datas e valores em vários formatos
const p2 = (n) => String(n).padStart(2, '0');
export const diaMais = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const serieExcel = (iso) => String(Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000) + 25569);
/** A mesma data escrita de 6 jeitos (o importador tem de ler todos). */
export function dataFmt(iso, jeito) {
  const [y, m, d] = iso.split('-');
  switch (jeito % 6) {
    case 0: return `${d}/${m}/${y}`;
    case 1: return iso;
    case 2: return `${d}/${m}/${y.slice(2)}`;
    case 3: return `${d}.${m}.${y}`;
    case 4: return `${d}/${m}/${y} 00:00`;
    default: return serieExcel(iso);
  }
}
/** O mesmo valor escrito de 5 jeitos (vírgula, milhar, R$, ponto decimal, inteiro). Nunca gera "1.500" (ambíguo). */
export function valorFmt(cents, jeito) {
  const inteiro = Math.floor(cents / 100); const c = p2(cents % 100);
  const milhar = String(inteiro).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  switch (jeito % 5) {
    case 0: return `${milhar},${c}`;
    case 1: return `R$ ${milhar},${c}`;
    case 2: return `${inteiro},${c}`;
    case 3: return `${inteiro}.${c}`;
    default: return cents % 100 === 0 && inteiro < 1000 ? String(inteiro) : `${inteiro},${c}`;
  }
}

// ------------------------------------------------------------------ CSV
const celula = (v, sep, sempre) => { const s = String(v ?? ''); return sempre || s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Monta o arquivo: `antes` = linhas soltas antes dos títulos (cabeçalho de relatório); linha `null` = linha em branco. */
export function csv({ titulos, linhas, sep = ';', codificacao = 'utf8', bom = false, aspas = false, antes = [], fimDeLinha = '\r\n' }) {
  const out = [...antes, titulos.map((t) => celula(t, sep, aspas)).join(sep)];
  for (const l of linhas) out.push(l == null ? '' : l.map((v) => celula(v, sep, aspas)).join(sep));
  const texto = out.join(fimDeLinha) + fimDeLinha;
  if (codificacao === 'latin1') return Buffer.from(texto, 'latin1');
  return Buffer.concat([bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(texto, 'utf8')]);
}

// ------------------------------------------------------------------ nomes fictícios (com acento, maiúsculas, espaços)
const PRENOMES = ['José', 'Antônio', 'João', 'Conceição', 'Luís', 'Íris', 'Ângela', 'Júlia', 'André', 'Cecília', 'Válter', 'Inês', 'Flávio', 'Lúcia', 'Sebastião', 'Mônica', 'Estêvão', 'Thaís', 'Órion', 'Úrsula'];
const SOBRENOMES = ['Araújo', 'Gonçalves', 'Simões', 'Brandão', 'Nóbrega', 'Assunção', 'Müller', "D'Ávila", 'Conceição', 'Magalhães', 'Guimarães', 'Leitão', 'Falcão', 'Córdova', 'Patrício', 'Antunes', 'Queirós', 'Sá', 'Bragança', 'Paixão'];
const RAMOS = ['Transportes', 'Agropecuária', 'Construções', 'Comércio de Peças', 'Engenharia', 'Mineração', 'Logística', 'Serviços Médicos', 'Indústria e Comércio', 'Silva; Souza & Cia'];
const RUAS = ['Rua das Mangueiras', 'Avenida São João', 'Travessa Açaí', 'Rua Coronel Fictício', 'Alameda dos Ipês', 'Rua 13 de Junho', 'Avenida Beira-Rio'];
const BAIRROS = ['Centro', 'Jardim Fictício', 'Coxipó', 'Santa Rosa', 'Boa Esperança'];
const CIDADES = [['Cuiabá', 'MT'], ['Várzea Grande', 'MT'], ['Rondonópolis', 'MT'], ['Sinop', 'MT'], ['Campo Grande', 'MS']];
const FONES = [
  (d, n) => `(${d}) 9${n.slice(0, 4)}-${n.slice(4)}`, (d, n) => `${d}9${n}`, (d, n) => `+55 ${d} 9${n.slice(0, 4)}-${n.slice(4)}`,
  (d, n) => `${d} 9${n.slice(0, 4)} ${n.slice(4)}`, (d, n) => `55${d}9${n}`, (d, n) => `(${d})9${n}`, (d, n) => `0${d} 9${n.slice(0, 4)}-${n.slice(4)}`.slice(1),
];
/** Como o telefone deve ficar guardado na SAL (só dígitos, com 55). */
export const foneEsperado = (ddd, n) => `55${ddd}9${n}`;

// =================================================================================================== A BASE DE ORIGEM
/**
 * Gera a base fictícia. `hoje` = dia da migração (AAAA-MM-DD). `cnpjs` = { a, b } CNPJs das duas empresas do grupo
 * cadastradas na SAL de ensaio. `n` reduz o tamanho (testes rápidos): { clientes, veiculos }.
 * Devolve { arquivos: [{ nome, entidade, buf, mapa, linhas: [{ n, esp, motivo, ... }] }], base: { clientes, carros… } }.
 */
export function gerarBase({ hoje, cnpjs, seed = 209, n = {} }) {
  const R = semente(seed);
  const NC = n.clientes ?? 3000; const NV = n.veiculos ?? 150;
  const fator = NC / 3000;
  const q = (x) => Math.max(1, Math.round(x * fator)); // cota proporcional ao tamanho

  // ------------------------------------------------------------ clientes (os "bons": 80% PF, 20% PJ)
  const clientes = [];
  for (let i = 1; i <= NC; i++) {
    const pj = i % 5 === 0;
    const doc = pj ? cnpjDe(i) : cpfDe(i);
    const [cidade, uf] = R.um(CIDADES);
    const ddd = uf === 'MS' ? '67' : R.um(['65', '66']);
    const fone = String(10000000 + ((i * 7717) % 89999999)).padStart(8, '0');
    const nomeBase = pj ? `${R.um(RAMOS)} Fictícia ${i} ${R.um(['Ltda', 'S/A', 'ME', 'EIRELI'])}` : `${R.um(PRENOMES)} ${R.um(SOBRENOMES)} ${R.um(SOBRENOMES)} Fictício ${i}`;
    const jeitoNome = i % 9;
    const nome = jeitoNome === 0 ? nomeBase.toUpperCase() : jeitoNome === 1 ? nomeBase.toLowerCase() : jeitoNome === 2 ? `  ${nomeBase.replace(' ', '  ')} ` : nomeBase;
    clientes.push({
      i, cod: `C${String(i).padStart(5, '0')}`, pj, doc, nome, nomeLimpo: nome.replace(/\s+/g, ' ').trim(),
      docEscrito: i % 3 === 0 ? doc : i % 3 === 1 ? mascDoc(doc) : (doc.startsWith('0') ? String(Number(doc)) : mascDoc(doc)), // 3º jeito: a planilha "comeu" o zero da frente
      email: i % 11 === 0 ? '' : `cliente${i}@ficticio.example`, ddd, fone, foneEscrito: i % 13 === 0 ? '' : FONES[i % FONES.length](ddd, fone),
      nasc: pj ? '' : `${1955 + (i % 45)}-${p2(1 + (i % 12))}-${p2(1 + (i % 28))}`,
      cep: i % 7 === 0 ? '' : `78${String(100000 + (i % 899999)).slice(0, 6)}`, rua: i % 17 === 0 ? '' : R.um(RUAS), numero: i % 10 === 0 ? '' : String(10 + (i % 990)), bairro: i % 6 === 0 ? '' : R.um(BAIRROS), cidade, uf,
      situacao: 'Aprovado', limite: i % 4 === 0 ? 100000 + (i % 40) * 25000 : null, ok: true, aviso: null,
    });
  }
  // situações de origem (a regra do dono: inadimplente chega bloqueado)
  const marca = (de, quantos, passo, fn) => { let k = 0; for (let i = de; i < clientes.length && k < quantos; i += passo) { if (clientes[i].situacao === 'Aprovado') { fn(clientes[i], k); k++; } } };
  marca(2, q(220), 13, (c, k) => { c.situacao = ['Em débito', 'EM DEBITO', 'Em Débito', 'em débito'][k % 4]; c.esperaSit = 'em_debito'; });
  marca(5, q(45), 61, (c) => { c.situacao = 'Bloqueado'; c.esperaSit = 'bloqueado'; });
  marca(7, q(12), 233, (c) => { c.situacao = 'Inadimplente'; c.esperaSit = null; c.aviso = 'situacao'; }); // palavra que o importador NÃO conhece
  marca(9, q(30), 97, (c) => { c.situacao = 'Ativo'; c.aviso = 'situacao'; });
  marca(11, q(20), 149, (c) => { c.situacao = 'Em curso'; c.esperaSit = 'em_curso'; });
  marca(4, q(60), 47, (c) => { c.situacao = ''; });

  // ---- linhas dos dois arquivos de clientes (bons + casos sujos)
  const metade = Math.round(NC * 0.53);
  const linhaCli = (c, extra = {}) => ({ ...c, ...extra });
  const sujos1 = []; const sujos2 = [];
  let sx = 0;
  const sujo = (lista, quantos, fn) => { for (let k = 0; k < quantos; k++) { sx++; const i = 90000 + sx; const base = { i, cod: `X${String(sx).padStart(5, '0')}`, pj: false, doc: cpfDe(i), nome: `Caso Sujo Fictício ${sx}`, email: `sujo${sx}@ficticio.example`, ddd: '65', fone: String(20000000 + sx).padStart(8, '0'), nasc: '1980-05-10', cep: '78000000', rua: 'Rua do Ensaio', numero: String(sx), bairro: 'Centro', cidade: 'Cuiabá', uf: 'MT', situacao: 'Aprovado', limite: null }; base.docEscrito = mascDoc(base.doc); base.foneEscrito = `(65) 9${base.fone.slice(0, 4)}-${base.fone.slice(4)}`; lista.push(fn(base, k)); } };
  const rec = (c, motivo, caso) => ({ ...c, esp: 'recusada', motivo, caso, ok: false });
  for (const lista of [sujos1, sujos2]) {
    sujo(lista, q(8), (c) => rec({ ...c, docEscrito: c.docEscrito.replace(/\d$/, (d) => String((Number(d) + 1) % 10)) }, /CPF\/CNPJ inválido/, 'CPF com dígito errado'));
    sujo(lista, q(4), (c) => rec({ ...c, docEscrito: '' }, /CPF\/CNPJ: obrigatório e vazio/, 'sem CPF/CNPJ'));
    sujo(lista, q(13), (c, k) => rec({ ...c, email: ['não tem', 'fulano@', 'fulano.ficticio.example', 'a@b'][k % 4] }, /e-mail inválido/, 'e-mail inválido'));
    sujo(lista, q(10), (c, k) => rec({ ...c, foneEscrito: ['3621-4455', 'ramal 12', '0800 123', '9999'][k % 4] }, /telefone inválido/, 'telefone inválido'));
    sujo(lista, q(3), (c) => rec({ ...c, uf: 'Mato Grosso' }, /UF inválida/, 'UF por extenso'));
    sujo(lista, q(2), (c) => rec({ ...c, nome: '' }, /Nome \/ razão social: obrigatório e vazio/, 'sem nome'));
    sujo(lista, q(3), (c) => rec({ ...c, limiteEscrito: '1.500' }, /valor ambíguo/, 'limite "1.500" (ambíguo)'));
  }
  sujo(sujos1, q(10), (c, k) => rec({ ...c, nascEscrito: ['00/00/0000', '31/02/1985', '1985', 'ontem'][k % 4] }, /Data de nascimento: data inválida/, 'data de nascimento inválida'));
  sujo(sujos1, q(3), (c) => rec({ ...c, pessoa: 'Jurídica' }, /tipo PJ com CPF/, 'PJ com CPF'));
  // repetidos DENTRO do arquivo (mesmo CPF, outra máscara e outro código): 2ª ocorrência é recusada
  const rep1 = []; for (let k = 0; k < q(12); k++) { const c = clientes[20 + k * 31]; if (c && c.i <= metade) rep1.push(rec({ ...c, cod: `R1${String(k).padStart(4, '0')}`, docEscrito: c.docEscrito === c.doc ? mascDoc(c.doc) : c.doc }, /repetida no arquivo/, 'repetido no arquivo (mesmo CPF/CNPJ, outra máscara)')); }
  const rep2 = []; for (let k = 0; k < q(8); k++) { const c = clientes[metade + 15 + k * 37]; if (c) rep2.push(rec({ ...c, docEscrito: c.docEscrito === c.doc ? mascDoc(c.doc) : c.doc }, /repetida no arquivo/, 'repetido no arquivo (mesmo código)')); }
  // repetidos ENTRE os arquivos: o arquivo 2 traz de novo clientes do arquivo 1 → duplicada
  const dup2 = []; for (let k = 0; k < q(30); k++) { const c = clientes[3 + k * 41]; if (c && c.i <= metade) dup2.push({ ...c, esp: 'duplicada', motivo: /já importado no lote|já existe na SAL/, caso: 'já veio no arquivo 1' }); }

  const bons1 = clientes.filter((c) => c.i <= metade).map((c) => linhaCli(c, { esp: 'importaria' }));
  const bons2 = clientes.filter((c) => c.i > metade).map((c) => linhaCli(c, { esp: 'importaria' }));
  const mistura = (bons, extras) => { const out = [...bons]; extras.forEach((x, k) => out.splice(Math.min(out.length, 7 + k * Math.max(1, Math.floor(bons.length / (extras.length + 1)))), 0, x)); return out; };
  const cli1 = mistura(bons1, [...sujos1, ...rep1]);
  const cli2 = mistura(bons2, [...sujos2, ...rep2, ...dup2]);
  // repetido tem de vir DEPOIS do original
  for (const lista of [cli1, cli2]) for (const r of lista.filter((x) => x.caso?.startsWith('repetido'))) { const io = lista.findIndex((x) => x.doc === r.doc && x.esp === 'importaria'); const ir = lista.indexOf(r); if (ir < io) { lista.splice(ir, 1); lista.splice(io, 0, r); } }

  const T1 = ['Código', 'Nome/Razão Social', 'CPF/CNPJ', 'Pessoa', 'E-mail', 'Celular', 'Dt. Nascimento', 'CEP', 'Endereço', 'Número', 'Bairro', 'Cidade', 'UF', 'Situação', 'Limite de Crédito', 'Observação', 'Vendedor'];
  const M1 = ['chave_origem', 'nome', 'cpf_cnpj', 'tipo', 'email', 'telefone', 'nascimento', 'cep', 'logradouro', 'numero', 'bairro', 'cidade', 'uf', 'situacao', 'limite_credito', 'observacoes', ''];
  const celCli1 = (c, k) => [c.cod, c.nome, c.docEscrito, c.pessoa ?? (c.pj ? 'Jurídica' : k % 4 === 0 ? '' : 'Física'), c.email, c.foneEscrito, c.nascEscrito ?? (c.nasc ? dataFmt(c.nasc, k) : ''), c.cep, c.rua, c.numero, c.bairro, c.cidade, c.uf, c.situacao,
    c.limiteEscrito ?? (c.limite != null ? valorFmt(c.limite, k) : ''), k % 50 === 0 ? 'Cliente antigo; prefere contato por "WhatsApp"' : '', `Vendedor ${1 + (k % 6)}`];
  // arquivo 2: outro "relatório" — vírgula, UTF-8 com BOM, menos colunas (faltam nascimento, bairro, pessoa, observação) e uma a mais
  const T2 = ['Código', 'Nome', 'CPF/CNPJ', 'E-mail', 'Telefone', 'CEP', 'Endereço', 'Número', 'Cidade', 'UF', 'Situação', 'Limite de Crédito', 'Dias de Tolerância'];
  const M2 = ['chave_origem', 'nome', 'cpf_cnpj', 'email', 'telefone', 'cep', 'logradouro', 'numero', 'cidade', 'uf', 'situacao', 'limite_credito', 'dias_tolerancia'];
  const celCli2 = (c, k) => { const l = [c.cod, c.nome, c.docEscrito, c.email, c.foneEscrito, c.cep, c.rua, c.numero, c.cidade, c.uf, c.situacao, c.limiteEscrito ?? (c.limite != null ? valorFmt(c.limite, k) : ''), k % 40 === 0 ? '5' : '']; return k % 25 === 3 && !l[10] && !l[11] && !l[12] ? l.slice(0, 10) : l; }; // linha "curta": faltam as últimas colunas

  const arquivos = [];
  const montar = (nome, entidade, titulos, mapa, lista, celulas, op = {}) => {
    const linhas = []; const meta = [];
    let n = (op.antes?.length || 0) + 1; // linha dos títulos
    lista.forEach((x, k) => {
      if (op.brancoACada && k > 0 && k % op.brancoACada === 0) { linhas.push(null); n++; }
      n++;
      linhas.push(celulas(x, k)); meta.push({ ...x, n });
    });
    arquivos.push({ nome, entidade, titulos, mapa, linhas: meta, buf: csv({ titulos, linhas, ...op }), formato: `${op.codificacao === 'latin1' ? 'Latin-1' : `UTF-8${op.bom ? ' com BOM' : ''}`}, separador "${op.sep || ';'}"${op.antes?.length ? `, ${op.antes.length} linha(s) de cabeçalho de relatório` : ''}${op.brancoACada ? ', linhas em branco no meio' : ''}` });
    return meta;
  };
  montar('01-clientes-parte1.csv', 'clientes', T1, M1, cli1, celCli1, { sep: ';', codificacao: 'latin1', brancoACada: 97, antes: ['Relatório de Clientes;Empresa Fictícia de Ensaio', `Emitido em;${dataFmt(hoje, 0)}`] });
  montar('02-clientes-parte2.csv', 'clientes', T2, M2, cli2, celCli2, { sep: ',', codificacao: 'utf8', bom: true, aspas: true, brancoACada: 211 });
  const cliOk = (doc) => clientes.some((c) => c.doc === doc);

  // ------------------------------------------------------------ veículos
  const MODELOS = [['Chevrolet', 'Onix', 'Popular', 7800000], ['Chevrolet', 'Onix Plus', 'Sedan médio', 9600000], ['Chevrolet', 'S10', 'Camionete 4x4', 24500000]];
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const carros = [];
  for (let i = 1; i <= NV; i++) {
    const l3 = `${letras[(i * 7) % 24]}${letras[(i * 11) % 24]}${letras[(i * 13) % 24]}`;
    const mercosul = i % 2 === 0;
    const placa = mercosul ? `${l3}${i % 10}${letras[(i * 5) % 24]}${p2(i % 100)}` : `${l3}${String(1000 + ((i * 37) % 9000))}`;
    const [marca, modelo, grupo, compra] = MODELOS[i % 3];
    carros.push({ i, placa, placaEscrita: i % 4 === 0 ? placa.toLowerCase() : !mercosul && i % 3 === 0 ? `${placa.slice(0, 3)}-${placa.slice(3)}` : placa, marca, modelo, grupo, ano: 2021 + (i % 5), km: 5000 + ((i * 2731) % 90000),
      chassi: `9BG${String(100000000000000 + i * 7001).slice(1)}`.slice(0, 17), renavam: String(10000000000 + i * 104723).slice(0, 11), compra: compra + (i % 7) * 50000, dataCompra: `${2021 + (i % 5)}-${p2(1 + (i % 12))}-15`, status: 'Disponível', esperaStatus: 'disponivel', ok: true });
  }
  const unicas = new Set(carros.map((c) => c.placa)); if (unicas.size !== carros.length) throw new Error('gerador: placa repetida');
  const NLOC = Math.round(NV * 0.3); const NMAN = Math.round(NV * 0.08); const NVEND = Math.round(NV * 0.07); const NINC = Math.min(3, Math.round(NV * 0.02));
  carros.slice(0, NLOC).forEach((c, k) => { c.status = ['Locado', 'Alugado', 'LOCADO', 'Em contrato'][k % 4]; c.esperaStatus = 'locado'; c.naRua = true; });
  carros.slice(NLOC, NLOC + NINC).forEach((c) => { c.status = 'Disponível'; c.esperaStatus = 'disponivel'; c.naRua = true; c.incoerente = true; }); // o cadastro diz "disponível", mas há contrato aberto
  carros.slice(NLOC + NINC, NLOC + NINC + NMAN).forEach((c, k) => { c.status = ['Em manutenção', 'Na oficina', 'Manutenção'][k % 3]; c.esperaStatus = 'manutencao'; });
  carros.slice(NLOC + NINC + NMAN, NLOC + NINC + NMAN + NVEND).forEach((c, k) => { c.status = 'Vendido'; c.esperaStatus = 'vendido'; c.dataVenda = `2026-${p2(1 + (k % 11))}-20`; c.valorVenda = Math.round(c.compra * 0.7); });
  carros.slice(NLOC + NINC + NMAN + NVEND).forEach((c, k) => { c.status = ['Disponível', 'Livre', '', 'No pátio', 'DISPONIVEL'][k % 5]; });
  const TV = ['Placa', 'Marca', 'Modelo', 'Ano Fab/Mod', 'Cor', 'Renavam', 'Chassi', 'Grupo', 'Filial', 'KM Atual', 'Status', 'Valor de Compra', 'Data de Compra', 'Data Venda', 'Valor Venda', 'Rastreador'];
  const MV = ['placa', 'marca', 'modelo', 'ano', 'cor', 'renavam', 'chassi', 'categoria', 'unidade', 'km', 'situacao', 'valor_compra', 'data_compra', 'data_venda', 'valor_venda', ''];
  const kmFmt = (km, k) => [String(km), String(km).replace(/\B(?=(\d{3})+(?!\d))/g, '.'), `${km}.0`, `${km},0`][k % 4];
  const celCar = (c, k) => [c.placaEscrita, c.marca, c.modelo, c.anoEscrito ?? `${c.ano - 1}/${c.ano}`, ['Branco', 'Prata', 'Preto'][k % 3], c.renavam, c.chassi, c.grupo, 'Matriz Cuiabá', c.kmEscrito ?? kmFmt(c.km, k), c.status, valorFmt(c.compra, k), dataFmt(c.dataCompra, k),
    c.dataVenda ? dataFmt(c.dataVenda, k) : '', c.valorVenda ? valorFmt(c.valorVenda, k) : '', k % 3 === 0 ? `RST-${1000 + k}` : ''];
  const carSujos = [
    rec({ ...carros[0], placa: 'ZZZ12345', placaEscrita: 'ZZZ12345', chassi: '9BGSUJO0000000001' }, /placa inválida/, 'placa inválida'),
    rec({ ...carros[1], placa: 'AB1234', placaEscrita: 'AB-1234', chassi: '9BGSUJO0000000002' }, /placa inválida/, 'placa inválida'),
    rec({ ...carros[2], placaEscrita: carros[2].placa.toLowerCase(), chassi: '9BGSUJO0000000003' }, /repetida no arquivo/, 'placa repetida'),
    rec({ ...carros[3], placa: 'SUJ0A01', placaEscrita: 'SUJ0A01' }, /chassi .* já está na placa/, 'chassi repetido em outra placa'),
    rec({ ...carros[4], placa: 'SUJ0A02', placaEscrita: 'SUJ0A02', chassi: '9BGSUJO0000000005', status: 'Sucata' }, /situação do carro não reconhecida/, 'situação desconhecida'),
    rec({ ...carros[5], placa: 'SUJ0A03', placaEscrita: 'SUJ0A03', chassi: '9BGSUJO0000000006', kmEscrito: 'abc' }, /Km atual: número inválido/, 'km inválido'),
  ].map((x) => ({ ...x, naRua: false }));
  const listaCar = [...carros.map((c) => ({ ...c, esp: 'importaria' })), ...carSujos];
  montar('03-veiculos.csv', 'veiculos', TV, MV, listaCar, celCar, { sep: ';', codificacao: 'latin1', brancoACada: 40 });
  const carOk = (placa) => carros.some((c) => c.placa === placa);

  // clientes "de fora": existem só nos arquivos financeiros (não vieram no cadastro) e os recusados no cadastro
  const recusados = [...sujos1, ...sujos2].filter((c) => /^\d{11}$/.test(c.doc) && c.docEscrito && c.caso !== 'CPF com dígito errado');
  const docRefer = (k, taxaRecusado = 150) => (k % taxaRecusado === 7 && recusados.length ? { doc: recusados[k % recusados.length].doc, ok: false } : { doc: clientes[(k * 131 + 3) % clientes.length].doc, ok: true });
  const cascata = /não existe na SAL \(importe os clientes antes\)/;

  // ------------------------------------------------------------ contratos RAC ABERTOS (carro na rua)
  const naRua = carros.filter((c) => c.naRua);
  const abertos = naRua.map((c, k) => { const cli = clientes[(k * 53 + 17) % clientes.length]; return { numero: `${22401 + k}/1`, doc: cli.doc, placa: c.placa, carro: c, retirada: diaMais(hoje, -(2 + (k % 9))), hora: `${p2(8 + (k % 9))}:${p2((k * 7) % 60)}`, prevista: diaMais(hoje, 1 + (k % 6)), kmSaida: c.km - 150 - k, valor: 45000 + k * 1300, esp: 'importaria' }; });
  const abSujos = abertos.length > 2 ? [
    rec({ ...abertos[0], numero: '22990/1' }, /já tem um uso em aberto/, 'a mesma placa em dois contratos abertos'),
    rec({ ...abertos[1], numero: '22991/1', placa: 'QQQ9Z99' }, /não existe na SAL \(importe os veículos antes\)/, 'placa que não veio no arquivo de veículos'),
    rec({ ...abertos[2] }, /repetida no arquivo/, 'número de contrato repetido'),
  ] : [];
  const TA = ['Contrato', 'CPF/CNPJ', 'Placa', 'Data Retirada', 'Hora Retirada', 'Prev. Devolução', 'KM Saída', 'Valor Previsto', 'Atendente'];
  const MA = ['numero', 'cpf_cnpj_cliente', 'placa', 'retirada', 'hora_retirada', 'devolucao_prevista', 'km_saida', 'valor_previsto', ''];
  montar('04-contratos-abertos.csv', 'rac_abertos', TA, MA, [...abertos, ...abSujos], (x, k) => [x.numero, k % 2 ? mascDoc(x.doc) : x.doc, x.placa, dataFmt(x.retirada, k), x.hora, dataFmt(x.prevista, k + 1), String(x.kmSaida), valorFmt(x.valor, k), `Atendente ${1 + (k % 4)}`], { sep: ';', codificacao: 'utf8' });

  // ------------------------------------------------------------ faturas EM ABERTO (uma linha por parcela)
  const emDebito = clientes.filter((c) => c.esperaSit === 'em_debito');
  const parcelas = []; let nfA = 5000; let nfB = 3000; // as faturas pagas (histórico) usam 1… em cada CNPJ
  const novaFatura = (cli, { vencida, parcelasN = 1, valor, recebido = 0, k }) => {
    const emB = k % 3 === 0; const numero = String(emB ? ++nfB : ++nfA);
    for (let p = 1; p <= parcelasN; p++) {
      const venc = vencida ? diaMais(hoje, -(10 + (k % 80)) + (p - 1) * 30) : diaMais(hoje, 3 + (k % 40) + (p - 1) * 30);
      parcelas.push({ numero, cnpj: emB ? cnpjs.b : cnpjs.a, emB, doc: cli.doc, cliOk: cli.ok !== false, emissao: diaMais(venc, -30 - (p - 1) * 30), parcela: p, total: parcelasN, venc, valor, recebido: p === 1 ? recebido : 0, esp: 'importaria' });
    }
  };
  emDebito.forEach((c, k) => novaFatura(c, { vencida: true, parcelasN: k % 5 === 0 ? 3 : 1, valor: 38000 + (k % 30) * 2750 + (k % 7) * 13, recebido: k % 8 === 0 ? 10000 : 0, k }));
  for (let k = 0; k < q(240); k++) { const c = clientes[(k * 29 + 6) % clientes.length]; if (c.esperaSit) continue; novaFatura(c, { vencida: false, parcelasN: k % 6 === 0 ? 2 : 1, valor: 52000 + (k % 45) * 1990 + (k % 3) * 7, k: k + 1000 }); }
  // vencida há 1 ou 2 dias (dentro da tolerância de 3 dias decidida pelo dono): NÃO deve bloquear
  const tolerancia = []; for (let k = 0; k < q(15); k++) { const c = clientes[(k * 211 + 40) % clientes.length]; if (c.esperaSit || parcelas.some((p) => p.doc === c.doc)) continue; const antes = parcelas.length; novaFatura(c, { vencida: false, valor: 61000 + k * 100, k: k + 5000 }); parcelas[antes].venc = diaMais(hoje, -(1 + (k % 2))); tolerancia.push(c.doc); }
  const parSujos = [];
  if (parcelas.length > 5) {
    parSujos.push(rec({ ...parcelas[0], numero: '99001', recebido: parcelas[0].valor }, /já recebida por inteiro/, 'parcela já recebida por inteiro'));
    parSujos.push(rec({ ...parcelas[1], numero: '99002', vencEscrito: '32/13/2026' }, /Vencimento da parcela: data inválida/, 'vencimento inválido'));
    parSujos.push(rec({ ...parcelas[2] }, /repetida no arquivo/, 'parcela repetida'));
    parSujos.push(rec({ ...parcelas[3], numero: '99003', cnpj: cnpjDe(987654), emB: false }, /não está cadastrado em Ajustes › Empresas/, 'CNPJ emitente que não é do grupo'));
    for (let k = 0; k < Math.min(q(6), recusados.length); k++) parSujos.push(rec({ ...parcelas[4], numero: String(99010 + k), doc: recusados[k].doc, cliOk: false, valor: 70000 + k * 1000, recebido: 0 }, cascata, 'cliente recusado no cadastro (cascata)'));
  }
  const TP = ['Fatura', 'CNPJ Emitente', 'CPF/CNPJ', 'Emissão', 'Parcela', 'Qtde Parcelas', 'Vencimento', 'Valor Parcela', 'Valor Recebido', 'Portador'];
  const MP = ['numero', 'cnpj_empresa', 'cpf_cnpj_cliente', 'emissao', 'parcela', 'total_parcelas', 'vencimento', 'valor', 'valor_recebido', ''];
  const listaPar = [...parcelas, ...parSujos];
  montar('05-faturas-em-aberto.csv', 'faturas_abertas', TP, MP, listaPar, (x, k) => [x.numero, k % 2 ? mascCnpj(x.cnpj) : x.cnpj, k % 3 ? mascDoc(x.doc) : x.doc, dataFmt(x.emissao, k), String(x.parcela), String(x.total), x.vencEscrito ?? dataFmt(x.venc, k + 2), valorFmt(x.valor, k), x.recebido ? valorFmt(x.recebido, k + 1) : '', 'Carteira'],
    { sep: ',', codificacao: 'utf8', bom: true, aspas: true, brancoACada: 150 });

  // ------------------------------------------------------------ contas a receber avulsas (abertas e pagas)
  const receber = [];
  for (let k = 0; k < q(400); k++) {
    const r = docRefer(k * 3 + 1);
    const paga = k % 4 === 3;
    const venc = paga ? diaMais(hoje, -(40 + (k % 200))) : diaMais(hoje, (k % 2 ? 5 + (k % 30) : -(4 + (k % 50))));
    const valor = 9000 + (k % 60) * 1550 + (k % 9);
    receber.push({ doc: r.doc, cliOk: r.ok, hist: ['Avaria — para-choque', 'Multa de trânsito repassada', 'Diária extra', 'Combustível na devolução', 'Franquia de sinistro'][k % 5], valor, venc, paga, sit: paga ? ['Pago', 'Liquidado', 'Quitado', 'Baixado'][k % 4] : ['Em aberto', 'A receber', 'Vencido', 'Pendente', 'Não pago', ''][k % 6],
      dataPg: paga ? diaMais(venc, k % 5) : '', docRef: `TIT-${String(70000 + k)}`, esp: r.ok ? 'importaria' : 'recusada', motivo: r.ok ? null : cascata, caso: r.ok ? null : 'cliente recusado no cadastro (cascata)' });
  }
  const recSujos = receber.length > 8 ? [
    rec({ ...receber.find((x) => x.paga && x.cliOk), docRef: 'TIT-SUJO1', dataPg: '' }, /título pago sem data de pagamento/, 'pago sem data de pagamento'),
    rec({ ...receber.find((x) => !x.paga && x.cliOk), docRef: 'TIT-SUJO2', valorEscrito: 'abc' }, /Valor: valor inválido/, 'valor inválido'),
    rec({ ...receber.find((x) => !x.paga && x.cliOk), docRef: 'TIT-SUJO3', valorEscrito: '2.300' }, /valor ambíguo/, 'valor "2.300" (ambíguo)'),
    rec({ ...receber.find((x) => !x.paga && x.cliOk) }, /repetida no arquivo/, 'título repetido'),
    rec({ ...receber.find((x) => !x.paga && x.cliOk), docRef: 'TIT-SUJO4', doc: cpfDe(777001), cliOk: false }, cascata, 'cliente que não está no cadastro'),
  ] : [];
  const TR = ['CPF/CNPJ', 'Histórico', 'Valor', 'Vencimento', 'Situação', 'Dt. Baixa', 'Documento'];
  const MR = ['cpf_cnpj_cliente', 'descricao', 'valor', 'vencimento', 'situacao', 'data_pagamento', 'referencia'];
  const listaRec = [...receber, ...recSujos];
  montar('06-contas-a-receber.csv', 'contas_receber', TR, MR, listaRec, (x, k) => [k % 2 ? x.doc : mascDoc(x.doc), x.hist, x.valorEscrito ?? valorFmt(x.valor, k), dataFmt(x.venc, k), x.sit, x.dataPg ? dataFmt(x.dataPg, k + 1) : '', x.docRef], { sep: ';', codificacao: 'latin1' });

  // ------------------------------------------------------------ contas a pagar
  const pagar = [];
  for (let k = 0; k < q(120); k++) { const paga = k % 3 === 0; const venc = diaMais(hoje, paga ? -(20 + k) : (k % 2 ? 7 + k % 40 : -(2 + k % 20))); pagar.push({ doc: cnpjDe(5000 + (k % 25)), nome: `Fornecedor Fictício ${1 + (k % 25)} Ltda`, hist: ['Peças', 'Oficina — funilaria', 'Combustível', 'Seguro da frota', 'Aluguel do pátio'][k % 5], valor: 15000 + k * 870, venc, paga, sit: paga ? 'Pago' : ['A pagar', 'Em aberto', 'Vencido'][k % 3], dataPg: paga ? venc : '', docRef: `NF ${3000 + k}`, esp: 'importaria' }); }
  const TG = ['CNPJ Fornecedor', 'Fornecedor', 'Histórico', 'Valor', 'Vencimento', 'Situação', 'Dt. Pagamento', 'Documento'];
  const MG = ['cpf_cnpj', 'nome', 'descricao', 'valor', 'vencimento', 'situacao', 'data_pagamento', 'referencia'];
  montar('07-contas-a-pagar.csv', 'contas_pagar', TG, MG, pagar, (x, k) => [mascCnpj(x.doc), x.nome, x.hist, valorFmt(x.valor, k), dataFmt(x.venc, k), x.sit, x.dataPg ? dataFmt(x.dataPg, k) : '', x.docRef], { sep: ';', codificacao: 'utf8' });

  // ------------------------------------------------------------ multas
  const multas = [];
  for (let k = 0; k < q(220); k++) { const c = carros[(k * 17 + 2) % carros.length]; const r = k % 4 === 0 ? docRefer(k) : null; const ok = !r || r.ok;
    multas.push({ placa: c.placa, data: diaMais(hoje, -(15 + (k * 3) % 500)), hora: `${p2(6 + (k % 15))}:${p2((k * 11) % 60)}`, ait: `AIT-F${String(100000 + k)}`, orgao: ['DETRAN-MT', 'SEMOB Cuiabá', 'PRF', 'DNIT'][k % 4], valor: [19523, 13016, 29347, 8838][k % 4], venc: diaMais(hoje, 20 - (k % 60)),
      sit: ['Paga', 'A pagar', 'Em recurso', 'Indicada', 'Recebida', 'Transferida', ''][k % 7], doc: r?.doc || '', esp: ok ? 'importaria' : 'recusada', motivo: ok ? null : cascata, caso: ok ? null : 'cliente recusado no cadastro (cascata)' }); }
  const mulSujos = multas.length > 4 ? [
    rec({ ...multas[1], doc: '' }, /repetida no arquivo/, 'mesmo AIT duas vezes'),
    rec({ ...multas[2], ait: 'AIT-SUJO1', placa: 'QQQ9Z98', doc: '' }, /não existe na SAL \(importe os veículos antes\)/, 'placa que não veio no arquivo de veículos'),
    rec({ ...multas[3], ait: 'AIT-SUJO2', dataEscrita: '15/15/2026', doc: '' }, /Data da infração: data inválida/, 'data inválida'),
  ] : [];
  const TM = ['Placa', 'Data Infração', 'Hora', 'AIT', 'Órgão', 'Infração', 'Valor', 'Vencimento', 'Situação', 'CPF/CNPJ Cliente'];
  const MM = ['placa', 'data_infracao', 'hora', 'ait', 'orgao', 'descricao', 'valor', 'vencimento', 'situacao', 'cpf_cnpj_cliente'];
  montar('08-multas.csv', 'multas', TM, MM, [...multas, ...mulSujos], (x, k) => [k % 2 ? x.placa.toLowerCase() : x.placa, x.dataEscrita ?? dataFmt(x.data, k), x.hora, x.ait, x.orgao, 'Transitar em velocidade superior à máxima', valorFmt(x.valor, k), dataFmt(x.venc, k), x.sit, x.doc ? mascDoc(x.doc) : ''], { sep: ';', codificacao: 'latin1' });

  // ------------------------------------------------------------ manutenções
  const manut = [];
  for (let k = 0; k < q(300); k++) { const c = carros[(k * 19 + 5) % carros.length]; manut.push({ placa: c.placa, data: diaMais(hoje, -(5 + (k * 2) % 600)), tipo: ['Revisão', 'Troca de óleo', 'Pneus', 'Funilaria', 'Corretiva', 'Elétrica'][k % 6], sit: ['Feita', 'Concluída', 'Realizada', ''][k % 4], km: Math.max(100, c.km - 300 - k * 13), valor: 12000 + (k % 50) * 950 + k, oficina: `Oficina Fictícia ${1 + (k % 8)}`, esp: 'importaria' }); }
  const TMn = ['Placa', 'Data', 'Tipo', 'Situação', 'KM', 'Descrição', 'Valor', 'Oficina'];
  const MMn = ['placa', 'data', 'tipo', 'situacao', 'km', 'descricao', 'custo', 'fornecedor'];
  montar('09-manutencoes.csv', 'manutencoes', TMn, MMn, manut, (x, k) => [x.placa, dataFmt(x.data, k), x.tipo, x.sit, kmFmt(x.km, k), `${x.tipo} — serviço nº ${k + 1}`, valorFmt(x.valor, k), x.oficina], { sep: ',', codificacao: 'utf8', aspas: true });

  // ------------------------------------------------------------ histórico: contratos encerrados, faturas pagas, recibos
  const historico = [];
  for (let k = 0; k < q(2400); k++) { const r = docRefer(k, 300); const c = carros[(k * 23 + 1) % carros.length]; const ini = diaMais(hoje, -(40 + (k * 5) % 700)); const dias = 1 + (k % 14);
    historico.push({ numero: `${20001 + k}/1`, sit: ['Encerrado', 'Fechado', 'Finalizado', 'Devolvido', 'Cancelado'][k % 5], doc: r.doc, placa: c.placa, ini, fim: diaMais(ini, dias), valor: dias * (12000 + (k % 20) * 500), emB: k % 3 === 0, esp: r.ok ? 'importaria' : 'recusada', motivo: r.ok ? null : cascata, caso: r.ok ? null : 'cliente recusado no cadastro (cascata)' }); }
  const hisBom = () => historico.find((x) => x.esp === 'importaria');
  const hisSujos = historico.length > 6 ? [
    rec({ ...hisBom(), numero: '29001/1', fimEscrito: dataFmt(diaMais(hisBom().ini, -3), 0) }, /data de fim antes da data de início/, 'devolução antes da retirada'),
    rec({ ...hisBom(), numero: '29002/1', sit: 'Em análise' }, /situação do contrato não reconhecida/, 'situação desconhecida'),
    rec({ ...hisBom(), numero: '29003/1', valorEscrito: '2.300' }, /valor ambíguo/, 'valor "2.300" (ambíguo)'),
    rec({ ...hisBom() }, /repetida no arquivo/, 'número de contrato repetido'),
    { ...abertos[0], sit: 'Aberto', ini: abertos[0]?.retirada, fim: abertos[0]?.prevista, emB: false, esp: 'duplicada', motivo: /já importado no lote|já existe na SAL/, caso: 'contrato que já entrou como "aberto"' },
  ].filter((x) => x.numero) : [];
  const TH = ['Nº Contrato', 'Situação', 'CPF/CNPJ Cliente', 'Placa', 'Retirada', 'Devolução', 'Valor Total', 'CNPJ Empresa'];
  const MH = ['numero', 'situacao', 'cpf_cnpj_cliente', 'placa', 'data_inicio', 'data_fim', 'valor_total', 'cnpj_empresa'];
  montar('10-contratos-encerrados.csv', 'contratos', TH, MH, [...historico, ...hisSujos], (x, k) => [x.numero, x.sit, k % 2 ? mascDoc(x.doc) : x.doc, x.placa, dataFmt(x.ini, k), x.fimEscrito ?? dataFmt(x.fim, k + 3), x.valorEscrito ?? valorFmt(x.valor, k), x.emB ? cnpjs.b : mascCnpj(cnpjs.a)], { sep: ';', codificacao: 'latin1', brancoACada: 500 });

  const fatHist = []; let hA = 0; let hB = 0;
  for (let k = 0; k < q(2400); k++) { const r = docRefer(k + 5, 400); const emB = k % 3 === 0; const numero = String(emB ? ++hB : ++hA); const emis = diaMais(hoje, -(35 + (k * 3) % 690)); const cancel = k % 40 === 39;
    fatHist.push({ numero, emB, cnpj: emB ? cnpjs.b : cnpjs.a, doc: r.doc, emis, venc: diaMais(emis, 10), valor: 25000 + (k % 80) * 1210 + (k % 11), sit: cancel ? 'Cancelada' : ['Paga', 'Quitada', 'Liquidada', 'Recebida'][k % 4], dataPg: cancel ? '' : diaMais(emis, 8 + (k % 9)), contrato: `${20001 + k}/1`, esp: r.ok ? 'importaria' : 'recusada', motivo: r.ok ? null : cascata, caso: r.ok ? null : 'cliente recusado no cadastro (cascata)' }); }
  const fhBom = () => fatHist.find((x) => x.esp === 'importaria' && x.sit !== 'Cancelada');
  const fhSujos = fatHist.length > 6 ? [
    rec({ ...fhBom(), numero: '88001', dataPg: '' }, /fatura paga sem data de pagamento/, 'paga sem data de pagamento'),
    rec({ ...fhBom(), numero: '88002', cnpj: cnpjDe(987655) }, /não está cadastrado em Ajustes › Empresas/, 'CNPJ emitente que não é do grupo'),
    { ...fhBom(), numero: parcelas[0]?.numero, emB: parcelas[0]?.emB, cnpj: parcelas[0]?.cnpj, esp: 'duplicada', motivo: /já importado no lote|já existe na SAL/, caso: 'fatura que já entrou como "em aberto"' },
  ].filter((x) => x.numero) : [];
  const TF = ['Nº Fatura', 'CNPJ Emitente', 'CPF/CNPJ', 'Emissão', 'Vencimento', 'Valor', 'Situação', 'Dt. Pagamento', 'Contrato'];
  const MF = ['numero', 'cnpj_empresa', 'cpf_cnpj_cliente', 'data_emissao', 'vencimento', 'valor', 'situacao', 'data_pagamento', 'numero_contrato'];
  montar('11-faturas-pagas.csv', 'faturas', TF, MF, [...fatHist, ...fhSujos], (x, k) => [x.numero, k % 2 ? x.cnpj : mascCnpj(x.cnpj), mascDoc(x.doc), dataFmt(x.emis, k), dataFmt(x.venc, k + 1), valorFmt(x.valor, k), x.sit, x.dataPg ? dataFmt(x.dataPg, k + 2) : '', x.contrato], { sep: ';', codificacao: 'utf8', bom: true });

  const recibos = [];
  for (let k = 0; k < q(500); k++) { const f = fatHist[(k * 4) % fatHist.length]; recibos.push({ numero: String(1 + k), cnpj: cnpjs.a, doc: f.doc, pagador: clientes.find((c) => c.doc === f.doc)?.nomeLimpo || 'Pagador Fictício', data: f.dataPg || f.venc, valor: f.valor, fatura: f.numero, forma: ['Pix', 'Cartão', 'Boleto', 'Dinheiro'][k % 4], esp: 'importaria' }); }
  const TRc = ['Nº Recibo', 'CNPJ Emitente', 'CPF/CNPJ', 'Pagador', 'Data', 'Valor', 'Fatura', 'Forma'];
  const MRc = ['numero', 'cnpj_empresa', 'cpf_cnpj_cliente', 'nome_pagador', 'data_pagamento', 'valor', 'numero_fatura', 'forma'];
  montar('12-recibos.csv', 'recibos', TRc, MRc, recibos, (x, k) => [x.numero, mascCnpj(x.cnpj), mascDoc(x.doc), x.pagador, dataFmt(x.data, k), valorFmt(x.valor, k), x.fatura, x.forma], { sep: ';', codificacao: 'latin1' });

  return { arquivos, base: { clientes, carros, abertos, parcelas, receber, pagar, multas, manut, historico, fatHist, recibos, emDebito, tolerancia, recusados, cliOk, carOk } };
}

/** Grava os arquivos numa pasta (para abrir no Excel ou subir pela tela). */
export function gravar(pasta, arquivos) {
  fs.mkdirSync(pasta, { recursive: true });
  for (const a of arquivos) fs.writeFileSync(path.join(pasta, a.nome), a.buf);
}
