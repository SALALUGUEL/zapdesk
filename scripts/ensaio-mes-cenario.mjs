// Frente 207 — ENSAIO GERAL, parte 1: a empresa fictícia (2 unidades, 12 carros em 3 categorias, 15 clientes PF/PJ e as
// pessoas com os perfis-modelo de Segurança). Tudo entra pelas rotas que a tela usa. Nada aqui é dado real.
import { cpf, cnpj } from './ensaio-mes-apoio.mjs';

export const PESSOAS = [
  // usuário, nome, perfil-modelo de Segurança (null = atendente padrão, só as permissões de todo atendente)
  ['ana.atendente', 'Ana Atendente', null],
  ['bruno.gerente', 'Bruno Gerente', 'gerente_comercial'],
  ['diego.financeiro', 'Diego Financeiro', 'financeiro'],
  // os três perfis acima não registram saída/devolução do carro (Frota: editar) nem fecham a locação — ver o relatório
  ['carla.frota', 'Carla Frota', 'frota'],
  ['beto.balcao', 'Beto Balcão', 'balcao'],
];

export async function preparar(E, X, C, log) {
  await E.irPara('2026-11-30T17:00:00-04:00');
  const adm = E.de('admin');
  log('\n== Preparação (30/11): empresa, unidades, pessoas, frota, clientes e regras');

  // ---------------------------------------------------------------- empresa e unidades
  const empresas = (await adm.get('/api/empresas')).list || [];
  X.ent = empresas[0].id;
  X.un = {};
  X.un.cba = (await adm.post('/api/empresas/unidades', { name: 'Matriz Cuiabá', code: 'CBA', cidade: 'Cuiabá', uf: 'MT', endereco: 'Avenida das Flores, 100 — Centro', entity_id: X.ent })).id;
  X.un.vgd = (await adm.post('/api/empresas/unidades', { name: 'Filial Várzea Grande', code: 'VGD', cidade: 'Várzea Grande', uf: 'MT', endereco: 'Rua do Aeroporto, 250', entity_id: X.ent })).id;

  // ---------------------------------------------------------------- pessoas e perfis
  X.uid = { admin: 1 };
  for (const [username, name] of PESSOAS) await adm.post('/api/users', { name, username, password: 'Ensaio@Mes2026', role: 'agent', phone: `659999900${10 + PESSOAS.findIndex((p) => p[0] === username)}` });
  const usuarios = await adm.get('/api/users');
  for (const u of usuarios) X.uid[u.username] = u.id;
  for (const [username, , perfil] of PESSOAS) if (perfil) await adm.post(`/api/seguranca/usuarios/${X.uid[username]}/aplicar-perfil`, { perfil });
  // decisões do dono (21 e 22/12/2026) como padrão da empresa: em banco novo é o administrador que aplica
  await adm.post('/api/decisoes-172/aplicar', {});
  const d178 = await adm.post('/api/decisoes-178/aplicar', {});
  X.decisoes178 = d178.resultado;

  // ---------------------------------------------------------------- tabela de preços e regras
  const cat = await adm.get('/api/lion/catalog');
  const categoria = (code) => cat.categories.find((c) => c.code === code);
  const modelo = (m) => cat.models.find((x) => x.model === m);
  X.cat = { popular: categoria('popular'), sedan: categoria('sedan_medio'), pickup: categoria('camionete_4x4') };
  X.mod = { popular: modelo('Onix'), sedan: modelo('Onix Plus'), pickup: modelo('S10') };
  for (const k of Object.keys(X.mod)) if (!X.mod[k] || !X.cat[k]) throw new Error(`tabela de preços sem o modelo/categoria ${k}`);
  // a frota do ensaio é pequena: a Tabela de preços passa a contar os carros que existem (é ela que a aprovação usa)
  for (const m of cat.models) await adm.put(`/api/lion/models/${m.id}`, { units: m.id === X.mod.popular.id ? 5 : m.id === X.mod.sedan.id ? 3 : m.id === X.mod.pickup.id ? 4 : 0 });
  // regras de devolução: combustível por 1/8, lavagem e tolerância de atraso (60 min é o padrão decidido — P-24)
  await adm.put('/api/rent/regras/0', { fuel_eighth_cents: 4000, wash_cents: 6000, wash_special_cents: 15000, late_tolerance_min: 60 });
  // tarifa por calendário: o padrão do dono (fim de semana 15%, feriado 25%, Natal/fim de ano 50%) já nasce ligado;
  // o ensaio acrescenta um feriado local fictício em 08/12 para ter um dia de 25% dentro do mês
  X.calendario = await adm.get('/api/tarifa-calendario/');
  await adm.post('/api/tarifa-calendario/datas', { nome: 'Feriado local do ensaio', tipo: 'feriado', pct: 25, data_inicio: '2026-12-08', repetir: 0 });

  // ---------------------------------------------------------------- frota: 12 carros, 3 categorias, 2 unidades
  const carros = [
    // chave, placa, marca, modelo, categoria, km, unidade
    ['p1', 'ENS1A01', 'Chevrolet', 'Onix', 'Popular', 12000, 'cba'], ['p2', 'ENS1A02', 'Chevrolet', 'Onix', 'Popular', 18500, 'cba'], ['p3', 'ENS1A03', 'Chevrolet', 'Onix', 'Popular', 9300, 'cba'],
    ['p4', 'ENS1A04', 'Chevrolet', 'Onix', 'Popular', 22100, 'vgd'], ['p5', 'ENS1A05', 'Chevrolet', 'Onix', 'Popular', 4100, 'vgd'],
    ['s1', 'ENS2B01', 'Chevrolet', 'Onix Plus', 'Sedan médio', 15200, 'cba'], ['s2', 'ENS2B02', 'Chevrolet', 'Onix Plus', 'Sedan médio', 30800, 'cba'], ['s3', 'ENS2B03', 'Chevrolet', 'Onix Plus', 'Sedan médio', 7700, 'vgd'],
    ['c1', 'ENS3C01', 'Chevrolet', 'S10', 'Camionete 4x4', 41000, 'cba'], ['c2', 'ENS3C02', 'Chevrolet', 'S10', 'Camionete 4x4', 38200, 'cba'],
    ['c3', 'ENS3C03', 'Chevrolet', 'S10', 'Camionete 4x4', 26500, 'vgd'], ['c4', 'ENS3C04', 'Chevrolet', 'S10', 'Camionete 4x4', 12900, 'vgd'],
  ];
  X.carro = {};
  const frota = E.de('carla.frota');
  for (const [k, plate, brand, model, category, km, un] of carros) {
    const v = await frota.post('/api/frota/veiculos', { plate, brand, model, year: 2025, color: 'Branco', km, category, unit_id: X.un[un], purchase: category === 'Popular' ? '78.000,00' : category === 'Sedan médio' ? '96.000,00' : '245.000,00', purchase_date: '2025-06-10', renavam: `00${plate.replace(/\D/g, '')}9988${plate.charCodeAt(4)}` });
    X.carro[k] = { k, id: v.id, plate, km, un, unit_id: X.un[un], category };
  }

  // ---------------------------------------------------------------- clientes: 11 PF e 4 PJ
  X.cli = {};
  const ana = E.de('ana.atendente');
  for (let i = 1; i <= 15; i++) {
    const pj = i > 11;
    const doc = pj ? cnpj(i) : cpf(i);
    const name = pj ? `Empresa Ensaio ${i - 11} Ltda` : `Cliente Ensaio ${String(i).padStart(2, '0')}`;
    const c = await ana.post('/api/crm/customers', { name, doc, phone: `65999991${String(100 + i)}`, email: `cliente${i}@ensaio.example`, street: 'Rua das Mangueiras', number: String(100 + i), district: 'Jardim Ensaio', city: i % 2 ? 'Cuiabá' : 'Várzea Grande', state: 'MT', cep: '78000000', type: pj ? 'pj' : 'pf', stage: 'cliente',
      ...(pj ? { legal_rep_name: `Representante Ensaio ${i - 11}`, legal_rep_doc: cpf(40 + i), trade_name: `Ensaio ${i - 11}` } : { cnh_number: `0${doc.slice(0, 10)}`, cnh_expires: '2031-05-20' }) });
    X.cli[i] = { i, id: c.id, name, doc, phone: `65999991${String(100 + i)}`, pj };
  }
  X.fornecedor = { oficina: { name: 'Oficina Ensaio Ltda', doc: cnpj(21) }, pecas: { name: 'Autopeças Ensaio Ltda', doc: cnpj(22) }, pecas2: { name: 'Distribuidora Ensaio Ltda', doc: cnpj(23) }, posto: { name: 'Posto Ensaio Ltda', doc: cnpj(24) } };

  // ---------------------------------------------------------------- financeiro: conta bancária, caixa e plano de contas
  const fin = E.de('diego.financeiro');
  X.conta = (await fin.post('/api/caixa/contas', { name: 'Banco Ensaio — conta movimento', type: 'conta_corrente', entity_id: X.ent, opening_balance: '50.000,00', opening_date: '2026-12-01' })).id;
  X.caixinha = (await fin.post('/api/caixa/contas', { name: 'Caixa da loja (dinheiro)', type: 'caixa', entity_id: X.ent, opening_balance: '500,00', opening_date: '2026-12-01' })).id;
  await adm.post('/api/contabil/contas/sugerido', {});
  log(`   ${Object.keys(X.carro).length} carros, ${Object.keys(X.cli).length} clientes, ${PESSOAS.length} pessoas + administrador, 2 unidades`);
}
