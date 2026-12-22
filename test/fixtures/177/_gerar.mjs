// Frente 177 — gerador do conjunto FICTÍCIO do ensaio geral da migração do LOCAVIA.
// Rodar (na raiz do repositório):  node test/fixtures/177/_gerar.mjs
// Gera os arquivos desta pasta (CSV/XLSX/ZIP) e o mapa.json. Nenhum dado é real: nomes inventados com a palavra
// "Fictício/Teste", CPFs/CNPJs calculados a partir de bases 177… (válidos só no dígito), placas TST…77.
//
// Layout: o PROVÁVEL (um arquivo por entidade, primeira linha com os títulos) — o formato real da exportação da
// InfoSistemas continua NÃO CONFIRMADO. Os títulos imitam nomes de tela do LOCAVIA; o mapa.json diz qual campo da SAL
// recebe cada título (título fora do mapa = coluna sem par, que precisa ficar guardada em migr_raw).
//
// Convenções lidas pelo teste (test/177-ensaio-migracao.test.js):
//  - coluna "Caso de teste": texto livre; se começa com "RECUSAR" a linha TEM de ser recusada pelo importador;
//    se começa com "DUPLICADA" a linha TEM de sair como duplicada (já existe na SAL);
//  - {{D+N}} / {{D-N}}: data relativa ao dia em que o teste roda (dd/mm/aaaa); {{D+N:iso}} = aaaa-mm-dd.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { writeXlsx } from '../../../src/core/xlsx.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));

