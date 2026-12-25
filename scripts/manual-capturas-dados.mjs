// Frente 198 — DADOS FICTÍCIOS para as imagens do Manual (usado por scripts/manual-capturas.mjs).
// Tudo aqui é inventado: empresa "Locadora Exemplo", clientes "Cliente Exemplo …", placas EXE…, CPF/CNPJ de teste
// (dígito verificador válido, sem dono), telefones (65) 99999-00xx. NUNCA ponha dado real neste arquivo: ele vira imagem.
// Os cadastros entram pelas mesmas rotas que a tela usa (HTTP com o cookie do administrador do banco temporário).

import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const DIA = 86400;
const agora = () => Math.floor(Date.now() / 1000);
const dia = (ts) => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10); // Cuiabá (UTC-4)

export const CPFS = ['52998224725', '11144477735', '12345678909', '93541134780', '86288366757', '71428793860'];
export const CNPJ_EMPRESA = '11222333000181';
export const CNPJ_CLIENTE = '11444777000161';
export const CNPJ_OFICINA = '12345678000195'; // 217: sequências evidentes (dígito válido), para não coincidir com CNPJ de empresa de verdade
export const CNPJ_FORNECEDOR = '98765432000198';

/** PNG simples feito aqui mesmo (sem arquivo e sem foto de verdade): "foto" cinza com uma faixa, ou assinatura rabiscada. */
function png(w, h, pintar) {
  const tabela = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = tabela[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const bloco = (tipo, dados) => { const len = Buffer.alloc(4); len.writeUInt32BE(dados.length); const td = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h, 255);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) { const [r, g, b] = pintar(x, y, w, h); const o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(raw)), bloco('IEND', Buffer.alloc(0))]);
}
/** "Foto" de exemplo: céu, chão e a silhueta de um carro (desenho, não é foto de carro nenhum). */
export const fotoExemplo = (n = 0) => png(480, 320, (x, y, w, h) => {
  const cor = [[196, 62, 48], [52, 96, 168], [70, 70, 76], [226, 226, 230]][n % 4];
  const corpo = y > h * 0.48 && y < h * 0.72 && x > w * 0.12 && x < w * 0.88;
  const teto = y > h * 0.3 && y <= h * 0.48 && x > w * 0.3 + (h * 0.48 - y) * 0.5 && x < w * 0.72 - (h * 0.48 - y) * 0.5;
  const roda = (cx) => (x - cx) ** 2 + (y - h * 0.72) ** 2 < (h * 0.085) ** 2;
  if (roda(w * 0.28) || roda(w * 0.72)) return [34, 34, 38];
  if (n % 2 === 1 && corpo && Math.abs((x - w * 0.6) - (y - h * 0.58) * 1.4) < 5 && y > h * 0.52 && y < h * 0.66) return [250, 250, 250]; // "risco"
  if (corpo || teto) return cor;
  return y > h * 0.76 ? [150, 150, 150] : [205, 224, 240];
});
/** Rabisco de assinatura (traço preto em fundo branco). */
export const assinaturaExemplo = () => png(360, 120, (x, y, w, h) => (Math.abs(y - (h * 0.55 + Math.sin(x / 14) * h * 0.22 * (1 - x / (w * 1.4)))) < 1.6 && x > 24 && x < w - 24 ? [20, 20, 30] : [255, 255, 255]));