export function cpf(n) {
  const d = String(n).padStart(9, '0').split('').map(Number);
  for (const len of [9, 10]) { let s = 0; for (let i = 0; i < len; i++) s += d[i] * (len + 1 - i); const r = (s * 10) % 11; d.push(r === 10 ? 0 : r); }
  return d.join('');
}
export function cnpj(n) {
  const d = `${String(n).padStart(8, '0')}0001`.split('').map(Number);
  for (const w of [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]]) { const s = d.reduce((a, x, i) => a + x * w[i], 0); const r = s % 11; d.push(r < 2 ? 0 : 11 - r); }
  return d.join('');
}
const fCpf = (c) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
const fCnpj = (c) => `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;

// ---- pessoas e empresas fictícias
export const DOC = {
  salMatriz: cnpj(17700001), salFilial: cnpj(17700002),
  jose: cpf(177000001), maria: cpf(17700002), // maria começa com 0: a planilha "perde" o zero da frente
  transportes: cnpj(17700011), agro: cnpj(17700012),
  devedor: cpf(177000005), vazio: cpf(177000006), aspas: cpf(177000009), rac2: cpf(177000010), chaveRep: cpf(177000013), ambiguo: cpf(177000014),
  cond1: cpf(177000021), cond2: cpf(177000022), cond3: cpf(177000023),
  banco: cnpj(17700031), oficina: cnpj(17700032), autopecas: cnpj(17700033), seguradora: cnpj(17700034), comprador: cpf(177000041), inexistente: cpf(177000099),
};

const q = (v) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => rows.map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
const files = [];
/** arquivo: nome; entidade; rows[0] = títulos; mapa: título → campo; soma: título da coluna de valor conferida em centavos. */
function arquivo(nome, entidade, rows, mapa, { soma = null, latin1 = false, xlsx = false, pre = null } = {}) {
  const w = rows[0].length;
  for (const r of rows) if (r.length !== w) throw new Error(`${nome}: linha com ${r.length} colunas (esperado ${w}): ${r.join('|')}`);
  for (const k of Object.keys(mapa)) if (!rows[0].includes(k)) throw new Error(`${nome}: mapa cita o título "${k}" que não existe`);
  let buf;
  if (xlsx) buf = writeXlsx(rows, 'Plan1');
  else { const text = (pre ? `${pre}\r\n` : '') + csv(rows); buf = latin1 ? Buffer.from(text, 'latin1') : Buffer.from(text, 'utf8'); }
  fs.writeFileSync(path.join(DIR, nome), buf);
  files.push({ arquivo: nome, entidade, codificacao: xlsx ? 'xlsx' : latin1 ? 'latin1' : 'utf8', linhas_antes_do_titulo: pre ? pre.split('\r\n').length : 0, soma, mapa });
}
const serial = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000) + 25569; // número de série do Excel

// ============================================================ 01 clientes (Latin-1, como o Windows exporta)
arquivo('01-clientes.csv', 'clientes', [
  ['Código', 'Razão Social / Nome', 'CPF/CNPJ', 'Tipo Pessoa', 'Nome Fantasia', 'E-mail', 'Telefone', 'Dt. Nascimento', 'RG', 'Órgão Emissor', 'CNH', 'Categoria CNH', 'Validade CNH', 'CEP', 'Endereço', 'Número', 'Complemento', 'Bairro', 'Cidade', 'UF', 'Situação', 'Limite de Crédito', 'Grupo Econômico', 'Inscrição Estadual', 'Observação', 'Cód. Vendedor', 'Data Cadastro', 'Caso de teste'],
  ['CLI-0001', 'José da Conceição Araújo Fictício', fCpf(DOC.jose), 'Física', '', 'jose.ficticio@exemplo.test', '(65) 99999-0001', '05/03/1985', '1234567-8', 'SSP/MT', '01234567890', 'ab', '10/05/2029', '78000-000', 'Av. Fictícia do Ipê', '1.250', 'Bloco B, apto 12', 'Jardim Teste', 'Cuiabá', 'mt', 'Aprovado', '5.000,00', '', '', 'Cliente antigo; prefere contato à tarde', 'V07', '12/01/2019', 'acentos, CPF com pontuação, UF minúscula'],
  ['CLI-0002', 'Maria Aparecida Fictícia de Souza', String(Number(DOC.maria)), 'F', '', '', '65999990002', '1990-07-21', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'CPF sem o zero da frente, data ISO, quase tudo vazio'],
  ['CLI-0003', 'Transportes Fictícios do Cerrado Ltda', fCnpj(DOC.transportes), 'Jurídica', 'TransFictícia', 'financeiro@transficticia.test', '6533330003', '', '', '', '', '', '', '78110-000', 'Rod. BR-000, km 12', 's/n', '', 'Distrito Industrial', 'Várzea Grande', 'MT', 'Aprovado', '150.000,00', 'Grupo Teste', '13.000.000-1', '', 'V02', '03/08/2020', 'PJ com grupo econômico (cliente do master 501)'],
  ['CLI-0004', 'Agropecuária Teste S/A', DOC.agro, '', 'Agro Teste', 'contato@agroteste.test', '(65) 3333-0004', '', '', '', '', '', '', '78890-000', 'Estrada Fictícia', '', '', 'Zona Rural', 'Sorriso', 'MT', '', '80000', '', '', '', 'V02', '', 'PJ sem tipo (deduz pelo CNPJ), valor sem vírgula (cliente do master 502)'],
  ['CLI-0005', 'Devedor Fictício da Silva', fCpf(DOC.devedor), 'Física', '', 'devedor@exemplo.test', '65 99999-0005', '12/12/1979', '', '', '', '', '', '', 'Rua do Teste', '45', '', 'Centro', 'Cuiabá', 'MT', 'Em débito', '0,00', '', '', 'Títulos vencidos desde outubro', 'V07', '', 'cliente inadimplente (situação Em débito + faturas vencidas)'],
  ['CLI-0006', 'Cliente Só Com Nome Fictício', DOC.vazio, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'só os obrigatórios'],
  ['CLI-0007', 'JOSE DA CONCEICAO ARAUJO FICTICIO', DOC.jose, 'Física', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'RECUSAR: mesmo CPF da linha 2 com outro código (duplicado no arquivo)'],
  ['CLI-0008', 'CPF Inválido Fictício', '111.111.111-11', 'Física', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'RECUSAR: CPF com dígito inválido'],
  ['CLI-0009', 'Antônia "Tonha" Fictícia', fCpf(DOC.aspas), 'Física', '', 'tonha@exemplo.test', '', '01.02.1988', '', '', '', '', '', '', '', '', '', '', 'Cuiabá', 'MT', '', '1.500,00', '', '', 'Linha 1 da observação; com ponto e vírgula\nLinha 2 da observação', '', '', 'aspas, ponto e vírgula e quebra de linha dentro do campo; data com pontos'],
  ['CLI-0010', 'Segundo Locatário Fictício', DOC.rac2, 'Física', '', '', '65999990010', '15/08/92', '', '', '09876543210', 'B', '2028-01-31', '', '', '', '', '', 'Cuiabá', 'MT', 'Aprovado', '', '', '', '', '', '', 'data com ano de 2 dígitos (cliente do RAC 9002)'],
  ['CLI-0011', 'Limite Ambíguo Fictício', DOC.ambiguo, 'Física', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '1.500', '', '', '', '', '', 'RECUSAR: limite "1.500" é ambíguo (R$ 1.500,00 ou R$ 1,50?) — dinheiro não se adivinha'],
  ['CLI-0001', 'Chave Repetida Fictícia', DOC.chaveRep, 'Física', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'RECUSAR: mesmo código CLI-0001 (chave de origem repetida) com outro CPF'],
], { 'Código': 'chave_origem', 'Razão Social / Nome': 'nome', 'CPF/CNPJ': 'cpf_cnpj', 'Tipo Pessoa': 'tipo', 'Nome Fantasia': 'nome_fantasia', 'E-mail': 'email', 'Telefone': 'telefone', 'Dt. Nascimento': 'nascimento',
  'RG': 'rg', 'Órgão Emissor': 'rg_orgao', 'CNH': 'cnh_numero', 'Categoria CNH': 'cnh_categoria', 'Validade CNH': 'cnh_validade', 'CEP': 'cep', 'Endereço': 'logradouro', 'Número': 'numero', 'Complemento': 'complemento',
  'Bairro': 'bairro', 'Cidade': 'cidade', 'UF': 'uf', 'Situação': 'situacao', 'Limite de Crédito': 'limite_credito', 'Grupo Econômico': 'grupo_economico', 'Inscrição Estadual': 'inscricao_estadual', 'Observação': 'observacoes' },
{ latin1: true });

// ============================================================ 02–04 condutores, endereços, contatos, crédito
arquivo('02-condutores.csv', 'condutores', [
  ['Nome do Condutor', 'CPF', 'CPF/CNPJ Cliente', 'Nº CNH', 'Categoria', 'Validade CNH', 'UF CNH', '1ª Habilitação', 'Celular', 'Nome da Mãe', 'Ativo', 'Caso de teste'],
  ['Motorista Um Fictício', fCpf(DOC.cond1), fCnpj(DOC.transportes), '11122233344', 'D', '2027-05-10', 'MT', '10/05/2007', '(65) 99999-0021', 'Mãe Fictícia Um', 'Sim', 'condutor de cliente PJ, data ISO'],
  ['Motorista Dois Fictício', DOC.cond2, fCnpj(DOC.transportes), '55566677788', 'B', '10/05/27', 'MT', '', '', '', 'S', 'ano com 2 dígitos'],
  ['Motorista Sem CPF Fictício', '', DOC.agro, '', '', '', '', '', '', '', '', 'sem CPF: chave = cliente + nome'],
  ['José da Conceição Araújo Fictício', fCpf(DOC.jose), fCpf(DOC.jose), '01234567890', 'AB', '10.05.2029', 'MT', '', '', '', 'Sim', 'o próprio cliente PF como condutor, data com pontos'],
  ['Condutor Data Impossível Fictício', DOC.cond3, DOC.agro, '', 'B', '31/02/2027', '', '', '', '', '', 'RECUSAR: validade 31/02 não existe'],
], { 'Nome do Condutor': 'nome', 'CPF': 'cpf', 'CPF/CNPJ Cliente': 'cpf_cnpj_cliente', 'Nº CNH': 'cnh', 'Categoria': 'cnh_categoria', 'Validade CNH': 'cnh_validade', 'UF CNH': 'cnh_uf', '1ª Habilitação': 'cnh_primeira',
  'Celular': 'telefone', 'Nome da Mãe': 'mae', 'Ativo': 'ativo' });

arquivo('03-enderecos.csv', 'enderecos', [
  ['CPF/CNPJ Cliente', 'CPF Condutor', 'Tipo', 'CEP', 'Logradouro', 'Número', 'Complemento', 'Bairro', 'Município', 'UF', 'Principal', 'Ponto de referência', 'Caso de teste'],
  [fCnpj(DOC.transportes), '', 'Cobrança', '78.110-000', 'Rua da Cobrança Fictícia', '900', 'Sala 3', 'Centro', 'Várzea Grande', 'MT', 'Sim', 'ao lado do posto', 'endereço de cobrança da PJ'],
  [fCnpj(DOC.transportes), '', 'Entrega', '78000000', 'Pátio Fictício', '', '', '', 'Cuiabá', 'MT', 'Não', '', 'segundo endereço do mesmo cliente'],
  ['', fCpf(DOC.cond1), 'Residencial', '', 'Travessa Ação e Reação', '7', '', 'São João', 'Cuiabá', 'MT', '', '', 'endereço de condutor, acentos'],
  [DOC.jose, '', '', '78000-000', '', '10', '', '', 'Cuiabá', 'MT', '', '', 'RECUSAR: logradouro vazio'],
], { 'CPF/CNPJ Cliente': 'cpf_cnpj_cliente', 'CPF Condutor': 'cpf_condutor', 'Tipo': 'tipo', 'CEP': 'cep', 'Logradouro': 'logradouro', 'Número': 'numero', 'Complemento': 'complemento', 'Bairro': 'bairro', 'Município': 'cidade', 'UF': 'uf', 'Principal': 'principal' });

arquivo('04-contatos.csv', 'contatos', [
  ['CPF/CNPJ Cliente', 'Nome do Contato', 'Cargo', 'Telefone', 'E-mail', 'Principal', 'Aniversário', 'Caso de teste'],
  [fCnpj(DOC.transportes), 'Financeiro Fictício', 'Contas a pagar', '(65) 3333-0003', 'financeiro@transficticia.test', 'Sim', '12/03', 'contato principal'],
  [fCnpj(DOC.transportes), 'Gestor de Frota Fictício', 'Gestor de frota', '65999990031', '', 'Não', '', 'segundo contato'],
  [DOC.agro, 'Compras Fictício', '', '', 'compras@agroteste.test', '', '', 'só e-mail'],
  [DOC.agro, 'Contato E-mail Errado', '', '', 'sem-arroba.test', '', '', 'RECUSAR: e-mail inválido'],
], { 'CPF/CNPJ Cliente': 'cpf_cnpj_cliente', 'Nome do Contato': 'nome', 'Cargo': 'cargo', 'Telefone': 'telefone', 'E-mail': 'email', 'Principal': 'principal' });

arquivo('05-analises-credito.csv', 'analises_credito', [
  ['CPF/CNPJ', 'Data da Análise', 'Parecer', 'Limite Aprovado', 'Validade', 'Consulta', 'Analista', 'Score', 'Caso de teste'],
  [fCnpj(DOC.transportes), '03/08/2020', 'Aprovado', '150.000,00', '03/08/2027', 'Serasa', 'Analista Fictício', '812', 'aprovado'],
  [fCpf(DOC.devedor), '2026-11-05', 'Reprovado', '', '', 'SPC', 'Analista Fictício', '233', 'reprovado, sem limite'],
  [fCpf(DOC.jose), '05/03/2024', 'Talvez', '5.000,00', '', '', '', '', 'RECUSAR: parecer não reconhecido'],
], { 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Data da Análise': 'data', 'Parecer': 'resultado', 'Limite Aprovado': 'limite', 'Validade': 'validade', 'Consulta': 'fonte', 'Analista': 'analista' }, { soma: 'Limite Aprovado' });

// ============================================================ 06 veículos (todos os campos, vendido, duplicado, placa inválida)
const V = (placa, marca, modelo, versao, ano, cor, renavam, chassi, grupo, filial, km, situacao, comb, compra, dtCompra, ipva, tanque, fipe, dtVenda, vlVenda, prop, credor, mva, opc, caso) =>
  [placa, marca, modelo, versao, ano, cor, renavam, chassi, grupo, filial, km, situacao, comb, compra, dtCompra, ipva, tanque, fipe, dtVenda, vlVenda, prop, credor, mva, opc, caso];
arquivo('06-veiculos.csv', 'veiculos', [
  ['Placa', 'Marca', 'Modelo', 'Versão', 'Ano Fab/Mod', 'Cor', 'Renavam', 'Chassi', 'Grupo', 'Filial', 'KM Atual', 'Situação', 'Combustível', 'Valor de Compra', 'Data de Compra', 'Vencimento IPVA', 'Capacidade Tanque', 'Valor FIPE', 'Data Venda', 'Valor Venda', 'CNPJ Proprietário', 'Credor', 'MVA', 'Opcionais', 'Caso de teste'],
  V('TST1A77', 'Fiat', 'Strada', 'Freedom 1.3 CD', '2023/2024', 'Branca', '00177000001', '9BD177000T0000001', 'P', 'Cuiabá Matriz', '45.300', 'Locado', 'Flex', 'R$ 98.500,00', '15/03/2023', '31/03/2027', '55', '92.000,00', '', '', fCnpj(DOC.salMatriz), 'Banco Fictício S/A', '1001', 'ar; direção; multimídia', 'no master 501/1; km com ponto de milhar; valor com R$'),
  V('TST-2B77', 'Fiat', 'Strada', 'Endurance 1.4', '2022', 'Prata', '00177000002', '9BD177000T0000002', 'P', 'Cuiabá Matriz', '61200', 'Locado', 'Flex', '89900', String(serial('2022-06-10')), '', '55', '', '', '', '', '', '1002', '', 'no master 501/2; placa com hífen; valor inteiro; data = número de série do Excel'),
  V('tst3c77', 'Fiat', 'Mobi', 'Like 1.0', '2024/2025', 'Vermelha', '00177000003', '9BD177000T0000003', 'B', 'Várzea Grande', '12.050', 'Alugado', 'Flex', '71.990,50', '2024-02-01', '', '47', '', '', '', '', '', '1003', '', 'no master 502/1; placa minúscula; data ISO'),
  V('TST4D77', 'Fiat', 'Mobi', 'Like 1.0', '2024', 'Branca', '00177000004', '9BD177000T0000004', 'B', 'Cuiabá Matriz', '8.800', 'Locado', 'Flex', '71.990,50', '01/02/2024', '', '47', '', '', '', '', '', '1004', '', 'no RAC 9001'),
  V('TST5E77', 'Chevrolet', 'Onix', 'LT 1.0', '2023', 'Cinza', '00177000005', '9BG177000T0000005', 'B', 'Cuiabá Matriz', '30.110', 'Locado', 'Flex', '82.000,00', '20/09/2023', '', '44', '', '', '', '', '', '1005', '', 'no RAC 9002'),
  V('TST6F77', 'Fiat', 'Argo', 'Drive 1.0', '2025', 'Azul', '00177000006', '9BD177000T0000006', 'B', 'Cuiabá Matriz', '1.500', 'Disponível', 'Flex', '88.000,00', '05/01/2026', '', '48', '90.000,00', '', '', '', 'Banco Fictício S/A', '1006', '', 'alienado (contrato CDC-177), disponível no pátio'),
  V('TST7G77', 'Volkswagen', 'Gol', '1.0 MPI', '2019', 'Preta', '00177000007', '9BW177000T0000007', 'B', '', '142.900', 'Vendido', 'Flex', '45.000,00', '10/04/2019', '', '', '', '10/11/2026', '38.000,00', '', '', '1007', '', 'veículo VENDIDO (não pode aparecer como disponível nem receber OS)'),
  V('TST8H77', 'Fiat', 'Strada', 'Freedom 1.3 CD', '2023', 'Branca', '00177000008', '9BD177000T0000008', 'P', 'Cuiabá Matriz', '77.400', 'Em manutenção', 'Diesel S10', '98.500,00', '15/03/2023', '', '55', '', '', '', '', '', '1008', '', 'na oficina (OS 3001 aberta); combustível fora da lista'),
  V('TST9J77', 'Chevrolet', 'Onix', 'LT 1.0', '2023', 'Branca', '00177000009', '9BG177000T0000009', 'B', 'Cuiabá Matriz', '52.000', 'Sinistrado', '', '82.000,00', '20/09/2023', '', '', '', '', '', '', '', '1009', '', 'sinistrado (sinistro 801)'),
  V('TST 1A77', 'Fiat', 'Strada', '', '', '', '', '', '', '', '', 'Locado', '', '', '', '', '', '', '', '', '', '', '', '', 'RECUSAR: mesma placa da linha 2 (duplicado no arquivo)'),
  V('ABC123', 'Fiat', 'Uno', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'RECUSAR: placa inválida'),
  V('TST0K77', 'Fiat', 'Uno', '', '2020', '', '', '9BD177000T0000001', 'B', '', '', 'Disponível', '', '', '', '', '', '', '', '', '', '', '', '', 'RECUSAR: chassi igual ao da TST1A77'),
], { 'Placa': 'placa', 'Marca': 'marca', 'Modelo': 'modelo', 'Versão': 'versao', 'Ano Fab/Mod': 'ano', 'Cor': 'cor', 'Renavam': 'renavam', 'Chassi': 'chassi', 'Grupo': 'categoria', 'Filial': 'unidade', 'KM Atual': 'km',
  'Situação': 'situacao', 'Combustível': 'combustivel', 'Valor de Compra': 'valor_compra', 'Data de Compra': 'data_compra', 'Vencimento IPVA': 'venc_ipva', 'Capacidade Tanque': 'tanque', 'Valor FIPE': 'valor_mercado',
  'Data Venda': 'data_venda', 'Valor Venda': 'valor_venda', 'CNPJ Proprietário': 'cnpj_proprietario', 'Credor': 'credor', 'MVA': 'mva' }, { soma: 'Valor de Compra' });

// ============================================================ 07–10 tarifas e taxas
arquivo('07-tarifas-rac.csv', 'tarifas_rac', [
  ['Grupo', 'Marca', 'Modelo', 'Diária', 'Semanal', 'Mensal', 'Passageiros', 'Km Livre', 'Caso de teste'],
  ['B', 'Fiat', 'Mobi', '129,90', '819,00', '2.990,00', '5', 'Sim', 'diária com centavos'],
  ['B', 'Chevrolet', 'Onix', '149,9', '', '', '5', 'Sim', 'uma casa decimal'],
  ['P', 'Fiat', 'Strada', 'R$ 219,00', '1.379,00', '4.990,00', '5', 'Não', 'valor com R$'],
  ['X9', 'Marca', 'Modelo Sem Grupo', '100,00', '', '', '', '', 'RECUSAR: grupo não cadastrado na SAL'],
], { 'Grupo': 'categoria', 'Marca': 'marca', 'Modelo': 'modelo', 'Diária': 'diaria', 'Semanal': 'semanal', 'Mensal': 'mensal', 'Passageiros': 'passageiros' }, { soma: 'Diária' });

arquivo('08-tarifas-acordo.csv', 'tarifas_acordo', [
  ['CPF/CNPJ', 'Acordo', 'Descrição', 'Grupo', 'Tipo', 'Valor Diária', 'Desconto %', 'Início', 'Fim', 'Caso de teste'],
  [fCnpj(DOC.transportes), 'ACORDO-2026', 'Diária fixa do grupo P', 'P', 'Diária fixa', '189,00', '', '01/01/2026', '31/12/2027', 'diária fixa'],
  [fCpf(DOC.jose), 'FIDELIDADE', 'Desconto de cliente antigo', '', 'Percentual', '', '7,5', '01/06/2026', '', 'percentual com vírgula, sem fim'],
  [fCpf(DOC.jose), 'SEM-VALOR', '', '', 'Diária fixa', '', '', '01/06/2026', '', 'RECUSAR: diária fixa sem a diária'],
], { 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Acordo': 'identificador', 'Descrição': 'descricao', 'Grupo': 'categoria', 'Tipo': 'tipo', 'Valor Diária': 'diaria', 'Desconto %': 'percentual', 'Início': 'inicio', 'Fim': 'fim' }, { soma: 'Valor Diária' });

arquivo('09-tarifas-caas.csv', 'tarifas_caas', [
  ['Modelo', 'Prazo (meses)', 'Descrição da Tarifa', 'Valor do Período', 'Franquia KM', 'Valor KM Excedente', 'Hora Extra', 'Cores', 'Portal', 'Caso de teste'],
  ['Fiat Mobi', '12', 'CaaS Mobi 12 meses', '2.190,00', '1.000', '0,65', '25,00', 'Branca; Vermelha', 'CarSubs', 'franquia com ponto de milhar'],
  ['Fiat Mobi', '24', 'CaaS Mobi 24 meses', '1.990,00', '1000', '0,65', '', '', '', 'mesmo modelo, outro prazo'],
  ['Fiat Strada', 'doze', 'CaaS Strada', '3.490,00', '', '', '', '', '', 'RECUSAR: prazo não numérico'],
], { 'Modelo': 'modelo', 'Prazo (meses)': 'prazo_meses', 'Descrição da Tarifa': 'descricao', 'Valor do Período': 'valor_periodo', 'Franquia KM': 'franquia_km', 'Valor KM Excedente': 'valor_km', 'Hora Extra': 'hora_extra', 'Cores': 'cores' }, { soma: 'Valor do Período' });

arquivo('10-taxas-veiculo.csv', 'taxas_veiculo', [
  ['Placa', 'Exercício', 'Taxa', 'Valor', 'Vencimento', 'Situação', 'Favorecido', 'Código de Barras', 'Nº Guia', 'Caso de teste'],
  ['TST1A77', '2027', 'IPVA', '2.955,00', '31/03/2027', 'Pendente', 'SEFAZ-MT (fictício)', '85800000029-5 55000000000-0 00000000000-0 00000000000-0', 'G-1', 'pendente'],
  ['TST1A77', '2027', 'Licenciamento', '187,32', '30/04/2027', 'Pendente', 'DETRAN-MT (fictício)', '', 'G-2', 'segunda taxa do mesmo carro/exercício'],
  ['TST6F77', '2026', 'IPVA', '2.640,00', '31/03/2026', 'Paga', 'SEFAZ-MT (fictício)', '', 'G-3', 'paga no LOCAVIA: não pode gerar conta a pagar'],
  ['TST6F77', '2026', 'DPVAT', '50,00', '31/03/2026', 'Paga', '', '', 'G-4', 'RECUSAR: tipo de taxa não cadastrado'],
], { 'Placa': 'placa', 'Exercício': 'exercicio', 'Taxa': 'tipo_taxa', 'Valor': 'valor', 'Vencimento': 'vencimento', 'Situação': 'situacao', 'Favorecido': 'fornecedor', 'Código de Barras': 'codigo_barras' }, { soma: 'Valor' });

// ============================================================ 11–13 contratos em andamento
arquivo('11-contratos-master.csv', 'contratos_master', [
  ['Nº Contrato Master', 'CPF / CNPJ', 'Cliente', 'Empresa (CNPJ)', 'Tipo', 'Descrição', 'Data início contrato', 'Período atual contrato', 'Tipo de renovação', 'Faturamento automático', 'Cobrar km excedente', 'Nº dias para vencimento fatura', 'Tipo de fatura', 'Perc. desconto', 'Situação', 'Vendedor', 'Observações', 'Gestor da conta', 'Caso de teste'],
  ['501', fCnpj(DOC.transportes), 'Transportes Fictícios do Cerrado Ltda', fCnpj(DOC.salMatriz), 'Terceirização de frota (Fleet)', 'Frota de pickups — TransFictícia', '01/06/2026', '24', 'Mês cheio', 'Sim', 'Sim', '10', 'Fatura', '', 'Em vigência', 'Vendedor Fictício', 'Reajuste anual pelo IPCA', 'Gestor Fictício', 'faturamento automático LIGADO no LOCAVIA (tem de entrar desligado)'],
  ['502', DOC.agro, 'Agropecuária Teste S/A', '', 'Carro por assinatura (CaaS)', '', '2026-09-01', '12', 'Mês cheio', 'Não', 'Não', '5', 'Fatura', '5,00', '', '', '', '', 'CaaS, sem empresa (usa a padrão), desconto de 5%'],
  ['503', '', 'Cliente Sem Documento', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'RECUSAR: master sem CPF/CNPJ do cliente'],
], { 'Nº Contrato Master': 'numero', 'CPF / CNPJ': 'm_customer_doc', 'Cliente': 'cliente_nome', 'Empresa (CNPJ)': 'm_entity_id', 'Tipo': 'm_kind', 'Descrição': 'm_description', 'Data início contrato': 'm_start_date',
  'Período atual contrato': 'm_term_value', 'Tipo de renovação': 'm_renewal_type', 'Faturamento automático': 'm_auto_billing', 'Cobrar km excedente': 'm_charge_km_excess', 'Nº dias para vencimento fatura': 'm_due_days',
  'Tipo de fatura': 'm_invoice_type', 'Perc. desconto': 'm_discount_pct_e2', 'Situação': 'situacao', 'Vendedor': 'm_seller_name', 'Observações': 'm_notes' });

// 179 (P-177c): itens do master e serviços adicionais do item — layout PROVÁVEL (formato real NÃO CONFIRMADO); as
// colunas são só as da aba Itens / Serviços adicionais do contrato master da SAL. Importados ANTES dos contratinhos.
arquivo('11a-master-itens.csv', 'master_itens', [
  ['Contrato Master', 'Item', 'Modelo', 'Qtde', 'Valor Período', 'Valor KM', 'Franquia', 'Hora Extra', 'Cor', 'Local Retirada', 'Equipamentos', 'Prazo Entrega', 'Caso de teste'],
  ['501', '1', 'Fiat Strada', '3', '3.200,00', '0,85', '3.000', '35,00', 'Branca', 'Pátio Cuiabá Matriz', 'Rastreador; Capota marítima', '30 dias', 'item único do modelo: os contratinhos 501/7 e 501/8 ligam pelo MODELO; quantidade 3 (sobra 1 para contratinho novo)'],
  ['502', '1', 'Fiat Mobi', '1', '2.190,00', '0,65', '1.000', '25,00', 'Branca', 'Várzea Grande', '', '', 'mesmo modelo e mesmo valor do item 2: só o Nº DO ITEM resolve'],
  ['502', '2', 'Fiat Mobi', '1', '2.190,00', '0,65', '1.000', '25,00', 'Vermelha', 'Várzea Grande', '', '', 'o contratinho 502/3 e 502/4 (TST3C77) apontam para este item pelo nº'],
  ['999', '1', 'Fiat Mobi', '1', '1.000,00', '', '', '', '', '', '', '', 'RECUSAR: master inexistente'],
  ['501', '2', 'Fiat Toro', '0', '4.000,00', '', '', '', '', '', '', '', 'RECUSAR: quantidade zero'],
  ['501', '01', 'Fiat Strada', '1', '3.200,00', '', '', '', '', '', '', '', 'RECUSAR: mesmo item 1 do master 501 (duplicado no arquivo; "01" = "1")'],
], { 'Contrato Master': 'numero_master', 'Item': 'item', 'Modelo': 'modelo', 'Qtde': 'quantidade', 'Valor Período': 'valor_periodo', 'Valor KM': 'valor_km', 'Franquia': 'franquia_km', 'Hora Extra': 'hora_extra', 'Cor': 'cor',
  'Local Retirada': 'local_retirada', 'Equipamentos': 'equipamentos' }, { soma: 'Valor Período' });

arquivo('11b-master-servicos.csv', 'master_servicos', [
  ['Contrato Master', 'Item', 'Serviço Adicional', 'Valor Unitário', 'Qtde', 'Percentual', 'Incluído na Tarifa', 'Fornecedor', 'Caso de teste'],
  ['501', '1', 'Rastreamento e telemetria', '45,00', '1', '', 'Não', 'Rastreadora Fictícia', 'valor fixo por ciclo: R$ 45,00 em cada contratinho do item'],
  ['501', '1', 'Gestão de multas', '', '', '1,5', 'Não', '', 'percentual sobre o valor do período do contratinho'],
  ['501', '1', 'Lavagem mensal', '80,00', '1', '', 'Sim', '', 'incluído na tarifa: registrado, nunca cobrado'],
  ['502', '2', 'Carro reserva', '', '', '', 'Sim', '', 'incluído na tarifa, sem valor'],
  ['501', '9', 'Serviço de item inexistente', '10,00', '1', '', '', '', 'RECUSAR: item 9 não existe no master 501'],
  ['501', '1', 'Serviço sem valor', '', '', '', 'Não', '', 'RECUSAR: sem valor unitário nem percentual e não incluído'],
], { 'Contrato Master': 'numero_master', 'Item': 'item', 'Serviço Adicional': 'descricao', 'Valor Unitário': 'valor_unitario', 'Qtde': 'quantidade', 'Percentual': 'percentual', 'Incluído na Tarifa': 'incluido' }, { soma: 'Valor Unitário' });

arquivo('12-contratinhos.csv', 'contratinhos', [
  ['Contrato Master', 'Sequência', 'Nº Item', 'Placa', 'Modelo', 'Início Período', 'Fim Período', 'Situação', 'Valor Período', 'Valor KM', 'Franquia', 'Hora Extra', 'Condutor', 'KM Saída', 'Combustível Saída', 'Centro de Custo', 'Caso de teste'],
  ['501', '7', '', 'TST1A77', 'Fiat Strada', '01/12/2026 08:00', '01/01/2027 08:00', 'Aberto', '3.200,00', '0,85', '3.000', '35,00', 'Motorista Um Fictício', '43.100', '3/4', 'CC-OBRA-12', 'ciclo atual aberto (7º ciclo no LOCAVIA); sem nº do item: liga ao item pelo modelo'],
  ['501', '8', '', 'TST2B77', 'Fiat Strada', '2026-12-01T08:00', '2027-01-01T08:00', 'Aberto', '3.050,00', '0,85', '3000', '', 'Motorista Dois Fictício', '60000', '', 'CC-OBRA-12', 'datas ISO com hora'],
  ['502', '4', '2', 'TST3C77', 'Fiat Mobi', '01/12/2026', '01/01/2027', '', '2.190,00', '0,65', '1.000', '25,00', '', '11.200', 'cheio', '', 'sem hora e sem situação (entra aberto às 00:00); liga ao item 2 pelo nº do item'],
  ['502', '3', '2', 'TST3C77', 'Fiat Mobi', '01/11/2026', '01/12/2026', 'Faturado', '2.190,00', '0,65', '1.000', '25,00', '', '10.100', '', '', 'ciclo anterior já faturado (histórico)'],
  ['999', '1', '', 'TST6F77', '', '01/12/2026', '01/01/2027', 'Aberto', '1.000,00', '', '', '', '', '', '', '', 'RECUSAR: master inexistente'],
  ['501', '9', '', 'TST1A77', '', '01/12/2026', '01/01/2027', 'Aberto', '3.200,00', '', '', '', '', '', '', '', 'RECUSAR: segunda linha ABERTA da mesma placa no mesmo master'],
], { 'Contrato Master': 'numero_master', 'Sequência': 'seq', 'Nº Item': 'item', 'Placa': 'placa', 'Modelo': 'modelo', 'Início Período': 'inicio', 'Fim Período': 'fim', 'Situação': 'situacao', 'Valor Período': 'valor_periodo', 'Valor KM': 'valor_km',
  'Franquia': 'franquia_km', 'Hora Extra': 'hora_extra', 'Condutor': 'condutor', 'KM Saída': 'km_saida', 'Combustível Saída': 'combustivel_saida' }, { soma: 'Valor Período' });

arquivo('13-rac-abertos.csv', 'rac_abertos', [
  ['Nº Contrato', 'CPF/CNPJ', 'Placa', 'Data Retirada', 'Hora Retirada', 'Previsão Devolução', 'Hora Devolução', 'KM Saída', 'Combustível Saída', 'Valor Previsto', 'Condutor', 'CNPJ Empresa', 'Proteção', 'Caso de teste'],
  ['9001/1', fCpf(DOC.jose), 'TST4D77', '15/12/2026', '10:00', '{{D+5}}', '10:00', '8.650', '8', '909,30', 'José da Conceição Araújo Fictício', fCnpj(DOC.salMatriz), 'LDW básico', 'RAC aberto, número base/renovação'],
  ['9002/3', DOC.rac2, 'TST5E77', '2026-12-10', '14h30', '{{D+2}}', '', '29.800', '1/2', '1.499,00', '', '', '', 'renovação 3 do contrato 9002; hora com "h"; combustível em fração'],
  ['9003/1', fCpf(DOC.jose), 'TST1A77', '15/12/2026', '10:00', '', '', '', '', '500,00', '', '', '', 'RECUSAR: a placa já tem uso aberto (contratinho 501/7)'],
], { 'Nº Contrato': 'numero', 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Placa': 'placa', 'Data Retirada': 'retirada', 'Hora Retirada': 'hora_retirada', 'Previsão Devolução': 'devolucao_prevista', 'Hora Devolução': 'hora_devolucao',
  'KM Saída': 'km_saida', 'Combustível Saída': 'combustivel_saida', 'Valor Previsto': 'valor_previsto', 'Condutor': 'condutor', 'CNPJ Empresa': 'cnpj_empresa' }, { soma: 'Valor Previsto' });

// ============================================================ 14–16 financeiro em aberto
arquivo('14-faturas-abertas.csv', 'faturas_abertas', [
  ['Nº Fatura', 'CNPJ Emitente', 'CPF/CNPJ', 'Emissão', 'Parcela', 'Total Parcelas', 'Vencimento', 'Valor Parcela', 'Valor Recebido', 'Total Fatura', 'Nº Contrato', 'Placa', 'Portador', 'Caso de teste'],
  ['7001', fCnpj(DOC.salMatriz), fCnpj(DOC.transportes), '{{D-20}}', '1', '2', '{{D+10}}', '3.125,00', '1.000,00', '6.250,00', '501', '', 'Banco Fictício', 'parcela 1/2 a vencer, com recebimento parcial'],
  ['7001', fCnpj(DOC.salMatriz), fCnpj(DOC.transportes), '{{D-20}}', '2', '2', '{{D+40}}', '3.125,00', '', '6.250,00', '501', '', 'Banco Fictício', 'parcela 2/2 (mesmo nº de fatura, outra parcela)'],
  ['7002', fCnpj(DOC.salMatriz), fCpf(DOC.devedor), '01/10/2026', '1', '1', '10/10/2026', '1.234,56', '', '1.234,56', '8990/1', 'TST5E77', '', 'VENCIDA do cliente inadimplente'],
  ['7003', fCnpj(DOC.salFilial), fCpf(DOC.devedor), '2026-10-15', '2', '2', '2026-11-15', '617,28', '', '1.234,56', '8990/2', '', '', 'VENCIDA, emitida pela filial (outro CNPJ), datas ISO'],
  ['7001', fCnpj(DOC.salFilial), fCnpj(DOC.agro), '{{D-5}}', '1', '1', '{{D+25}}', '2.080,50', '', '2.080,50', '502', '', '', 'mesmo NÚMERO 7001 em OUTRO CNPJ emitente: não é duplicada'],
  ['7004', fCnpj(DOC.salMatriz), fCnpj(DOC.agro), '01/11/2026', '1', '1', '10/11/2026', '500,00', '500,00', '500,00', '', '', '', 'RECUSAR: parcela já recebida por inteiro (não está em aberto)'],
  ['7001', fCnpj(DOC.salMatriz), fCnpj(DOC.transportes), '{{D-20}}', '2', '2', '{{D+40}}', '3.125,00', '', '6.250,00', '501', '', '', 'RECUSAR: mesma fatura e parcela da linha 3 (duplicado no arquivo)'],
], { 'Nº Fatura': 'numero', 'CNPJ Emitente': 'cnpj_empresa', 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Emissão': 'emissao', 'Parcela': 'parcela', 'Total Parcelas': 'total_parcelas', 'Vencimento': 'vencimento', 'Valor Parcela': 'valor',
  'Valor Recebido': 'valor_recebido', 'Total Fatura': 'valor_fatura', 'Nº Contrato': 'numero_contrato', 'Placa': 'placa' }, { soma: 'Valor Parcela' });

arquivo('15-contas-receber.csv', 'contas_receber', [
  ['CPF/CNPJ', 'Histórico', 'Valor', 'Vencimento', 'Situação', 'Data Baixa', 'Valor Pago', 'Documento', 'Placa', 'Centro de Custo', 'Caso de teste'],
  [fCpf(DOC.jose), 'Avaria — para-choque (contrato 8801/1)', '350,00', '{{D+15}}', 'Em aberto', '', '', 'AV-8801', 'TST4D77', 'CC-01', 'a vencer'],
  [fCpf(DOC.devedor), 'Multa de trânsito repassada', 'R$ 293,47', '20/11/2026', 'Vencido', '', '', 'MT-0001', 'TST5E77', '', 'vencida do inadimplente; valor com R$'],
  [fCnpj(DOC.transportes), 'Reembolso de pedágio', '1234,5', '05/11/2026', 'Pago', '06/11/2026', '1234,5', 'PD-11', '', '', 'já PAGO (entra como histórico pago; não pode gerar movimento de caixa)'],
  [fCnpj(DOC.agro), 'Título pago sem data', '100,00', '05/11/2026', 'Pago', '', '', 'X-1', '', '', 'RECUSAR: pago sem data de pagamento'],
  [fCpf(DOC.inexistente), 'Cliente que não veio no arquivo de clientes', '10,00', '05/11/2026', 'Em aberto', '', '', 'X-2', '', '', 'RECUSAR: cliente inexistente na SAL'],
], { 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Histórico': 'descricao', 'Valor': 'valor', 'Vencimento': 'vencimento', 'Situação': 'situacao', 'Data Baixa': 'data_pagamento', 'Valor Pago': 'valor_pago', 'Documento': 'referencia', 'Placa': 'placa' }, { soma: 'Valor' });

arquivo('16-contas-pagar.csv', 'contas_pagar', [
  ['CNPJ Fornecedor', 'Fornecedor', 'Histórico', 'Valor', 'Vencimento', 'Situação', 'Nota', 'Natureza', 'Caso de teste'],
  [fCnpj(DOC.oficina), 'Oficina Mecânica Fictícia Ltda', 'Revisão 60 mil km — TST2B77', '1.870,00', '{{D+12}}', 'A pagar', 'NF 4410', 'Manutenção', 'a pagar'],
  [fCnpj(DOC.autopecas), 'Auto Peças Teste ME', 'Pneus 205/60 R15 (4 un.)', '2.396,80', '{{D+30}}', 'Aberto', 'NF 991', 'Manutenção', 'a pagar'],
  [fCnpj(DOC.seguradora), 'Seguradora Fictícia S/A', 'Seguro frota — parcela 9/12', '4.512,33', '{{D+3}}', '', '', 'Seguros', 'sem situação = aberto'],
  [fCnpj(DOC.autopecas), 'Auto Peças Teste ME', 'Pneus 205/60 R15 (4 un.)', '2.396,80', '{{D+30}}', 'Aberto', 'NF 991', 'Manutenção', 'RECUSAR: linha idêntica à 3 (duplicado no arquivo)'],
], { 'CNPJ Fornecedor': 'cpf_cnpj', 'Fornecedor': 'nome', 'Histórico': 'descricao', 'Valor': 'valor', 'Vencimento': 'vencimento', 'Situação': 'situacao', 'Nota': 'referencia' }, { soma: 'Valor' });

// ============================================================ 17–18 alienação
arquivo('17-alienacoes.csv', 'alienacoes', [
  ['Nº Contrato', 'Modalidade', 'CNPJ Banco', 'Banco', 'Amortização', 'Qtd. Parcelas', 'Início', 'Término', 'Valor da Parcela', 'Taxa Mensal', 'Valor Entrada', 'Placas', 'Gerente', 'Caso de teste'],
  ['CDC-177', 'Financiamento CDC', fCnpj(DOC.banco), 'Banco Fictício S/A', 'Price', '48', '05/01/2026', '05/12/2029', '2.345,67', '1,49', '20.000,00', 'TST6F77; TST1A77', 'Gerente Fictício', 'duas placas, taxa com vírgula'],
  ['LEAS-1', 'Leasing que não existe', fCnpj(DOC.banco), 'Banco Fictício S/A', '', '', '', '', '', '', '', '', '', 'RECUSAR: tipo de alienação não cadastrado'],
], { 'Nº Contrato': 'numero', 'Modalidade': 'tipo', 'CNPJ Banco': 'instituicao_doc', 'Banco': 'instituicao', 'Amortização': 'amortizacao', 'Qtd. Parcelas': 'n_parcelas', 'Início': 'inicio', 'Término': 'termino',
  'Valor da Parcela': 'valor_parcela', 'Taxa Mensal': 'taxa_mensal', 'Valor Entrada': 'entrada', 'Placas': 'placas' }, { soma: 'Valor da Parcela' });

arquivo('18-alienacao-parcelas.csv', 'alienacao_parcelas', [
  ['Contrato', 'Parcela', 'Vencimento', 'Valor', 'Tipo Parcela', 'Juros', 'Caso de teste'],
  ['CDC-177', '12', '{{D+14}}', '2.345,67', 'Parcela', '412,10', 'próxima a vencer'],
  ['CDC-177', '13', '{{D+45}}', '2.345,67', 'Parcela', '401,02', ''],
  ['CDC-177', '48', '05/12/2029', '2.345,67', '', '', 'última'],
  ['CDC-999', '1', '{{D+14}}', '100,00', '', '', 'RECUSAR: contrato de alienação inexistente'],
], { 'Contrato': 'numero_contrato', 'Parcela': 'parcela', 'Vencimento': 'vencimento', 'Valor': 'valor', 'Tipo Parcela': 'rotulo' }, { soma: 'Valor' });

// ============================================================ 19–23 frota
arquivo('19-os.csv', 'os_abertas', [
  ['Nº OS', 'Placa', 'Tipo', 'Situação', 'Defeito', 'Data Abertura', 'Previsão', 'Conclusão', 'Oficina', 'CNPJ Oficina', 'KM', 'Valor Total', 'Mecânico', 'Caso de teste'],
  ['3001', 'TST8H77', 'Corretiva', 'Aberta', 'Vazamento de óleo no cárter; verificar junta', '{{D-3}}', '{{D+4}}', '', 'Oficina Mecânica Fictícia Ltda', fCnpj(DOC.oficina), '77.400', '1.250,00', 'Mecânico Fictício', 'OS aberta, carro na oficina'],
  ['3002', 'TST1A77', 'Preventiva', 'Concluída', 'Revisão dos 40 mil km', '10/09/2026', '', '11/09/2026', 'Oficina Mecânica Fictícia Ltda', fCnpj(DOC.oficina), '40.050', '890,00', '', 'OS histórica concluída'],
  ['3003', 'TST7G77', 'Corretiva', 'Não sei', 'x', '10/09/2026', '', '', '', '', '', '', '', 'RECUSAR: situação não reconhecida'],
], { 'Nº OS': 'numero', 'Placa': 'placa', 'Tipo': 'tipo', 'Situação': 'situacao', 'Defeito': 'problema', 'Data Abertura': 'abertura', 'Previsão': 'previsao', 'Conclusão': 'conclusao', 'Oficina': 'oficina', 'CNPJ Oficina': 'oficina_doc',
  'KM': 'km', 'Valor Total': 'total' }, { soma: 'Valor Total' });

arquivo('20-os-itens.csv', 'os_itens', [
  ['OS', 'Item', 'Material/Serviço', 'Descrição', 'Qtde', 'Valor Unitário', 'Reembolsável', 'Garantia (dias)', 'Caso de teste'],
  ['3001', '1', 'Material', 'Junta do cárter', '1', '180,00', 'Não', '90', ''],
  ['3001', '2', 'Material', 'Óleo 5W30 (litro)', '4,5', '52,00', 'Não', '', 'quantidade fracionada com vírgula (4,5 × 52,00 = 234,00)'],
  ['3001', '3', 'Serviço', 'Mão de obra', '1', '836,00', 'Sim', '', 'reembolsável'],
  ['3999', '1', 'Material', 'Item de OS inexistente', '1', '10,00', '', '', 'RECUSAR: OS inexistente'],
], { 'OS': 'numero_os', 'Item': 'item', 'Material/Serviço': 'tipo', 'Descrição': 'descricao', 'Qtde': 'quantidade', 'Valor Unitário': 'unitario', 'Reembolsável': 'reembolsavel' });

arquivo('21-sinistros.csv', 'sinistros', [
  ['Nº Sinistro', 'Placa', 'Natureza', 'Tipo de Sinistro', 'Situação', 'Data', 'Hora', 'Local', 'Relato', 'B.O.', 'CPF Condutor', 'CPF/CNPJ Cliente', 'Franquia', 'Valor Estimado', 'Corretor', 'Caso de teste'],
  ['801', 'TST9J77', 'Colisão', 'Colisão leve', 'Aberto', '28/11/2026', '17:45', 'Av. Fictícia, 1000 — Cuiabá/MT', 'Colisão traseira em semáforo; sem vítimas', 'BO-2026/000177', fCpf(DOC.cond1), fCnpj(DOC.transportes), '3.500,00', '12.800,00', 'Corretor Fictício', 'sinistro aberto'],
  ['802', 'TST9J77', 'Colisão', '', 'Aberto', '32/13/2026', '', '', 'data impossível', '', '', '', '', '', '', 'RECUSAR: data inválida'],
], { 'Nº Sinistro': 'numero', 'Placa': 'placa', 'Natureza': 'tipo', 'Tipo de Sinistro': 'tipo_locavia', 'Situação': 'situacao', 'Data': 'data', 'Hora': 'hora', 'Local': 'local', 'Relato': 'descricao', 'B.O.': 'bo',
  'CPF Condutor': 'condutor_doc', 'CPF/CNPJ Cliente': 'cpf_cnpj_cliente', 'Franquia': 'franquia', 'Valor Estimado': 'estimado' }, { soma: 'Valor Estimado' });

arquivo('22-desmobilizacoes.csv', 'desmobilizacoes', [
  ['Placa', 'Motivo', 'Situação', 'Preço Pedido', 'Comprador', 'CPF Comprador', 'Data Venda', 'Valor Venda', 'KM', 'Leiloeiro', 'Caso de teste'],
  ['TST7G77', 'Venda', 'Concluída', '40.000,00', 'Comprador Fictício', fCpf(DOC.comprador), '10/11/2026', '38.000,00', '142.900', '', 'venda concluída do carro vendido'],
  ['TST0Z99', 'Venda', 'Concluída', '', '', '', '10/11/2026', '1,00', '', '', 'RECUSAR: carro inexistente'],
], { 'Placa': 'placa', 'Motivo': 'motivo', 'Situação': 'situacao', 'Preço Pedido': 'preco_pedido', 'Comprador': 'comprador', 'CPF Comprador': 'comprador_doc', 'Data Venda': 'data_venda', 'Valor Venda': 'valor_venda', 'KM': 'km' }, { soma: 'Valor Venda' });

arquivo('23-nf-entrada.csv', 'compras_nf', [
  ['Nº Nota', 'Série', 'CNPJ Fornecedor', 'Fornecedor', 'Emissão', 'Entrada', 'Vencimento', 'Valor Total', 'Impostos', 'Frete', 'Chave de Acesso', 'Natureza', 'CNPJ Empresa', 'Comprador', 'Caso de teste'],
  ['4410', '1', fCnpj(DOC.oficina), 'Oficina Mecânica Fictícia Ltda', '{{D-10}}', '{{D-9}}', '{{D+12}}', '1.870,00', '93,50', '', '', 'Serviço de manutenção', fCnpj(DOC.salMatriz), 'Comprador Fictício', 'NF de serviço'],
  ['991', '', fCnpj(DOC.autopecas), 'Auto Peças Teste ME', '{{D-2}}', '', '{{D+30}}', '2.396,80', '', '45,00', '5126 1200 0000 0000 0000 5500 1000 0009 9110 0000 0177', 'Compra de pneus', '', '', 'sem série (assume 1); chave com espaços'],
  ['991', '1', fCnpj(DOC.autopecas), 'Auto Peças Teste ME', '{{D-2}}', '', '', '2.396,80', '', '', '', '', '', '', 'RECUSAR: mesma NF/série/fornecedor da linha 3'],
], { 'Nº Nota': 'numero', 'Série': 'serie', 'CNPJ Fornecedor': 'fornecedor_doc', 'Fornecedor': 'fornecedor', 'Emissão': 'emissao', 'Entrada': 'entrada', 'Vencimento': 'vencimento', 'Valor Total': 'valor', 'Impostos': 'impostos',
  'Frete': 'frete', 'Chave de Acesso': 'chave', 'Natureza': 'natureza', 'CNPJ Empresa': 'cnpj_empresa' }, { soma: 'Valor Total' });

// ============================================================ 24 multas (XLSX: data como número de série, valor como número)
arquivo('24-multas.xlsx', 'multas', [
  ['Placa', 'Data Infração', 'Hora', 'AIT', 'Órgão', 'Local', 'Infração', 'Código', 'Pontos', 'Valor', 'Vencimento', 'Situação', 'CPF/CNPJ', 'Condutor', 'Prazo Indicação', 'Nº Processo', 'Caso de teste'],
  ['TST5E77', serial('2026-10-02'), '08:15', 'AIT-177-0001', 'SEMOB Cuiabá (fictício)', 'Av. Fictícia, 500', 'Transitar em velocidade superior à máxima em até 20%', '745-50', 4, 130.16, serial('2026-12-30'), 'Recebida', DOC.devedor, 'Devedor Fictício da Silva', serial('2026-12-15'), 'P-1', 'XLSX: datas como número de série e valor numérico'],
  ['TST1A77', '15/11/2026', '', 'AIT-177-0002', 'PRF (fictício)', 'BR-000 km 30', 'Deixar de manter acesa a luz baixa', '724-20', 4, 130.16, '', 'Aguardando condutor', DOC.transportes, '', '', '', 'mesmo valor da linha 2 (não é duplicada: outro AIT)'],
  ['TST1A77', '16/11/2026', '', '', '', '', 'Estacionar em local proibido', '', '', 195.23, '', 'Em análise pelo jurídico', '', '', '', '', 'sem AIT; situação desconhecida vai para a observação'],
  ['TST0Z99', '16/11/2026', '', 'AIT-177-0003', '', '', '', '', '', 88.38, '', '', '', '', '', '', 'RECUSAR: carro inexistente'],
], { 'Placa': 'placa', 'Data Infração': 'data_infracao', 'Hora': 'hora', 'AIT': 'ait', 'Órgão': 'orgao', 'Local': 'local', 'Infração': 'descricao', 'Código': 'codigo', 'Pontos': 'pontos', 'Valor': 'valor', 'Vencimento': 'vencimento',
  'Situação': 'situacao', 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Condutor': 'nome_condutor', 'Prazo Indicação': 'prazo_indicacao' }, { soma: 'Valor', xlsx: true });

arquivo('25-manutencoes.csv', 'manutencoes', [
  ['Placa', 'Data', 'Serviço', 'Situação', 'KM', 'Descrição', 'Valor', 'Oficina', 'Garantia', 'Caso de teste'],
  ['TST2B77', '10/06/2026', 'Troca de óleo', 'Realizada', '55.000', 'Óleo e filtro', '389,90', 'Oficina Mecânica Fictícia Ltda', '6 meses', 'histórica'],
  ['TST4D77', '{{D+7}}', 'Revisão', 'Agendada', '', 'Revisão dos 10 mil km', '', '', '', 'agendada, sem valor'],
  ['TST5E77', '05/05/2026', 'Alinhamento e balanceamento', 'Feita', '25000', '', '180', '', '', 'valor inteiro'],
], { 'Placa': 'placa', 'Data': 'data', 'Serviço': 'tipo', 'Situação': 'situacao', 'KM': 'km', 'Descrição': 'descricao', 'Valor': 'custo', 'Oficina': 'fornecedor' }, { soma: 'Valor' });

// ============================================================ 26 reservas futuras e 27–29 histórico
arquivo('26-reservas-futuras.csv', 'reservas_futuras', [
  ['Reserva', 'CPF/CNPJ', 'Retirada', 'Hora Retirada', 'Devolução', 'Hora Devolução', 'Modelo', 'Grupo', 'Pacote KM', 'Valor Combinado', 'Canal', 'Caso de teste'],
  ['R-5001', fCpf(DOC.jose), '{{D+20}}', '09:00', '{{D+25}}', '09:00', 'Fiat Mobi', '', '300', '649,50', 'Balcão', 'reserva futura com hora em coluna separada'],
  ['R-5002', DOC.rac2, '{{D+30}} 14:00', '', '{{D+37}} 14:00', '', 'Chevrolet Onix', '', 'livre', '1.049,30', 'WhatsApp', 'data e hora na mesma célula; km livre'],
  ['R-5003', fCpf(DOC.jose), '01/06/2026', '09:00', '05/06/2026', '09:00', 'Fiat Mobi', '', '300', '500,00', '', 'RECUSAR: a retirada já passou (não é reserva futura)'],
  ['R-5004', DOC.rac2, '{{D+40}}', '', '{{D+42}}', '', 'Fiat Mobi', '', '300', '', '', 'RECUSAR: sem hora de retirada'],
], { 'Reserva': 'codigo_antigo', 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Retirada': 'retirada', 'Hora Retirada': 'hora_retirada', 'Devolução': 'devolucao', 'Hora Devolução': 'hora_devolucao', 'Modelo': 'modelo', 'Grupo': 'categoria',
  'Pacote KM': 'km_pacote', 'Valor Combinado': 'valor_combinado' });

arquivo('27-contratos-historico.csv', 'contratos', [
  ['Nº Contrato', 'Situação', 'CPF/CNPJ', 'Placa', 'Retirada', 'Devolução', 'Valor Total', 'CNPJ Empresa', 'Atendente', 'Caso de teste'],
  ['8801/1', 'Encerrado', fCpf(DOC.jose), 'TST4D77', '01/08/2026', '08/08/2026', '909,30', fCnpj(DOC.salMatriz), 'Atendente Fictício', 'encerrado'],
  ['8990/1', 'Encerrado', fCpf(DOC.devedor), 'TST5E77', '20/09/2026', '30/09/2026', '1.234,56', '', '', 'encerrado do inadimplente'],
  ['8990/2', 'Cancelado', fCpf(DOC.devedor), '', '01/10/2026', '', '0,00', '', '', 'cancelado, sem placa'],
  ['9001/1', 'Aberto', fCpf(DOC.jose), 'TST4D77', '15/12/2026', '', '909,30', '', '', 'DUPLICADA: já entrou pelo arquivo de RAC abertos (mesmo número) — não pode entrar de novo no histórico'],
], { 'Nº Contrato': 'numero', 'Situação': 'situacao', 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Placa': 'placa', 'Retirada': 'data_inicio', 'Devolução': 'data_fim', 'Valor Total': 'valor_total', 'CNPJ Empresa': 'cnpj_empresa' }, { soma: 'Valor Total' });

arquivo('28-faturas-historico.csv', 'faturas', [
  ['Nº Fatura', 'CNPJ Emitente', 'CPF/CNPJ', 'Emissão', 'Vencimento', 'Valor', 'Situação', 'Data Pagamento', 'Nº Contrato', 'Caso de teste'],
  ['6990', fCnpj(DOC.salMatriz), fCpf(DOC.jose), '08/08/2026', '15/08/2026', '909,30', 'Paga', '14/08/2026', '8801/1', 'paga'],
  ['6991', fCnpj(DOC.salMatriz), fCnpj(DOC.transportes), '01/11/2026', '10/11/2026', '6.250,00', 'Liquidada', '10/11/2026', '501', 'situação "Liquidada"'],
  ['410', fCnpj(DOC.salFilial), fCnpj(DOC.agro), '01/11/2026', '06/11/2026', '2.080,50', 'Paga', '06/11/2026', '502', 'numeração da filial (outro CNPJ)'],
  ['6992', fCnpj(DOC.salMatriz), fCpf(DOC.jose), '08/08/2026', '15/08/2026', '10,00', 'Paga', '', '', 'RECUSAR: paga sem data de pagamento'],
], { 'Nº Fatura': 'numero', 'CNPJ Emitente': 'cnpj_empresa', 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Emissão': 'data_emissao', 'Vencimento': 'vencimento', 'Valor': 'valor', 'Situação': 'situacao', 'Data Pagamento': 'data_pagamento', 'Nº Contrato': 'numero_contrato' }, { soma: 'Valor' });

arquivo('29-recibos-historico.csv', 'recibos', [
  ['Nº Recibo', 'CNPJ Emitente', 'CPF/CNPJ', 'Pagador', 'Data', 'Valor', 'Nº Fatura', 'Forma', 'Caso de teste'],
  ['2210', fCnpj(DOC.salMatriz), fCpf(DOC.jose), '', '14/08/2026', '909,30', '6990', 'Pix', 'recibo de fatura'],
  ['2211', fCnpj(DOC.salMatriz), '', 'Pagador Avulso Fictício', '20/08/2026', '300,00', '', 'Dinheiro', 'pagador sem cadastro (só nome)'],
  ['2212', fCnpj(DOC.salMatriz), '', '', '20/08/2026', '50,00', '', '', 'RECUSAR: recibo sem pagador'],
], { 'Nº Recibo': 'numero', 'CNPJ Emitente': 'cnpj_empresa', 'CPF/CNPJ': 'cpf_cnpj_cliente', 'Pagador': 'nome_pagador', 'Data': 'data_pagamento', 'Valor': 'valor', 'Nº Fatura': 'numero_fatura', 'Forma': 'forma' }, { soma: 'Valor' });

// ============================================================ anexos (ZIP "stored"): chave__arquivo ou pasta chave/arquivo
function zip(entries) {
  const locals = []; const centrals = []; let off = 0;
  for (const [name, content] of entries) {
    const data = Buffer.from(content); const n = Buffer.from(name);
    const crc = zlib.crc32(data) >>> 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, n, data); centrals.push(ch, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
const anexos = [
  { arquivo: 'anexos-clientes.zip', entidade: 'clientes', itens: [
    ['CLI-0001__CNH frente.pdf', '%PDF-1.4 CNH FICTICIA do cliente CLI-0001', 'ligaria'],
    ['CLI-0003/Contrato social.pdf', '%PDF-1.4 CONTRATO SOCIAL FICTICIO CLI-0003', 'ligaria'],
    ['CLI-0003/Procuração assinada.txt', 'procuracao ficticia (nome com acento)', 'ligaria'],
    ['sem-chave.pdf', '%PDF-1.4 arquivo sem chave', 'recusado'],
    ['CLI-0008__cnh.pdf', '%PDF-1.4 cliente que foi recusado na importacao', 'sem_registro'],
  ] },
  { arquivo: 'anexos-veiculos.zip', entidade: 'veiculos', itens: [
    ['TST1A77__CRLV 2026.pdf', '%PDF-1.4 CRLV FICTICIO TST1A77', 'ligaria'],
    ['TST7G77/Recibo de venda.pdf', '%PDF-1.4 RECIBO DE VENDA FICTICIO TST7G77', 'ligaria'],
    ['TST0Z99__foto.jpg', 'foto de carro que nao existe', 'sem_registro'],
  ] },
  { arquivo: 'anexos-contratos.zip', entidade: 'rac_abertos', itens: [
    ['9001/1__contrato assinado.pdf', '%PDF-1.4 CONTRATO 9001/1 ASSINADO FICTICIO', 'ligaria'],
    ['9002-3__vistoria.jpg', 'vistoria ficticia do contrato 9002/3 (barra trocada por hifen no nome do arquivo)', 'ligaria'],
  ] },
];
for (const a of anexos) fs.writeFileSync(path.join(DIR, a.arquivo), zip(a.itens.map(([n, c]) => [n, c])));

fs.writeFileSync(path.join(DIR, 'mapa.json'), `${JSON.stringify({
  _nota: 'Conjunto 100% FICTÍCIO do ensaio da migração do LOCAVIA (frente 177). Gerado por _gerar.mjs — não editar à mão. Layout PROVÁVEL: o formato real da exportação da InfoSistemas não está confirmado.',
  docs: DOC,
  arquivos: files,
  anexos: anexos.map((a) => ({ arquivo: a.arquivo, entidade: a.entidade, itens: a.itens.map(([nome, conteudo, esperado]) => ({ nome, conteudo, esperado })) })),
}, null, 1)}\n`);
console.log(`${files.length} planilhas, ${anexos.length} pacotes de anexos em ${DIR}`);