export async function semear(api, { dataDir } = {}) {
  const D = { hoje: dia(agora()) };
  const hoje = D.hoje;
  const mes1 = `${hoje.slice(0, 7)}-01`;
  const T0 = Math.floor((agora() + 3 * DIA) / 3600) * 3600;

  // ---------------------------------------------------------------- empresa, unidades e equipe
  await api.put('/api/contracts/company', { razao: 'Locadora Exemplo Ltda', fantasia: 'Locadora Exemplo', cnpj: CNPJ_EMPRESA, city: 'Cuiabá', state: 'MT', street: 'Avenida das Flores', number: '100', district: 'Centro', zip: '78000000', phone: '6599990000', email: 'contato@locadoraexemplo.example' });
  // o banco novo já traz um CNPJ de exemplo da instalação: ele é trocado pela empresa fictícia (nada real na imagem)
  const empresas = (await api.get('/api/empresas')).list || [];
  const ficticia = { razao: 'Locadora Exemplo Ltda', fantasia: 'Locadora Exemplo', cnpj: CNPJ_EMPRESA, endereco: 'Avenida das Flores, 100 — Centro', cidade: 'Cuiabá', uf: 'MT', cep: '78000000', telefone: '(65) 99999-0000', email: 'contato@locadoraexemplo.example', is_default: true };
  D.ent = empresas[0] ? (await api.put(`/api/empresas/${empresas[0].id}`, ficticia)).id : (await api.post('/api/empresas', ficticia)).id;
  D.un1 = (await api.post('/api/empresas/unidades', { name: 'Matriz Cuiabá', code: 'CBA', cidade: 'Cuiabá', uf: 'MT', endereco: 'Avenida das Flores, 100 — Centro', telefone: '(65) 99999-0000', entity_id: D.ent })).id;
  D.un2 = (await api.post('/api/empresas/unidades', { name: 'Filial Várzea Grande', code: 'VGD', cidade: 'Várzea Grande', uf: 'MT', endereco: 'Rua do Aeroporto, 250', telefone: '(65) 99999-0001', entity_id: D.ent })).id;
  // equipe (senhas de exemplo; só existem neste banco temporário)
  for (const [name, username, phone] of [['Ana Atendente', 'ana.atendente', '65999990011'], ['Bruno Vendedor', 'bruno.vendedor', '65999990012'], ['Carla Frota', 'carla.frota', '65999990013'], ['Diego Financeiro', 'diego.financeiro', '65999990014']]) {
    await api.post('/api/users', { name, username, password: 'Exemplo@Manual2026', role: 'agent', phone });
  }
  const usuarios = await api.get('/api/users');
  D.usuarios = Object.fromEntries((Array.isArray(usuarios) ? usuarios : []).map((u) => [u.username, u.id]));

  // ---------------------------------------------------------------- tabela de preços e tarifa por calendário
  const cat = await api.get('/api/lion/catalog');
  const categoria = (code) => (cat.categories || []).find((c) => c.code === code) || {};
  D.catPopular = categoria('popular').id; D.catSedan = categoria('sedan_medio').id; D.cat4x4 = categoria('camionete_4x4').id;
  const modelo = (m) => (cat.models || []).find((x) => x.model === m);
  D.modelo = (modelo('Onix') || (cat.models || [])[0] || {}).id;
  D.modelos = (cat.models || []).slice(0, 8).map((m) => ({ id: m.id, nome: `${m.brand} ${m.model}`, category_id: m.category_id }));
  await api.put('/api/tarifa-calendario/config', { ativo: true, fds_pct: 15, dias_semana: [5, 6, 0] });
  const ano = Number(hoje.slice(0, 4));
  await api.post('/api/tarifa-calendario/datas', { nome: 'Aniversário de Cuiabá', tipo: 'feriado', pct: 20, data_inicio: `${ano + 1}-04-08`, repetir: 1 });
  for (const mo of cat.models || []) await api.put(`/api/lion/models/${mo.id}`, { units: 2 }); // frota de exemplo pequena (2 carros por modelo)

  // ---------------------------------------------------------------- frota (placas inventadas)
  const carros = [
    ['EXE1A01', 'Chevrolet', 'Onix', 2025, 'Branco', 12450, 'Popular', D.un1],
    ['EXE2B02', 'Fiat', 'Mobi', 2024, 'Prata', 23110, 'Popular', D.un1],
    ['EXE3C03', 'Hyundai', 'HB20', 2025, 'Cinza', 8020, 'Popular', D.un2],
    ['EXE4D04', 'Toyota', 'Corolla', 2024, 'Preto', 31900, 'Sedan médio', D.un1],
    ['EXE5E05', 'Toyota', 'Hilux', 2023, 'Branco', 54300, 'Camionete 4x4', D.un2],
    ['EXE6F06', 'Fiat', 'Strada', 2025, 'Vermelho', 5600, 'Camionete 4x4', D.un1],
    ['EXE7G07', 'Fiat', 'Strada', 2025, 'Branco', 1200, 'Camionete 4x4', D.un1],   // os dois últimos vão para o contrato de frota (Fleet)
    ['EXE8H08', 'Fiat', 'Strada', 2025, 'Branco', 1350, 'Camionete 4x4', D.un1],
  ];
  D.carros = [];
  for (const [plate, brand, model, year, color, km, category, unit_id] of carros) {
    const v = await api.post('/api/frota/veiculos', { plate, brand, model, year, color, km, category, unit_id, purchase: '85.000,00', purchase_date: `${year}-03-10`, renavam: `00${plate.replace(/\D/g, '')}99887`, ipva_due: `${ano + 1}-03-31`, licensing_due: `${ano + 1}-06-30`, insurance_due: `${ano + 1}-08-15` });
    D.carros.push({ id: v.id, plate });
  }
  const [c1, c2, c3, c4, c5, c6, c7, c8] = D.carros;
  const usoAberto = (ficha) => (ficha.uses || []).find((u) => !u.returned_at && u.kind !== 'reserva')?.id; // a saída devolve a ficha do carro

  // ---------------------------------------------------------------- clientes
  const clientes = [
    ['Cliente Exemplo Um', CPFS[0], '65999990101', 'um@cliente.example'],
    ['Cliente Exemplo Dois', CPFS[1], '65999990102', 'dois@cliente.example'],
    ['Cliente Exemplo Três', CPFS[2], '65999990103', 'tres@cliente.example'],
    ['Cliente Exemplo Quatro', CPFS[3], '65999990104', 'quatro@cliente.example'],
    ['Cliente Exemplo Cinco', CPFS[4], '65999990105', 'cinco@cliente.example'],
    ['Empresa Exemplo Transportes Ltda', CNPJ_CLIENTE, '65999990106', 'frota@empresaexemplo.example'],
  ];
  D.clientes = [];
  for (const [name, doc, phone, email] of clientes) {
    const c = await api.post('/api/crm/customers', { name, doc, phone, email, street: 'Rua das Mangueiras', number: String(100 + D.clientes.length), district: 'Jardim Exemplo', city: 'Cuiabá', state: 'MT', cep: '78000000', cnh_number: doc.length === 11 ? `0${doc.slice(0, 10)}` : undefined, cnh_expires: doc.length === 11 ? `${ano + 4}-05-20` : undefined, stage: D.clientes.length < 4 ? 'cliente' : 'lead', owner_id: D.clientes.length < 3 ? D.usuarios['bruno.vendedor'] : D.clientes.length < 5 ? D.usuarios['ana.atendente'] : undefined, type: doc.length === 14 ? 'pj' : 'pf', ...(doc.length === 14 ? { legal_rep_name: 'Representante Exemplo', legal_rep_doc: CPFS[5], trade_name: 'Empresa Exemplo' } : {}) });
    D.clientes.push({ id: c.id, name, doc, phone });
  }
  const [k1, k2, k3, k4, k5, k6] = D.clientes;

  // ---------------------------------------------------------------- pedidos de reserva em vários estágios
  const pedido = async (cli, model_id, inicio, dias, extra = {}) => (await api.post('/api/lion/reservations', { model_id, start_at: inicio, end_at: inicio + dias * DIA, km_package: '300', protection: 'prata', customer_name: cli.name, customer_doc: cli.doc, customer_phone: cli.phone, ...extra })).id;
  const m = D.modelos;
  D.resv = await pedido(k1, D.modelo, T0, 4);                       // vira a locação completa
  D.resvAprovada = await pedido(k2, m[1]?.id || D.modelo, T0 + 2 * DIA, 5);
  D.resvPendente = await pedido(k3, m[2]?.id || D.modelo, T0 + 6 * DIA, 3);
  D.resvPendente2 = await pedido(k4, m[3]?.id || D.modelo, T0 + 9 * DIA, 7);
  D.resvCancelada = await pedido(k5, m[4]?.id || D.modelo, T0 + 12 * DIA, 2);
  D.resvEmpresa = await pedido(k6, m[5]?.id || D.modelo, T0 + 4 * DIA, 10);
  await api.post(`/api/lion/reservations/${D.resv}/decision`, { decision: 'aprovar', justification: 'Cadastro e CNH conferidos' });
  await api.post(`/api/lion/reservations/${D.resvAprovada}/decision`, { decision: 'aprovar', justification: 'Cliente antigo, cadastro em dia' });
  await api.post(`/api/lion/reservations/${D.resvEmpresa}/decision`, { decision: 'aprovar', justification: 'Empresa com cadastro aprovado' });
  await api.post(`/api/lion/reservations/${D.resvCancelada}/cancel`, { justification: 'Cliente desistiu da viagem' });
  // mais dois pedidos aprovados que ainda não retiraram o carro (para o mapa e o kanban de reservas)
  D.resvExtras = []; // 223: os dois recebem o pedido de prorrogação e o de troca de categoria (mais abaixo)
  for (const [cli, mi, quando, dias] of [[k3, 6, T0 + DIA, 3], [k4, 7, T0 + 3 * DIA, 6]]) {
    const id = await pedido(cli, m[mi]?.id || D.modelo, quando, dias);
    if (id) await api.post(`/api/lion/reservations/${id}/decision`, { decision: 'aprovar', justification: 'Cadastro conferido' });
    D.resvExtras.push({ id, fim: quando + dias * DIA, category_id: m[mi]?.category_id });
  }

  // ---------------------------------------------------------------- locação completa: contrato → saída → vistoria → devolução com avaria → fechamento
  const det = await api.get(`/api/lion/reservations/${D.resv}`);
  const pre = await api.get(`/api/contracts/precheck/${D.resv}`);
  D.contrato = await api.post('/api/contracts', { reservation_id: D.resv, override_reason: pre.pending?.length ? 'Documentos conferidos no balcão' : undefined });
  const pre2 = await api.get(`/api/contracts/precheck/${D.resvAprovada}`);
  D.contrato2 = await api.post('/api/contracts', { reservation_id: D.resvAprovada, override_reason: pre2.pending?.length ? 'Documentos conferidos no balcão' : undefined });
  const uso = await api.post(`/api/frota/veiculos/${c1.id}/saida`, { kind: 'locacao', reservation_id: D.resv, km_out: 12450, start_date: hoje });
  D.uso = usoAberto(uso);
  const meta = await api.get('/api/frota/vistoria/meta');
  const itensOk = Object.fromEntries((meta.checklist || []).map((i) => [i.k, 'ok']));
  const formVistoria = (campos, fotos) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.append(k, typeof v === 'string' ? v : JSON.stringify(v)); fotos.forEach((b, i) => f.append('photos', new Blob([b], { type: 'image/png' }), `foto-${i + 1}.png`)); return f; };
  D.vistoriaSaida = (await api.post(`/api/frota/veiculos/${c1.id}/vistorias`, formVistoria({ kind: 'saida', use_id: String(D.uso), km: '12450', fuel: '8', items: itensOk, customer_name: k1.name }, [fotoExemplo(0), fotoExemplo(2)]))).id;
  await api.put('/api/rent/regras/0', { fuel_eighth_cents: 5000 });
  await api.post(`/api/frota/usos/${D.uso}/devolucao`, { km_in: 13420, returned_at: dia(det.end_at || T0 + 4 * DIA) });
  const chaves = Object.keys(itensOk);
  const itensDev = { ...itensOk, [chaves.includes('lataria') ? 'lataria' : chaves[0]]: { s: 'avaria', n: 'Risco na porta traseira direita' }, [chaves.includes('estepe') ? 'estepe' : chaves[1]]: 'falta' };
  D.vistoriaDev = (await api.post(`/api/frota/veiculos/${c1.id}/vistorias`, formVistoria({ kind: 'devolucao', use_id: String(D.uso), km: '13420', fuel: '6', items: itensDev, customer_name: k1.name, notes: 'Cliente acompanhou a vistoria.' }, [fotoExemplo(1), fotoExemplo(3), fotoExemplo(5)]))).id;
  if (D.vistoriaDev) {
    const fa = new FormData(); fa.append('signer_name', k1.name); fa.append('assinatura', new Blob([assinaturaExemplo()], { type: 'image/png' }), 'assinatura.png');
    await api.post(`/api/frota/vistorias/${D.vistoriaDev}/assinatura`, fa);
  }
  // as avarias da devolução entram no fechamento, e é a pessoa que informa o valor de cada uma
  const previa = await api.post(`/api/rent/reservas/${D.resv}/fechamento/simular`, { returned_at: det.end_at });
  const valores = Object.fromEntries((previa.lines || []).filter((l) => l.amount_cents == null).map((l, i) => [l.key, i === 0 ? 35000 : 18000]));
  D.fechamento = await api.post(`/api/rent/reservas/${D.resv}/fechamento`, { returned_at: det.end_at, amounts: valores });

  // locação da empresa: carro devolvido, ainda SEM fechamento (é a que aparece em Locações › Fechamento para fechar)
  const pre3 = await api.get(`/api/contracts/precheck/${D.resvEmpresa}`);
  D.contrato3 = await api.post('/api/contracts', { reservation_id: D.resvEmpresa, override_reason: pre3.pending?.length ? 'Documentos conferidos no balcão' : undefined });
  const uso3 = await api.post(`/api/frota/veiculos/${c6.id}/saida`, { kind: 'locacao', reservation_id: D.resvEmpresa, km_out: 5600, start_date: hoje });
  D.uso3 = usoAberto(uso3);
  if (D.uso3) {
    await api.post(`/api/frota/veiculos/${c6.id}/vistorias`, formVistoria({ kind: 'saida', use_id: String(D.uso3), km: '5600', fuel: '8', items: itensOk, customer_name: k6.name }, [fotoExemplo(0)]));
    const det3 = await api.get(`/api/lion/reservations/${D.resvEmpresa}`);
    await api.post(`/api/frota/usos/${D.uso3}/devolucao`, { km_in: 7950, returned_at: dia(det3.end_at || T0 + 14 * DIA) });
    await api.post(`/api/frota/veiculos/${c6.id}/vistorias`, formVistoria({ kind: 'devolucao', use_id: String(D.uso3), km: '7950', fuel: '5', items: itensOk, customer_name: k6.name }, [fotoExemplo(2)]));
  }

  // saída de balcão sem pedido (carro 4): devolução com avaria → rascunho de cobrança de avaria na Frota
  const uso4 = await api.post(`/api/frota/veiculos/${c4.id}/saida`, { kind: 'locacao', customer_name: k4.name, doc: k4.doc, phone: k4.phone, km_out: 31900, start_date: dia(agora() - 3 * DIA), link_justification: 'Locação de balcão registrada à mão' });
  D.uso4 = usoAberto(uso4);
  if (D.uso4) {
    await api.post(`/api/frota/veiculos/${c4.id}/vistorias`, formVistoria({ kind: 'saida', use_id: String(D.uso4), km: '31900', fuel: '8', items: itensOk, customer_name: k4.name }, [fotoExemplo(2)]));
    await api.post(`/api/frota/usos/${D.uso4}/devolucao`, { km_in: 32480, returned_at: hoje });
    D.vistoriaAvulsa = (await api.post(`/api/frota/veiculos/${c4.id}/vistorias`, formVistoria({ kind: 'devolucao', use_id: String(D.uso4), km: '32480', fuel: '7', items: itensDev, customer_name: k4.name }, [fotoExemplo(1), fotoExemplo(3)]))).id;
    if (D.vistoriaAvulsa) {
      const fb = new FormData(); fb.append('signer_name', k4.name); fb.append('assinatura', new Blob([assinaturaExemplo()], { type: 'image/png' }), 'assinatura.png');
      await api.post(`/api/frota/vistorias/${D.vistoriaAvulsa}/assinatura`, fb);
      await api.post(`/api/frota/vistorias/${D.vistoriaAvulsa}/cobranca`, {});
    }
  }

  // carro 2 locado agora (para a ficha "locado" e o botão Registrar devolução), carro 5 em manutenção
  const uso2 = await api.post(`/api/frota/veiculos/${c2.id}/saida`, { kind: 'locacao', reservation_id: D.resvAprovada, km_out: 23110, start_date: hoje });
  D.uso2 = usoAberto(uso2);
  if (D.uso2) await api.post(`/api/frota/veiculos/${c2.id}/vistorias`, formVistoria({ kind: 'saida', use_id: String(D.uso2), km: '23110', fuel: '8', items: itensOk, customer_name: k2.name }, [fotoExemplo(2)]));

  // ---------------------------------------------------------------- multa, ordem de serviço e requisição de compra
  D.multa = (await api.post('/api/frota/multas', { plate: c1.plate, infraction_date: hoje, ait: 'AIT-EXEMPLO-001', amount: '195,23', organ: 'DETRAN-MT', code: '745-50', description: 'Transitar em velocidade superior à máxima em até 20%', notified_at: hoje, due_date: dia(agora() + 25 * DIA) })).id;
  await api.post('/api/frota/multas', { plate: c4.plate, infraction_date: dia(agora() - 20 * DIA), ait: 'AIT-EXEMPLO-002', amount: '130,16', organ: 'SEMOB Cuiabá', code: '554-12', description: 'Estacionar em desacordo com a sinalização', notified_at: dia(agora() - 5 * DIA), due_date: dia(agora() + 10 * DIA) });
  const os = await api.post('/api/manutencao/os', { vehicle_id: c5.id, kind: 'preventiva', km: '54.300', problem: 'Revisão dos 50 mil km: troca de óleo, filtros e pastilhas', supplier_name: 'Oficina Exemplo Ltda', supplier_doc: CNPJ_OFICINA });
  D.os = os.id;
  if (os.id) {
    await api.put(`/api/manutencao/os/${os.id}/itens`, { items: [{ kind: 'servico', description: 'Mão de obra da revisão', qty: '1', unit: '280,00' }, { kind: 'peca', description: 'Filtro de óleo', qty: '1', unit: '58,00' }, { kind: 'peca', description: 'Óleo 5W30 (litro)', qty: '4', unit: '46,00' }, { kind: 'peca', description: 'Jogo de pastilhas dianteiras', qty: '1', unit: '189,00' }] });
    const enviada = await api.post(`/api/manutencao/os/${os.id}/enviar`, {});
    await api.post(`/api/manutencao/os/${os.id}/aprovar`, { total_cents: enviada.total_cents });
    await api.post(`/api/manutencao/os/${os.id}/iniciar`, { expected_return: dia(agora() + 4 * DIA) });
  }
  const os3 = await api.post('/api/manutencao/os', { vehicle_id: c4.id, kind: 'corretiva', km: '32.480', problem: 'Funilaria: risco na porta traseira direita', supplier_name: 'Funilaria Modelo Ltda', supplier_doc: CNPJ_FORNECEDOR });
  if (os3.id) {
    await api.put(`/api/manutencao/os/${os3.id}/itens`, { items: [{ kind: 'servico', description: 'Funilaria e pintura da porta', qty: '1', unit: '650,00' }] });
    await api.post(`/api/manutencao/os/${os3.id}/enviar`, {});
  }
  const os2 = await api.post('/api/manutencao/os', { vehicle_id: c3.id, kind: 'corretiva', km: '8.020', problem: 'Barulho na suspensão dianteira', supplier_name: 'Oficina Exemplo Ltda', supplier_doc: CNPJ_OFICINA });
  D.os2 = os2.id;
  const req = await api.post('/api/compras/pedidos', { title: 'Pneus para a frota', items: [{ description: 'Pneu 175/70 R14', qty: 8, unit: '320,00' }, { description: 'Válvula de pneu', qty: 8, unit: '6,50' }] });
  D.requisicao = req.id;
  if (req.id) {
    const linhas = req.items || [];
    const precos = (a, b) => Object.fromEntries(linhas.map((l, i) => [l.id, i === 0 ? a : b]));
    const q1 = await api.post(`/api/compras/pedidos/${req.id}/cotacoes`, { supplier_name: 'Pneus Exemplo Comércio Ltda', supplier_doc: CNPJ_FORNECEDOR, prices: precos('298,00', '6,00') });
    await api.post(`/api/compras/pedidos/${req.id}/cotacoes`, { supplier_name: 'Autopeças Modelo Ltda', supplier_doc: CNPJ_OFICINA, prices: precos('312,00', '5,50') });
    D.cotacao = (q1.quotes || [])[0]?.id;
  }
  // requisição que já andou até o pedido de compra (falta só receber)
  const req3 = await api.post('/api/compras/pedidos', { title: 'Filtros e óleo para as revisões', items: [{ description: 'Filtro de óleo', qty: 10, unit: '58,00' }, { description: 'Óleo 5W30 (litro)', qty: 40, unit: '46,00' }] });
  D.pedidoCompra = req3.id;
  if (req3.id) {
    const l3 = req3.items || [];
    const c3q = await api.post(`/api/compras/pedidos/${req3.id}/cotacoes`, { supplier_name: 'Autopeças Modelo Ltda', supplier_doc: CNPJ_OFICINA, prices: Object.fromEntries(l3.map((l, i) => [l.id, i === 0 ? '52,00' : '43,50'])), delivery_days: 3, payment_terms: '28 dias' });
    const escolhida = (c3q.quotes || [])[0]?.id;
    if (escolhida) {
      await api.post(`/api/compras/pedidos/${req3.id}/cotacoes/${escolhida}/escolher`, { justification: 'Menor preço e entrega em 3 dias' });
      const env3 = await api.post(`/api/compras/pedidos/${req3.id}/enviar`, {});
      await api.post(`/api/compras/pedidos/${req3.id}/aprovar`, { rev: env3.rev, note: 'Dentro do orçamento de manutenção' });
      await api.post(`/api/compras/pedidos/${req3.id}/emitir`, {});
    }
  }
  await api.post('/api/cobranca/regua/sugerida', {}); // etapas sugeridas da régua (a régua continua desligada)
  // 217: o texto sugerido das etapas cita o nome de verdade da empresa; na imagem entra o da empresa fictícia
  for (const e of (await api.get('/api/cobranca/regua')).steps || []) {
    if (/SAL Locadora/.test(e.message || '')) await api.put(`/api/cobranca/regua/etapas/${e.id}`, { message: e.message.replace(/SAL Locadora/g, 'Locadora Exemplo') });
  }
  await api.post('/api/compras/pedidos', { title: 'Material de limpeza dos carros', items: [{ description: 'Shampoo automotivo 5 L', qty: 4, unit: '39,90' }, { description: 'Pano de microfibra', qty: 20, unit: '7,90' }] });
  D.local = (await api.post('/api/compras/locais', { name: 'Almoxarifado da matriz', unit_id: D.un1 })).id;
  for (const [code, description, category, minimo] of [['PN-17570', 'Pneu 175/70 R14', 'pneu', 8], ['FO-001', 'Filtro de óleo', 'peca', 6], ['OL-5W30', 'Óleo 5W30 (litro)', 'peca', 20], ['TR-01', 'Triângulo de sinalização', 'acessorio', 4]]) {
    const it = await api.post('/api/compras/itens', { code, description, unit: 'un', category, min_qty: minimo });
    if (it.id) await api.post('/api/compras/movimentos/entrada', { item_id: it.id, location_id: D.local, qty: code === 'FO-001' ? 3 : minimo + 6, unit_cost: code.startsWith('PN') ? '300,00' : '40,00' });
  }

  // ---------------------------------------------------------------- financeiro e faturamento
  D.conta = (await api.post('/api/caixa/contas', { name: 'Banco Exemplo — conta movimento', type: 'conta_corrente', entity_id: D.ent, opening_balance: '25.000,00', opening_date: mes1 })).id;
  D.fatura = await api.post('/api/faturamento/faturas', { entity_id: D.ent, customer_doc: k1.doc, contract_number: D.contrato?.number, plate: c1.plate, due_date: dia(agora() + 7 * DIA), items: [{ description: 'Locação — diárias, km e proteção', qty: 1, unit: ((det.approved_total_cents || 98000) / 100).toFixed(2) }] });
  await api.post('/api/faturamento/faturas', { entity_id: D.ent, customer_doc: k6.doc, due_date: dia(agora() + 15 * DIA), items: [{ description: 'Locação mensal — Fiat Strada', qty: 2, unit: '3200.00' }] });
  const receber = [[k2, 'Locação — sinal da reserva', '450,00', 5], [k3, 'Locação atrasada — diárias extras', '620,00', -12], [k6, 'Mensalidade da frota — parcela 3/12', '6.400,00', 2]];
  for (const [cli, description, amount, dias] of receber) await api.post('/api/financeiro/lancamentos', { audience: 'cliente', doc: cli.doc, name: cli.name, description, amount, due_date: dia(agora() + dias * DIA) });
  const pagar = [['Oficina Exemplo Ltda', CNPJ_OFICINA, 'Revisão do EXE5E05', '711,00', 9], ['Pneus Exemplo Comércio Ltda', CNPJ_FORNECEDOR, 'Pneus para a frota', '2.432,00', 20], ['Seguradora Modelo S.A.', CNPJ_CLIENTE, 'Seguro da frota — parcela 4/10', '1.980,00', -3]];
  for (const [name, doc, description, amount, dias] of pagar) await api.post('/api/financeiro/lancamentos', { audience: 'fornecedor', doc, name, description, amount, due_date: dia(agora() + dias * DIA) });

  // ---------------------------------------------------------------- Fleet (contrato master de frota para empresa)
  const master = await api.post('/api/fleet-master/masters', { entity_id: D.ent, kind: 'fleet', charge_km_excess: 1, customer_name: k6.name, customer_doc: k6.doc, customer_email: 'frota@empresaexemplo.example', renewal_type: 'mes_cheio', unit_id: D.un1 });
  D.master = master.id;
  if (master.id) {
    const comItem = await api.post(`/api/fleet-master/filhos/itens/${master.id}`, { model_name: 'Fiat Strada', qty: 2, period_cents: 320000, km_cents: 150, franchise_km: 3000, extra_hour_cents: 2000, pickup_location: 'Matriz Cuiabá', equipment: ['Rastreador', 'Película'] });
    const item = (comItem.itens || [])[0];
    if (item) {
      await api.post(`/api/fleet-master/filhos/servicos/${item.id}`, { description: 'Seguro para terceiros', unit_cents: 9000, qty: 1 });
      for (const [carro, driver_name] of [[c7, 'Motorista Exemplo Um'], [c8, 'Motorista Exemplo Dois']]) await api.post(`/api/fleet-master/filhos/veiculos/${item.id}`, { plate: carro.plate, driver_name });
    }
    await api.post(`/api/fleet-master/filhos/pagamentos/${master.id}`, { method: 'boleto', installments: 1, weekend_rule: 'postergar', principal: 1 });
    const cheio = await api.get(`/api/fleet-master/masters/${master.id}`);
    const placas = ((cheio.itens || [])[0]?.vehicles || []).map((v) => v.id);
    const inicio = `${dia(agora() - 35 * DIA)}T10:00`;
    const gerados = await api.post(`/api/fleet-master/masters/${master.id}/gerar-contratos`, { start_at: inicio, vehicles: placas, gerar_movimentacao: 1, movement_at: inicio });
    D.fleetContratos = gerados.created || [];
  }

  // ---------------------------------------------------------------- Patrimônio da frota: financiamento (alienação)
  const tipo = await api.post('/api/frota-patrimonio/alienacao/tipos', { name: 'CDC — financiamento de veículo', nature_principal: 'Financiamento de veículos', nature_interest: 'Juros de financiamento', weekend_friday: 1 });
  if (tipo.id) {
    const al = await api.post('/api/frota-patrimonio/alienacao', { type_id: tipo.id, number: 'FIN-EXEMPLO-001', amortization: 'price', supplier_doc: CNPJ_FORNECEDOR, supplier_name: 'Banco Exemplo S.A.', n_installments: 24, first_due: dia(agora() + 20 * DIA), start_date: hoje, payment_method: 'boleto', rate: '1,2', has_down: 1, down_value: '20.000,00', down_due: dia(agora() + 5 * DIA), iof_value: '650,00', vehicles: [{ vehicle_id: c3.id, value: '78000' }, { vehicle_id: c5.id, value: '165000' }] });
    D.alienacao = al.id ?? al.contract?.id;
    if (D.alienacao) await api.post(`/api/frota-patrimonio/alienacao/${D.alienacao}/gerar-pagamentos`, {});
  }

  // ---------------------------------------------------------------- Cadastros LOCAVIA: tabelas de apoio
  for (const n of ['Loja Cuiabá', 'Vendas corporativas', 'Site']) await api.post('/api/locavia-186/tabelas/canal_venda', { name: n });
  for (const n of ['Site', 'Telefone', 'Balcão', 'WhatsApp']) await api.post('/api/locavia-186/tabelas/origem_reserva', { name: n });
  for (const n of ['Preço', 'Sem carro na categoria', 'Documentação incompleta']) await api.post('/api/locavia-186/tabelas/ocorrencia_negativa', { name: n });
  const motivos = await api.get('/api/locavia-186/tabelas/ocorrencia_negativa');
  if (Array.isArray(motivos) && motivos[0]) await api.post('/api/locavia-186/ocorrencias', { kind: 'desistencia', reason_id: motivos[0].id, customer_name: 'Cliente Exemplo Cinco', notes: 'Achou o valor alto para o período' });

  // ---------------------------------------------------------------- frente 205: funil, sinistro e rascunho de fatura do Fleet
  // (o QA de telas abre a ficha de cada um; o Manual mostra o Funil e os Rascunhos do Fleet preenchidos)
  const oportunidades = [[k5, 'Locação mensal de camionete', 'proposta', 640000, 6], [k3, 'Carro reserva para viagem de férias', 'novo', 98000, 12], [k6, 'Ampliação da frota — mais dois carros', 'negociacao', 768000, 20], [k4, 'Sedan para evento de fim de ano', 'qualificacao', 132000, 9]];
  D.oportunidades = [];
  for (const [cli, title, stage, value_cents, dias] of oportunidades) D.oportunidades.push((await api.post('/api/crm/opportunities', { customer_id: cli.id, title, stage, value_cents, expected_close: dia(agora() + dias * DIA), owner_id: D.usuarios['bruno.vendedor'] })).id);
  D.sinistro = (await api.post('/api/sinistros/sinistros', { vehicle_id: c4.id, kind: 'colisao', description: 'Colisão traseira leve no estacionamento, sem feridos', occurred_date: hoje, occurred_time: '09:30', place: 'Avenida das Flores, em frente ao número 500 — Centro', driver_name: k4.name })).id;
  const contratinho = (D.fleetContratos || []).map((c) => c?.id ?? c)[0];
  if (contratinho) {
    await api.post('/api/fleet-master/calcular', { contracts: [contratinho], km: { [contratinho]: 4200 } });
    await api.post('/api/fleet-master/fechar', { contracts: [contratinho] });
    D.fleetRascunho = ((await api.post('/api/fleet-master/faturar', { contracts: [contratinho] })).drafts || [])[0]?.id;
  }

  // ---------------------------------------------------------------- Assistência 24h e e-mail do sistema (frente 204)
  // Ficam por último: um chamado de exemplo ligado ao cadastro do cliente, e o e-mail do sistema apontado para um
  // endereço que NÃO EXISTE (domínio reservado .example) só para a janela "Enviar por e-mail" aparecer pronta na
  // imagem. Nada é enviado pelas capturas.
  D.chamado = (await api.post('/api/assistencia/chamados', { plate: c3.plate, kind: 'pane', can_drive: '0', location: 'Avenida das Flores, em frente ao número 500 — Centro', description: 'Carro não dá partida', customer_name: k3.name, customer_id: k3.id })).id;
  await api.put('/api/portal/settings', { mail: { host: 'smtp.locadora-exemplo.example', port: 465, secure: true, user: '', from: 'atendimento@locadora-exemplo.example', from_name: 'Locadora Exemplo' } });

  // ---------------------------------------------------------------- frente 206: telas que apareciam vazias nas imagens
  // (lista de espera, bloqueio de vaga, tarefas, lembretes do CRM, abastecimentos e um bem do patrimônio)
  const emDias = (n, hora = '09:00') => `${dia(agora() + n * DIA)}T${hora}`;
  const cat206 = String(D.modelos?.[1]?.category_id ?? D.modelos?.[0]?.category_id ?? 2);
  await api.post('/api/rent/espera', { category_id: cat206, start_at: emDias(9), end_at: emDias(12), customer_name: 'Cliente Exemplo Cinco', customer_phone: '65999990105', customer_doc: '', notes: 'Prefere retirar pela manhã' });
  await api.post('/api/rent/espera', { category_id: cat206, start_at: emDias(15), end_at: emDias(18), customer_name: 'Cliente Exemplo Seis', customer_phone: '65999990106', customer_doc: '', notes: '' });
  await api.post('/api/rent/bloqueios', { category_id: cat206, start_at: emDias(20), end_at: emDias(22), qty: 1, reason: 'Carro separado para evento de cliente' });
  const tarefas206 = [['Ligar para o cliente da reserva de sexta', 'alta', 1, 'ana.atendente'], ['Conferir os documentos do contrato novo', 'normal', 2, 'bruno.vendedor'], ['Levar o carro da revisão para lavar', 'normal', 0, 'carla.frota'], ['Cobrar a fatura vencida do mês', 'urgente', -1, 'diego.financeiro']];
  for (const [title, priority, dias, quem] of tarefas206) await api.post('/api/tarefas', { title, description: '', assignee_id: String(D.usuarios?.[quem] || ''), department_id: '', due_date: dia(agora() + dias * DIA), priority, recurrence: '', link_type: '', link_ref: '' });
  await api.post('/api/crm/reminders', { customer_id: k3.id, text: 'Retornar a ligação sobre a locação das férias', due_at: agora() + 1 * DIA });
  await api.post('/api/crm/reminders', { customer_id: k5.id, text: 'Enviar a proposta da camionete', due_at: agora() + 2 * DIA });
  await api.post('/api/combustivel/abastecimentos', { plate: c1.plate, date: hoje, time: '08:40', km: '18510', liters: '38,5', amount: '231,00', fuel: 'gasolina', station: 'Posto Exemplo Centro', payment: 'cartao' });
  await api.post('/api/combustivel/abastecimentos', { plate: c3.plate, date: dia(agora() - 2 * DIA), time: '17:15', km: '41020', liters: '42,0', amount: '252,00', fuel: 'gasolina', station: 'Posto Exemplo Rodovia', payment: 'cartao' });
  await api.post('/api/patrimonio/bens', { description: 'Elevador automotivo da oficina', acquired_at: dia(agora() - 400 * DIA), acquisition_value: '18.500,00', useful_life_months: 120, location: 'Oficina da matriz' });
  await api.post('/api/patrimonio/bens', { description: 'Computador do balcão de atendimento', acquired_at: dia(agora() - 200 * DIA), acquisition_value: '4.200,00', useful_life_months: 60, location: 'Recepção' });

  // ---------------------------------------------------------------- frente 211: mais telas que apareciam vazias
  // (tarefas do próprio administrador, RH, Jurídico, plano de contas, despesas e cartão, recibo, obrigação fiscal,
  // regra de conciliação, tarifa de assinatura do Fleet, treinamento da Qualidade e uma regional)
  const eu = D.usuarios?.admin || 1;
  for (const [title, priority, dias] of [['Conferir as reservas de amanhã', 'alta', 0], ['Responder o cliente da cotação de sexta', 'normal', 1], ['Renovar o seguro da frota', 'urgente', -1]]) {
    await api.post('/api/tarefas', { title, description: '', assignee_id: String(eu), department_id: '', due_date: dia(agora() + dias * DIA), priority, recurrence: '', link_type: '', link_ref: '' });
  }
  // RH: três colaboradores (o primeiro é o próprio administrador — é o que faz aparecer "Minha área" e "Minhas trilhas")
  const pessoas211 = [['Administrador Exemplo', CPFS[3], 'Gerente administrativo', 600, eu], ['Ana Atendente', CPFS[4], 'Atendente', 420, D.usuarios?.['ana.atendente']], ['Carla Frota', CPFS[5], 'Auxiliar de frota', 250, D.usuarios?.['carla.frota']]];
  D.colaboradores = [];
  for (const [name, cpf, role_title, ha, user_id] of pessoas211) D.colaboradores.push((await api.post('/api/rh/colaboradores', { name, cpf, role_title, admission_date: dia(agora() - ha * DIA), ...(user_id ? { user_id } : {}) })).id);
  // Jurídico, Contabilidade (plano de contas sugerido), Fiscal e Financeiro
  await api.post('/api/juridico/processos', { kind: 'civel', subject: 'Cobrança de avarias de locação (exemplo)' });
  await api.post('/api/contabil/contas/sugerido', {});
  await api.post('/api/fiscal/obrigacoes', { regime: 'simples', name: 'Guia mensal do Simples Nacional', periodicity: 'mensal', due_day: 20 });
  await api.post('/api/financas/regras', { name: 'Tarifa bancária', pattern: 'TARIFA', description: 'Tarifa bancária do mês' });
  await api.post('/api/faturamento/recibos', { amount: '350,00', payer_name: k1.name, description: 'Sinal da locação de exemplo' });
  await api.post('/api/faturamento/recibos', { amount: '120,00', payer_name: k3.name, description: 'Diária extra de exemplo' });
  // Despesas: cartão da empresa em nome do administrador e um pedido de reembolso com comprovante, já enviado para aprovação
  await api.post('/api/financas/cartoes', { name: 'Cartão Exemplo — Comercial', closing_day: 25, due_day: 5, holder_user_id: eu, last4: '0000', limit: '5.000,00' });
  const reemb = await api.post('/api/financas/despesas', { kind: 'reembolso', purpose: 'Viagem para entrega de veículo — exemplo' });
  if (reemb.id) {
    const f = new FormData();
    for (const [k, v] of Object.entries({ description: 'Combustível — Posto Exemplo', amount: '180,00', date: dia(agora() - 2 * DIA) })) f.append(k, v);
    f.append('file', new Blob([fotoExemplo(2)], { type: 'image/png' }), 'comprovante-exemplo.png');
    await api.post(`/api/financas/despesas/${reemb.id}/itens`, f);
    await api.post(`/api/financas/despesas/${reemb.id}/enviar`, {});
  }
  // Fleet: tarifa de carro por assinatura
  await api.post('/api/fleet-master/tarifas', { model_name: 'Hatch 1.0', term_months: 12, description: 'Assinatura 12 meses — Hatch', period_description: 'Mensal', caas_description: 'Carro por assinatura com manutenção e seguro inclusos (exemplo).', period_cents: 189000, franchise_km: 1500, km_cents: 90 });
  await api.post('/api/fleet-master/tarifas', { model_name: 'Sedan 1.6', term_months: 24, description: 'Assinatura 24 meses — Sedan', period_description: 'Mensal', caas_description: 'Carro por assinatura com manutenção e seguro inclusos (exemplo).', period_cents: 249000, franchise_km: 2000, km_cents: 110 });
  // Qualidade: um material e uma trilha obrigatória para todos (aparece em "Minhas trilhas")
  const mat = await api.post('/api/qualidade/materiais', { title: 'Como fazer a vistoria de entrega', kind: 'texto', body: 'Passo a passo de exemplo: confira o nível de combustível, fotografe os quatro lados do carro e peça a assinatura do cliente.', hours: '1' });
  const mat2 = await api.post('/api/qualidade/materiais', { title: 'Atendimento ao cliente no balcão', kind: 'texto', body: 'Exemplo: cumprimente, confira o pedido de reserva e explique a proteção escolhida antes de entregar a chave.', hours: '1' });
  await api.post('/api/qualidade/trilhas', { name: 'Integração de quem chega', description: 'Primeiros treinamentos de quem entra na empresa.', items: [mat.id, mat2.id].filter(Boolean), mandatory: 1, deadline_days: 30 });
  // Regional (para o filtro "Regional" da tela inicial, do Financeiro e da Frota)
  await api.post('/api/sistema-176/regionais', { nome: 'Cuiabá e região', descricao: 'Matriz e cidades vizinhas (exemplo)', unidade_ids: [D.un1].filter(Boolean) });
  await api.post('/api/sistema-176/regionais', { nome: 'Várzea Grande', descricao: 'Filial de Várzea Grande (exemplo)', unidade_ids: [D.un2].filter(Boolean) });

  // ---------------------------------------------------------------- frente 214: as últimas telas que apareciam vazias
  // (medição do Fleet, rascunho manual de fatura, vencimentos do Fiscal, lançamentos e balancete da Contabilidade,
  // documentos a vencer e solicitações do RH). Tudo fictício; nada depende de serviço de fora.
  const contratinho2 = (D.fleetContratos || []).map((c) => c?.id ?? c)[1];
  if (contratinho2) {
    await api.post('/api/fleet-master/calcular', { contracts: [contratinho2], km: { [contratinho2]: 3900 } });
    D.fleetMedicao = (await api.post('/api/fleet-master/medicoes', { contracts: [contratinho2] })).id;
  }
  D.rascunhoManual = (await api.post('/api/faturamento/rascunhos', { entity_id: D.ent, customer_doc: k1.doc, customer_name: k1.name, items: [{ description: 'Diária extra de exemplo', qty: 2, unit: '120,00' }] })).id;
  // Fiscal: o calendário de vencimentos só aparece para CNPJ com regime tributário (aqui, um regime de exemplo)
  await api.post(`/api/empresas/${D.ent}/regimes`, { regime: 'simples', valid_from: `${hoje.slice(0, 4)}-01-01` });
  // Contabilidade: um lançamento já lançado (aparece no Balancete) e um rascunho
  await api.post('/api/contabil/lancamentos', { entity_id: D.ent, date: hoje, history: 'Recebimento de locação em dinheiro (exemplo)', doc_ref: 'REC-0001', lancar: 1, lines: [{ account_code: '1.1.1.01', debit: '350,00' }, { account_code: '3.1.01', credit: '350,00' }] });
  await api.post('/api/contabil/lancamentos', { entity_id: D.ent, date: hoje, history: 'Compra de peças para a oficina (exemplo)', lines: [{ account_code: '4.1.01', debit: '711,00' }, { account_code: '2.1.1.01', credit: '711,00' }] });
  // RH: dois documentos vencendo nos próximos dias e uma solicitação do próprio administrador
  if (D.colaboradores?.[1]) await api.post(`/api/rh/colaboradores/${D.colaboradores[1]}/documentos`, { type: 'cnh', number: '00000000000', expires_at: dia(agora() + 12 * DIA) });
  if (D.colaboradores?.[2]) await api.post(`/api/rh/colaboradores/${D.colaboradores[2]}/documentos`, { type: 'certificado', expires_at: dia(agora() + 20 * DIA) });
  await api.post('/api/rh/eu/solicitacoes', { kind: 'declaracao', body: 'Declaração de vínculo para abrir conta no banco (exemplo)' });

  // ---------------------------------------------------------------- frente 217: telas que ainda apareciam vazias nas imagens
  // (alçadas, governança, licitações, plano de licenciamento, marketing, riscos e LGPD, qualidade, orçamento e metas,
  // jurídico, documentos da empresa, recorrente e acordo do financeiro, segmento e restrição do CRM, pneus, plano
  // preventivo, recall e garantia da frota, tarifa de balcão, grupos de despesa e inventários). Tudo inventado.
  // O licenciado de exemplo é cadastrado mais abaixo (frente 223). Ele cria outra empresa no banco, mas a comparação de
  // todas as imagens antes e depois mostrou que só as do próprio módulo de Licenciados mudam.
  const nivel1 = await api.post('/api/alcadas/niveis', { name: 'Gerência', user_ids: [D.usuarios?.['diego.financeiro']].filter(Boolean) });
  const nivel2 = await api.post('/api/alcadas/niveis', { name: 'Diretoria', user_ids: [eu] });
  if (nivel1.id) await api.post('/api/alcadas/regras', { tipo: 'compra', min: '0,00', max: '5.000,00', level1_id: nivel1.id, aprovacoes: 1, notes: 'Compras do dia a dia (exemplo)' });
  if (nivel1.id && nivel2.id) await api.post('/api/alcadas/regras', { tipo: 'compra', min: '5.000,01', max: '', level1_id: nivel1.id, level2_id: nivel2.id, aprovacoes: 2, notes: 'Compras maiores passam também pela diretoria (exemplo)' });
  // Governança: reunião, ações do plano 5W2H e obrigação societária
  await api.post('/api/governanca/reunioes', { title: 'Reunião mensal de diretoria', kind: 'diretoria', date: dia(agora() + 6 * DIA), time: '09:00', location: 'Sala de reuniões da matriz', pauta: 'Resultado do mês\nRenovação da frota\nMetas do próximo mês' });
  await api.post('/api/governanca/acoes', { what: 'Renovar o seguro da frota', why: 'A apólice vence no próximo mês', where_txt: 'Matriz Cuiabá', due_date: dia(agora() + 15 * DIA), who_id: D.usuarios?.['diego.financeiro'] || eu, how: 'Pedir três cotações e levar para a diretoria', cost: '12.000,00' });
  await api.post('/api/governanca/acoes', { what: 'Treinar a equipe do balcão na vistoria', why: 'Reduzir divergência na devolução', where_txt: 'Filial Várzea Grande', due_date: dia(agora() + 30 * DIA), who_id: D.usuarios?.['carla.frota'] || eu, how: 'Aplicar a trilha de integração' });
  await api.post('/api/governanca/obrigacoes', { title: 'Reunião anual de sócios para aprovar as contas', category: 'outra', due_date: dia(agora() + 45 * DIA), alert_days: 30, owner_id: eu, base_info: 'Contrato social (exemplo)' });
  // Licitações: uma licitação em andamento, um contrato público e duas certidões
  await api.post('/api/licitacoes/licitacoes', { organ: 'Prefeitura Municipal de Exemplo', modality: 'Pregão eletrônico', number: 'PE 001/EXEMPLO', object: 'Locação de veículos sem motorista (exemplo)', platform: 'Portal de compras de exemplo', session_at: `${dia(agora() + 5 * DIA)}T09:00`, proposal_due: `${dia(agora() + 4 * DIA)}T18:00`, months: 12, estimated: '480.000,00', our: '452.000,00', vehicles: 6, owner_id: eu });
  await api.post('/api/licitacoes/contratos', { organ: 'Secretaria Estadual de Exemplo', number: 'CT 010/EXEMPLO', object: 'Locação de quatro camionetes (exemplo)', start_date: dia(agora() - 200 * DIA), end_date: dia(agora() + 165 * DIA), total: '384.000,00', monthly: '32.000,00', vehicles: 4, inspector_name: 'Fiscal Exemplo', payment_days: 30 });
  await api.post('/api/licitacoes/certidoes', { kind: 'federal', issuer: 'Receita Federal (exemplo)', number: 'CERT-EXEMPLO-001', issued_at: dia(agora() - 170 * DIA), valid_until: dia(agora() + 10 * DIA) });
  await api.post('/api/licitacoes/certidoes', { kind: 'fgts', issuer: 'Caixa (exemplo)', number: 'CERT-EXEMPLO-002', issued_at: dia(agora() - 5 * DIA), valid_until: dia(agora() + 25 * DIA) });
  await api.post('/api/licenciamento/planos', { name: 'Plano Exemplo Essencial', description: 'Plano de exemplo para o Manual', max_users: 10, max_vehicles: 50, max_units: 2 });
  // Marketing: campanha, cupom e calendário de publicações
  const campanha = await api.post('/api/marketing/campanhas', { name: 'Campanha de férias (exemplo)', channel: 'instagram', starts_at: dia(agora() - 10 * DIA), ends_at: dia(agora() + 20 * DIA), budget: '1.500,00' });
  await api.post('/api/marketing/cupons', { code: 'EXEMPLO10', kind: 'pct', pct: '10', valid_from: dia(agora() - 10 * DIA), valid_until: dia(agora() + 20 * DIA), max_uses: 50, ...(campanha.id ? { campaign_id: campanha.id } : {}) });
  await api.post('/api/marketing/calendario', { date: dia(agora() + 2 * DIA), channel: 'instagram', title: 'Dicas para a viagem de férias', status: 'agendado', owner_id: D.usuarios?.['ana.atendente'] || eu });
  await api.post('/api/marketing/calendario', { date: dia(agora() + 5 * DIA), channel: 'site', title: 'Como funciona a proteção do carro', status: 'ideia' });
  // Compliance: dois riscos, um incidente e um pedido de titular (LGPD)
  await api.post('/api/compliance/riscos', { title: 'Carro entregue sem vistoria assinada', description: 'Sem a vistoria de saída assinada, a avaria não pode ser cobrada (exemplo).', category: 'operacional', probability: 3, impact: 4, owner_id: D.usuarios?.['carla.frota'] || eu, controls: 'Vistoria com fotos e assinatura na tela antes de entregar a chave.', review_months: 6 });
  await api.post('/api/compliance/riscos', { title: 'Documento de cliente enviado para a pessoa errada', category: 'lgpd', probability: 2, impact: 5, owner_id: eu, controls: 'Conferir o número antes de enviar; documentos só pela ficha.', review_months: 12 });
  await api.post('/api/compliance/incidentes', { title: 'E-mail com contrato enviado ao destinatário errado (exemplo)', occurred_at: dia(agora() - 3 * DIA), detected_at: dia(agora() - 2 * DIA), description: 'Um contrato de exemplo foi enviado para o endereço de outro cliente.', data_affected: 'Nome e CPF de exemplo', subjects_count: 1, severity: 'media', measures: 'Pedido de exclusão ao destinatário e reforço da conferência.' });
  await api.post('/api/seguranca/lgpd/pedidos', { tipo: 'acesso', titular_nome: 'Cliente Exemplo Dois', titular_doc: k2.doc, canal: 'email', descricao: 'Pede cópia dos dados do cadastro (exemplo)' });
  // Qualidade: um POP, uma não conformidade e um treinamento externo
  const formDe = (campos) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) if (v != null) f.append(k, String(v)); return f; };
  await api.post('/api/qualidade/pops', formDe({ title: 'Entrega do carro ao cliente', code: 'POP-EXEMPLO-01', body: 'Passo a passo de exemplo: conferir o pedido, fazer a vistoria com fotos, colher a assinatura e entregar a chave.' }));
  await api.post('/api/qualidade/ncs', { title: 'Carro entregue sem lavar', description: 'Cliente reclamou de carro entregue sujo (exemplo).', origin: 'reclamacao_cliente', severity: 'media', responsible_id: D.usuarios?.['carla.frota'] || eu, due_date: dia(agora() + 7 * DIA) });
  await api.post('/api/qualidade/externos', formDe({ user_id: D.usuarios?.['carla.frota'] || eu, title: 'Direção defensiva', provider: 'Escola Exemplo', modality: 'externo', hours: '8', done_at: dia(agora() - 30 * DIA), expires_at: dia(agora() + 335 * DIA) }));
  // Orçamento e metas: centros de custo, um orçamento aprovado (receita e duas despesas) e duas metas do mês
  for (const [code, name] of [['ADM', 'Administrativo'], ['FROTA', 'Frota e oficina'], ['COM', 'Comercial']]) await api.post('/api/orcamento/centros', { code, name });
  const orc = await api.post('/api/orcamento/versoes', { year: Number(hoje.slice(0, 4)), name: 'Orçamento de exemplo' });
  const catsOrc = (await api.get('/api/orcamento/meta')).categories || [];
  const receitaOrc = catsOrc.find((c) => c.kind === 'receita' && c.parent_id) || catsOrc.find((c) => c.kind === 'receita');
  if (orc.id && receitaOrc) {
    const linhas = [{ category_id: receitaOrc.id, values: Array(12).fill('60.000,00') }, ...catsOrc.filter((c) => c.kind === 'despesa' && c.parent_id).slice(0, 2).map((c, i) => ({ category_id: c.id, values: Array(12).fill(i ? '9.000,00' : '18.000,00') }))];
    const comLinhas = await api.put(`/api/orcamento/versoes/${orc.id}/linhas`, { rows: linhas });
    await api.post(`/api/orcamento/versoes/${orc.id}/aprovar`, { confirm_total_cents: comLinhas.total_cents });
  }
  await api.post('/api/bi/metas', { indicator: 'contratos', scope: 'empresa', month: hoje.slice(0, 7), target: '12' });
  await api.post('/api/bi/metas', { indicator: 'ocupacao', scope: 'empresa', month: hoje.slice(0, 7), target: '75' });
  // Jurídico: contrato com fornecedor, modelo de notificação, feriado local e prazo, audiência e custo do processo de exemplo
  await api.post('/api/juridico/contratos-terceiros', { kind: 'servico', counterparty: 'Oficina Exemplo Ltda', object: 'Manutenção preventiva e corretiva da frota (exemplo)', start_date: dia(agora() - 300 * DIA), end_date: dia(agora() + 65 * DIA), value: '2.500,00', value_period: 'mensal', auto_renew: 0, notice_days: 30 });
  await api.post('/api/juridico/modelos', { name: 'Notificação de cobrança (exemplo)', body: 'Prezado(a) {{notificado.nome}},\n\nConsta em aberto o valor de {{debito.total}}, referente a:\n{{debito.lista}}\n\nPedimos o pagamento em até {{debito.prazo_pagamento}}.' });
  await api.post('/api/juridico/feriados', { date: `${ano + 1}-04-08`, description: 'Aniversário de Cuiabá (feriado municipal)' });
  const processo = ((await api.get('/api/juridico/processos')).list || [])[0]?.id;
  if (processo) {
    await api.post(`/api/juridico/processos/${processo}/prazos`, { title: 'Contestação', due_date: dia(agora() + 9 * DIA) });
    await api.post(`/api/juridico/processos/${processo}/audiencias`, { kind: 'conciliacao', date: dia(agora() + 21 * DIA), time: '14:00', place: 'Fórum de Exemplo — sala 2' });
    await api.post(`/api/juridico/processos/${processo}/custos`, { kind: 'custas', direction: 'pagar', description: 'Custas iniciais (exemplo)', amount: '320,00', date: dia(agora() - 5 * DIA) });
  }
  // Documentos da empresa: pastas sugeridas, um modelo e três documentos com validade (dois vencendo)
  await api.post('/api/ged/pastas/sugeridas', {});
  await api.post('/api/ged/modelos', { name: 'Declaração de quitação (exemplo)', category: 'declaracao', body: '{{empresa.razao}} declara que {{campo.cliente}} não possui débitos em aberto nesta data.' });
  const pastas217 = (await api.get('/api/ged/pastas')).list || [];
  const pasta = (n) => pastas217.find((p) => p.name === n)?.id;
  await api.post('/api/ged/documentos', formDe({ title: 'Alvará de funcionamento da matriz (exemplo)', category: 'alvara_licenca', folder_id: pasta('Licenças e alvarás'), issued_at: dia(agora() - 340 * DIA), expires_at: dia(agora() + 25 * DIA), responsible_id: eu }));
  await api.post('/api/ged/documentos', formDe({ title: 'Contrato do pátio de veículos (exemplo)', category: 'contrato_imovel', folder_id: pasta('Imóveis'), counterparty: 'Imobiliária Exemplo Ltda', issued_at: dia(agora() - 200 * DIA), expires_at: dia(agora() + 165 * DIA) }));
  await api.post('/api/ged/documentos', formDe({ title: 'Apólice do seguro do prédio (exemplo)', category: 'apolice', folder_id: pasta('Seguros'), counterparty: 'Seguradora Modelo S.A.', issued_at: dia(agora() - 350 * DIA), expires_at: dia(agora() + 12 * DIA) }));
  // Financeiro: uma conta recorrente e uma proposta de acordo (a cobrança vencida do Cliente Exemplo Três, em duas vezes)
  await api.post('/api/financeiro/recorrentes', { audience: 'fornecedor', doc: CNPJ_OFICINA, name: 'Oficina Exemplo Ltda', description: 'Contrato mensal de manutenção (exemplo)', amount: '2.500,00', due_day: 10, start_month: hoje.slice(0, 7), auto: 0, visible: 1 });
  const vencidas = ((await api.get(`/api/financeiro/lancamentos?status=aberto&audience=cliente&doc=${k3.doc}`)).list || []).filter((e) => !['faturamento', 'acordo'].includes(e.source));
  if (vencidas.length) await api.post('/api/cobranca/acordos', { entry_ids: vencidas.map((e) => e.id), incluir_encargos: false, desconto: '', entrada: '', parcelas: 2, first_due: dia(agora() + 10 * DIA), notes: 'Cliente pediu para dividir em duas vezes (exemplo)' });
  // CRM: um segmento e uma restrição aguardando decisão
  await api.post('/api/crm/segmentos', { name: 'Clientes de Cuiabá', description: 'Clientes com cadastro em Cuiabá (exemplo)', filters: { city: 'Cuiabá' } });
  await api.post(`/api/crm/customers/${k5.id}/restricoes`, { category: 'documentacao', reason: 'Comprovante de endereço divergente do cadastro (exemplo)' });
  // Frota: pneus, plano de manutenção preventiva, campanha de recall e garantia de peça
  for (const code of ['PNEU-EXEMPLO-01', 'PNEU-EXEMPLO-02']) await api.post('/api/frota/pneus', { code, brand: 'Marca Exemplo', model: '175/70 R14', size: '175/70 R14' });
  await api.post('/api/frota/preventiva/planos', { name: 'Hatch 1.0 (exemplo)', items: [{ name: 'Troca de óleo e filtro', every_km: 10000, every_months: 12 }, { name: 'Alinhamento e balanceamento', every_km: 10000 }, { name: 'Pastilhas de freio', every_km: 30000 }] });
  await api.post('/api/frota/recalls', { title: 'Recall do airbag do passageiro (exemplo)', brand: 'Chevrolet', model: 'Onix', description: 'Campanha de exemplo para o Manual.' });
  await api.post('/api/frota/garantias', { vehicle_id: c5.id, description: 'Jogo de pastilhas dianteiras', kind: 'peca', months: 3, km_limit: 10000, supplier_name: 'Oficina Exemplo Ltda' });
  // Cadastros LOCAVIA: tarifa de balcão; Patrimônio da frota: grupos de despesa; inventários do estoque e do patrimônio
  const canais217 = await api.get('/api/locavia-186/tabelas/canal_venda');
  await api.post('/api/locavia-187/tarifas', { name: 'Balcão', channel_id: (Array.isArray(canais217) ? canais217 : [])[0]?.id, valid_from: mes1 });
  for (const [name, code] of [['Manutenção', 'MAN'], ['Documentação e taxas', 'DOC'], ['Combustível', 'COMB']]) await api.post('/api/frota-patrimonio/aux/grupos', { name, code, active: 1 });
  if (D.local) await api.post('/api/compras/inventarios', { location_id: D.local });
  await api.post('/api/patrimonio/inventarios', { title: 'Inventário geral (exemplo)' });

  // ---------------------------------------------------------------- frente 223: as 17 telas que ainda apareciam vazias
  // (prorrogação e troca de categoria aguardando decisão, contrato a vencer, disparo agendado, movimentação rateada,
  // cliente com conta vencida e notificação, licenciado, lote de migração, NF de entrada, carro à venda e fornecedores
  // do site) e a sessão de exemplo das duas páginas do site. Tudo inventado; nada sai do computador: o disparo fica
  // agendado para daqui a semanas e o banco temporário é apagado no fim, sem WhatsApp nem e-mail ligados.
  // Fica ANTES das conversas de exemplo para a lista da Auditoria continuar terminando nos mesmos registros.
  const [extra1, extra2] = D.resvExtras || [];
  if (extra1?.id) await api.post(`/api/rent/reservas/${extra1.id}/prorrogacoes`, { new_end_at: `${dia(extra1.fim + 2 * DIA)}T18:00`, reason: 'Cliente pediu mais dois dias para voltar da viagem (exemplo)' });
  const maior = (D.modelos || []).find((x) => x.category_id === D.catSedan && x.category_id !== extra2?.category_id) || (D.modelos || []).find((x) => x.category_id !== extra2?.category_id);
  if (extra2?.id && maior) await api.post(`/api/rent/reservas/${extra2.id}/trocas`, { model_id: maior.id, reason: 'Cliente pediu um carro maior para a viagem (exemplo)' });
  // Contrato a vencer: o contrato da locação em andamento (Cliente Exemplo Dois) recebe a via assinada — só contrato
  // aceito ou assinado entra em "A vencer". O "arquivo assinado" é o desenho de exemplo, não um documento.
  if (D.contrato2?.id) {
    const fAss = new FormData(); fAss.append('file', new Blob([fotoExemplo(3)], { type: 'image/png' }), 'contrato-assinado-exemplo.png');
    await api.post(`/api/contracts/${D.contrato2.id}/signed`, fAss);
  }
  // Disparos: um disparo agendado (não é enviado: a data é futura e o banco temporário não tem WhatsApp ligado)
  await api.post('/api/broadcasts', { name: 'Horário de atendimento no feriado (exemplo)', bodies: ['Olá! A Locadora Exemplo atende em horário especial no feriado. Consulte os horários antes de retirar ou devolver o carro.'], audience: { type: 'recent', days: 90 }, send_at: `${dia(agora() + 20 * DIA)}T09:00`, optout_footer: true });
  // Financeiro › Rateio: duas saídas na conta de exemplo; a primeira já dividida entre dois centros de custo
  const despesaCx = ((await api.get('/api/caixa/categorias')).list || []).find((c) => c.kind === 'despesa' && c.parent_id);
  const mov1 = await api.post('/api/caixa/movimentacoes', { account_id: D.conta, direction: 'saida', amount: '840,00', description: 'Conta de energia da matriz e da oficina (exemplo)', date: dia(agora() - 2 * DIA), ...(despesaCx ? { category_id: despesaCx.id } : {}) });
  await api.post('/api/caixa/movimentacoes', { account_id: D.conta, direction: 'saida', amount: '260,00', description: 'Material de escritório (exemplo)', date: dia(agora() - 1 * DIA), ...(despesaCx ? { category_id: despesaCx.id } : {}) });
  if (mov1.id) await api.put(`/api/financas/rateio/${mov1.id}`, { mode: 'pct', parts: [{ cost_center: 'ADM', pct: '60' }, { cost_center: 'FROTA', pct: '40' }] });
  // Jurídico › Notificações: mais uma conta vencida, há mais de 15 dias, do cliente que JÁ estava em atraso nos dados
  // de exemplo (Cliente Exemplo Três — assim nenhum outro cliente passa a aparecer "em débito"), e a notificação em rascunho
  await api.post('/api/financeiro/lancamentos', { audience: 'cliente', doc: k3.doc, name: k3.name, description: 'Avaria da locação anterior — parcela em atraso (exemplo)', amount: '480,00', due_date: dia(agora() - 34 * DIA) });
  const modeloNotif = ((await api.get('/api/juridico/modelos')).list || [])[0]?.id;
  if (modeloNotif) await api.post('/api/juridico/notificacoes', { doc: k3.doc, template_id: modeloNotif, pay_by: dia(agora() + 10 * DIA) });
  // Licenciados: um licenciado ativo no plano de exemplo, com duas cidades de território
  const planoLic = ((await api.get('/api/licenciamento/planos')).list || [])[0]?.id;
  const licenciado = await api.post('/api/licenciamento/licenciados', { razao_social: 'Licenciado Exemplo Rondonópolis Ltda', nome_fantasia: 'Locadora Exemplo Rondonópolis', cnpj: CNPJ_FORNECEDOR, email: 'contato@licenciado-exemplo.example', telefone: '(66) 99999-0120', responsavel_nome: 'Responsável Exemplo', ...(planoLic ? { plan_id: planoLic, status: 'ativo' } : {}), contract_start: dia(agora() - 200 * DIA), contract_end: dia(agora() + 530 * DIA) });
  if (licenciado.id) await api.post(`/api/licenciamento/licenciados/${licenciado.id}/territorios`, { uf: 'MT', cidades: ['Rondonópolis', 'Primavera do Leste'] });
  // Migração: um lote de contratos antigos (três linhas inventadas), simulado e gravado só como histórico
  const planilha = ['Número do contrato;Situação;CPF/CNPJ;Placa;Retirada;Devolução;Valor total;Observações',
    `1001;encerrado;${k2.doc};${c7.plate};10/01/2025;17/01/2025;1.260,00;Contrato de exemplo do sistema antigo`,
    `1002;encerrado;${k3.doc};${c8.plate};03/03/2025;10/03/2025;1.190,00;Contrato de exemplo do sistema antigo`,
    `1003;cancelado;${k5.doc};${c7.plate};05/05/2025;09/05/2025;720,00;Contrato de exemplo do sistema antigo`].join('\r\n');
  const fLote = new FormData(); fLote.append('entity', 'contratos'); fLote.append('notes', 'Contratos antigos de exemplo'); fLote.append('file', new Blob([planilha], { type: 'text/csv' }), 'contratos-antigos-exemplo.csv');
  const lote = await api.post('/api/migracao/lotes', fLote);
  if (lote.id) { await api.post(`/api/migracao/lotes/${lote.id}/simular`, {}); await api.post(`/api/migracao/lotes/${lote.id}/importar`, { confirmacao: 'IMPORTAR' }); }
  // Patrimônio da frota: uma NF de entrada lançada à mão (sem gerar contas a pagar) e um carro antigo à venda, com a venda aberta
  await api.post('/api/frota-patrimonio/nf-entrada', { entity_id: D.ent, number: '1234', series: '1', supplier_doc: CNPJ_OFICINA, supplier_name: 'Autopeças Modelo Ltda', issue_date: dia(agora() - 3 * DIA), entry_date: dia(agora() - 2 * DIA), doc_value: '2.260,00', product_type: 'produto', nature_text: 'Compra de peças para a oficina (exemplo)', items: [{ description: 'Filtro de óleo', qty: '10', unit: '52,00' }, { description: 'Óleo 5W30 (litro)', qty: '40', unit: '43,50' }] });
  const carroVenda = await api.post('/api/frota/veiculos', { plate: 'EXE9J09', brand: 'Volkswagen', model: 'Gol', year: 2020, color: 'Prata', km: 98700, category: 'Popular', unit_id: D.un1, purchase: '52.000,00', purchase_date: '2020-03-10', renavam: '00909099887', ipva_due: `${ano + 1}-03-31`, licensing_due: `${ano + 1}-06-30`, insurance_due: `${ano + 1}-08-15` });
  if (carroVenda.id) {
    const desm = await api.post('/api/frota/desmobilizacao', { vehicle_id: carroVenda.id, reason: 'venda', motive: 'Carro com mais de 90 mil km: renovação da frota (exemplo)', asking: '46.000,00' });
    if (desm.id) {
      await api.post(`/api/frota-patrimonio/desmobilizacao/${desm.id}/liberar-venda`, { justification: 'Checagens feitas no pátio; documentos em ordem (exemplo)' });
      await api.post('/api/frota-patrimonio/vendas', { entity_id: D.ent, customer_doc: k5.doc, customer_name: k5.name, items: [{ vehicle_id: carroVenda.id, value: '45.000,00' }] });
    }
  }
  // 227: duas vendas APROVADAS, com vendedor e tipo de mídia, para os relatórios de seminovos do 📊 BI (por vendedor e por
  // mídia só somam as aprovadas). A aprovação gera a conta a receber em rascunho, como na venda de verdade.
  const equipe227 = await api.get('/api/users');
  const vendedor227 = (Array.isArray(equipe227) ? equipe227 : []).find((u) => u.username === 'bruno.vendedor');
  for (const [placa, marca, modelo, km, pedido, valor, comprador, midia, vendedor] of [
    ['EXE9K10', 'Fiat', 'Mobi', 91200, '41.000,00', '40.500,00', k3, 'portal', { seller_user_id: vendedor227?.id }],
    ['EXE9L11', 'Renault', 'Kwid', 104500, '38.500,00', '37.900,00', k4, 'indicacao', { seller_name: 'Vendedor Exemplo (externo)' }]]) {
    const carro = await api.post('/api/frota/veiculos', { plate: placa, brand: marca, model: modelo, year: 2021, color: 'Branco', km, category: 'Popular', unit_id: D.un1, purchase: '49.000,00', purchase_date: '2021-02-15', ipva_due: `${ano + 1}-03-31`, licensing_due: `${ano + 1}-06-30`, insurance_due: `${ano + 1}-08-15` });
    if (!carro.id) continue;
    const desm = await api.post('/api/frota/desmobilizacao', { vehicle_id: carro.id, reason: 'venda', motive: 'Renovação da frota (exemplo)', asking: pedido });
    if (!desm.id) continue;
    await api.post(`/api/frota-patrimonio/desmobilizacao/${desm.id}/liberar-venda`, { justification: 'Checagens feitas no pátio; documentos em ordem (exemplo)' });
    const venda = await api.post('/api/frota-patrimonio/vendas', { entity_id: D.ent, customer_doc: comprador.doc, customer_name: comprador.name, media_type: midia, ...vendedor, items: [{ vehicle_id: carro.id, value: valor }] });
    if (venda.id) await api.post(`/api/frota-patrimonio/vendas/${venda.id}/aprovar`, { confirm_cents: venda.total_cents });
  }
  // Solicitações › Fornecedores: dois cadastros abertos pela equipe em nome do fornecedor (o mesmo formulário do site);
  // o primeiro é aprovado (é o que entra na área do fornecedor do site), o segundo fica em análise
  const credenciar = async (campos) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) for (const x of [].concat(v)) f.append(k, x); return api.post('/api/portal/requests', f); };
  await credenciar({ type: 'credenciamento', name: 'Oficina Exemplo Ltda', doc: CNPJ_OFICINA, phone: '65999990121', email: 'contato@oficina-exemplo.example', contact_name: 'Responsável Exemplo', trade_name: 'Oficina Exemplo', categories: ['Oficina mecânica', 'Elétrica e ar-condicionado'], cities: 'Cuiabá, Várzea Grande', hours: 'Segunda a sexta, das 8h às 18h', payment: 'Boleto 28 dias', details: 'Oficina de exemplo: revisão, freios e suspensão para frotas.' });
  await credenciar({ type: 'credenciamento', name: 'Guincho Exemplo Ltda', doc: CNPJ_CLIENTE, phone: '65999990122', email: 'contato@guincho-exemplo.example', contact_name: 'Atendente Exemplo', trade_name: 'Guincho Exemplo', categories: ['Guincho e reboque'], cities: 'Cuiabá', hours: '24 horas', payment: 'PIX', details: 'Guincho de exemplo: reboque leve na região de Cuiabá.' });
  // e um pedido de cliente (segunda via), que também aparece na Minha conta dele no site
  await credenciar({ type: 'documentos', name: k2.name, doc: k2.doc, phone: k2.phone, email: 'dois@cliente.example', doc_kind: 'Recibo de pagamento', details: 'Peço o recibo do sinal da reserva (exemplo).' });
  const fornecedorSite = ((await api.get('/api/portal/suppliers')).list || []).find((x) => x.cnpj === CNPJ_OFICINA);
  if (fornecedorSite?.id) await api.put(`/api/portal/suppliers/${fornecedorSite.id}`, { status: 'aprovado' });
  D.site = await sessoesDoSite(api, dataDir, { cliente: k2.doc, fornecedor: fornecedorSite?.id ? CNPJ_OFICINA : null });

  // ---------------------------------------------------------------- frente 211: conversas de exemplo (chat do site)
  // Nenhum WhatsApp é usado: as conversas entram pelo chat do site do próprio servidor temporário. O texto de boas-vindas
  // do robô e o endereço do site são trocados pelos da empresa fictícia antes (nada real na imagem).
  await api.put('/api/settings', { menu_text: 'Olá! Bem-vindo(a) à Locadora Exemplo. Para agilizar seu atendimento, digite o número do setor:', hours_enabled: false });
  await api.put('/api/webchat/settings', { enabled: true, origins: ['https://www.locadora-exemplo.example'] });
  D.conversas = await conversasDeExemplo(api);
  D.ordemFixa = fixarOrdem(dataDir, api.falhas); // 229: por último, depois de todos os cadastros
  return D;
}

/**
 * 229 (P-228a): ORDEM FIXA das linhas nas capturas `comercial-pedidos` e `governanca-minhas-decisoes`.
 * As duas telas ordenam pela hora (em segundos) em que cada linha foi criada ou alterada. Os cadastros de exemplo entram
 * em sequência, no mesmo minuto: conforme a rodada, dois caem no mesmo segundo ou em segundos vizinhos, e a ordem das
 * linhas mudava de uma rodada para a outra. Aqui, só no banco TEMPORÁRIO das capturas (`dataDir`), as horas dessas linhas
 * são regravadas com um segundo de diferença entre si, numa ordem que não depende do relógio:
 *   - pedidos de reserva: `updated_at` na ordem do número do pedido (o mais novo primeiro, dentro de cada grupo da tela);
 *   - fila "aguardando a minha decisão": a hora em que cada item chegou (`desde`), na ordem dos tipos da tela
 *     (OS, compra, orçamento, preço, férias, reserva, documento, fornecedor, despesa da equipe, autoaprovação) e, dentro do
 *     tipo, pelo número. Ficam cerca de 17 minutos antes dos pedidos, para nenhum "criado em" passar do "alterado em".
 * Nada disto toca o código nem o banco de produção. Devolve quantas linhas acertou em cada tela (ou {} sem `dataDir`).
 */
export function fixarOrdem(dataDir, falhas = [], T = agora()) {
  const banco = dataDir && path.join(dataDir, 'zapdesk.db');
  if (!banco || !fs.existsSync(banco)) return {};
  const out = { pedidos: 0, decisoes: 0 };
  let db;
  try {
    db = new (createRequire(import.meta.url)('better-sqlite3'))(banco);
    const tem = (t, ...cols) => { const c = db.prepare(`PRAGMA table_info(${t})`).all().map((x) => x.name); return c.length > 0 && cols.every((x) => c.includes(x)); };
    db.transaction(() => {
      if (tem('reservation_requests', 'updated_at')) {
        const ids = db.prepare('SELECT id FROM reservation_requests ORDER BY id DESC').pluck().all();
        ids.forEach((id, i) => db.prepare('UPDATE reservation_requests SET updated_at = ? WHERE id = ?').run(T - i, id));
        out.pedidos = ids.length;
      }
      // [tabela, coluna da hora, filtro dos pendentes] — na ordem dos tipos da fila (DEC_TIPOS de src/governanca.js)
      const FILA = [
        ['fleet_work_orders', 'submitted_at', "status = 'orcamento'"],
        ['purchases', 'submitted_at', "status = 'aguardando_aprovacao'"],
        ['budgets', 'updated_at', "status = 'rascunho'"],
        ['price_suggestions', 'created_at', "status = 'pendente'"],
        ['hr_leaves', 'created_at', "kind = 'ferias' AND status = 'solicitada'"],
        ['reservation_requests', 'created_at', "status IN ('solicitada','em_analise')"],
        ['customer_documents', 'created_at', "status IN ('recebido','em_validacao')"],
        ['suppliers', 'created_at', "status = 'em_analise'"],
        ['fin_expense_requests', 'updated_at', "status IN ('solicitado','prestacao')"],
        ['alc_decisions', 'at', 'autoaprovada = 1 AND conferida_at IS NULL'],
      ];
      const itens = [];
      for (const [t, col, where] of FILA) {
        if (!tem(t, col)) continue;
        let ids = [];
        try { ids = db.prepare(`SELECT id FROM ${t} WHERE ${where} ORDER BY id`).pluck().all(); } catch { continue; } // tabela sem a coluna do filtro: fica como está
        for (const id of ids) itens.push([t, col, id]);
      }
      const base = T - 1000 - itens.length;
      itens.forEach(([t, col, id], k) => {
        const quando = base + k;
        db.prepare(`UPDATE ${t} SET ${col} = ? WHERE id = ?`).run(quando, id);
        if (t === 'fin_expense_requests') { // a fila lê a hora do último envio (auditoria) ou a do envio da prestação de contas
          if (tem(t, 'prestacao_sent_at')) db.prepare('UPDATE fin_expense_requests SET prestacao_sent_at = ? WHERE id = ? AND prestacao_sent_at IS NOT NULL').run(quando, id);
          if (tem('audit_log', 'at')) db.prepare("UPDATE audit_log SET at = ? WHERE entity = 'fin_expense_request' AND entity_id = ? AND action = 'despesas.enviada'").run(quando, String(id));
        }
      });
      out.decisoes = itens.length;
    })();
  } catch (err) { falhas.push(`ordem fixa das capturas: ${String(err.message).split('\n')[0]}`); } finally { db?.close(); }
  return out;
}

/**
 * 223 (P-217a): sessão de exemplo para as duas páginas do site (Minha conta do cliente e Área do fornecedor).
 * O site só abre a sessão com um código mandado por WhatsApp ou e-mail, e as capturas não mandam nada para fora.
 * Por isso a conta nasce pelo primeiro passo do próprio site (informar o CPF/CNPJ, que não envia nada) e a sessão é
 * gravada direto no banco TEMPORÁRIO das capturas (`dataDir`), do mesmo jeito que o servidor grava. Sem `dataDir`
 * (quem chama não informou a pasta do banco), não há sessão e as fotos do site não saem.
 * Com a sessão, o fornecedor de exemplo lança uma requisição pela própria área dele.
 */
async function sessoesDoSite(api, dataDir, docs) {
  const banco = dataDir && path.join(dataDir, 'zapdesk.db');
  if (!banco || !fs.existsSync(banco)) return {};
  const pub = async (url, corpo, token) => {
    const r = await fetch(api.base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(corpo) });
    if (!r.ok) api.falhas.push(`POST ${url} → ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.ok;
  };
  for (const [audience, doc] of Object.entries(docs)) if (doc) await pub('/portal/api/login/start', { audience, doc });
  const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
  const tokens = {};
  let db;
  try {
    db = new (createRequire(import.meta.url)('better-sqlite3'))(banco);
    const t = agora();
    for (const [audience, doc] of Object.entries(docs)) {
      const conta = doc && db.prepare('SELECT id FROM portal_accounts WHERE audience = ? AND doc = ?').get(audience, doc);
      if (!conta) { if (doc) api.falhas.push(`sessão do site: a conta de exemplo (${audience}) não foi criada`); continue; }
      const token = crypto.randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO portal_sessions (account_id, token_hash, method, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(conta.id, sha(`sessao:${token}`), 'codigo', t, t, t + DIA);
      tokens[audience] = token;
    }
  } catch (err) { api.falhas.push(`sessão do site: ${String(err.message).split('\n')[0]}`); } finally { db?.close(); }
  if (tokens.fornecedor) await pub('/portal/api/me/requisicoes', { title: 'Reposição de pastilhas de freio (exemplo)', notes: 'Entrega em 3 dias; boleto 28 dias.', items: [{ description: 'Jogo de pastilhas dianteiras', qty: '6', unit: 'jogo', price: '189,00' }, { description: 'Mão de obra da troca', qty: '6', unit: 'un', price: '60,00' }] }, tokens.fornecedor);
  return tokens;
}

/** 211: três visitantes fictícios escrevem pelo chat do site; a primeira conversa é assumida e respondida. */
async function conversasDeExemplo(api) {
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const pub = async (url, corpo, token) => {
    const r = await fetch(api.base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-webchat-token': token } : {}) }, body: JSON.stringify(corpo) });
    if (!r.ok) api.falhas.push(`POST ${url} → ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.ok ? r.json() : {};
  };
  // [nome, celular, o que escreve, setor para onde a equipe encaminha (nulo: a conversa é assumida pelo administrador)]
  const visitantes = [
    ['Visitante Exemplo Um', '65999990111', 'Olá! Quero alugar um carro para o fim de semana.', null],
    ['Visitante Exemplo Dois', '65999990112', 'Boa tarde, preciso da segunda via do boleto.', /financ/i],
    ['Visitante Exemplo Três', '65999990113', 'O carro alugado está com um barulho no freio.', /frota/i],
  ];
  const tokens = [];
  for (const [name, phone, texto] of visitantes) {
    const s = await pub('/webchat/api/start', { name, phone, consent: true, page: 'https://www.locadora-exemplo.example/' });
    tokens.push(s.token);
    if (!s.token) continue;
    await pub('/webchat/api/send', { text: texto }, s.token);
    await espera(1500); // o robô responde com o menu de setores
  }
  // o visitante não escolhe o setor pelo menu: é a equipe que encaminha (o roteiro não depende das respostas do robô)
  const todas = (await api.get('/api/chats?filter=todas')).chats || [];
  const setores = await api.get('/api/departments');
  const fila = [];
  for (const [name, , , setor] of visitantes) {
    const c = todas.find((x) => (x.name || '') === name);
    const d = setor && (Array.isArray(setores) ? setores : []).find((x) => setor.test(x.name || ''));
    if (c && d) { await api.post(`/api/chats/${encodeURIComponent(c.id)}/assign`, { department_id: d.id }); fila.push(c.id); }
  }
  const um = todas.find((c) => (c.name || '') === visitantes[0][0]);
  if (!um) { api.falhas.push('conversas de exemplo: a conversa do Visitante Exemplo Um não foi criada'); return {}; }
  const id = encodeURIComponent(um.id);
  await api.post(`/api/chats/${id}/assign`, {});
  await api.post(`/api/chats/${id}/messages`, { text: 'Olá! Aqui é da Locadora Exemplo. Temos hatch e sedan para este fim de semana. Qual prefere?' });
  if (tokens[0]) { await pub('/webchat/api/send', { text: 'Pode ser o hatch, de sexta a segunda.' }, tokens[0]); await espera(600); }
  await api.post(`/api/chats/${id}/notes`, { text: 'Cliente novo: conferir a habilitação na retirada.' });
  await api.chamar('PATCH', `/api/chats/${id}/profile`, { name: 'Visitante Exemplo Um', company: 'Empresa Exemplo', notes: 'Prefere contato pela manhã.' });
  const etiqueta = await api.post('/api/tags', { name: 'Cotação', color: '#2563eb' });
  if (etiqueta.id) await api.put(`/api/chats/${id}/tags`, { ids: [etiqueta.id] });
  return { minha: um.id, fila };
}
