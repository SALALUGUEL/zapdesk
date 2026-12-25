// Importar cadastros do sistema de locação ("Relatório Listagem Clientes / Fornecedores" exportado em .xlsx).
// Clientes vão para o CRM (customers); fornecedores, para o cadastro de fornecedores do portal (suppliers).
// Com isso, quem já é cliente ou fornecedor entra em "Minha conta" no site com o CPF/CNPJ, sem novo cadastro.
//
// Regras:
//   - a chave é o CPF/CNPJ (linhas sem documento válido são ignoradas);
//   - cadastro que já existe no ZapDesk não é sobrescrito: só completa o que estiver vazio;
//   - WhatsApp: só celular (fixo não recebe o código; fica anotado na observação);
//   - telefones e e-mails "de enchimento" são descartados: os repetidos em muitos cadastros (ex.: o telefone da própria SAL),
//     os 00000000 / 22222222, e-mails "atualizar@...", "." e os do domínio da própria empresa.
import { db } from '../db.js';
import { audit } from '../core/tenancy.js';
import { digits, isCpf, isCnpj, normPhone, isEmail } from '../core/validate.js';
import { readXlsx } from '../core/xlsx.js';
import { fail } from './store.js';
import { markUntrusted } from './accounts.js';
import { dominioDeEmail } from '../core/dados-empresa-214.js'; // 214 (P-211c)
import { adminSo229 } from '../core/autor-229.js'; // 230 (P-229a)

const now = () => Math.floor(Date.now() / 1000);
const REPEAT_LIMIT = 5; // contato que aparece em mais cadastros do que isto é de enchimento ou da própria empresa
const OWN_DOMAINS_FIXOS = /@(aluguenasal|salseminovos|salaluguel)\.com(\.br)?$/i;
// 214 (P-211c): além dos domínios de sempre, o domínio do site da própria empresa (Dados da empresa › site)
const OWN_DOMAINS = { test: (email) => OWN_DOMAINS_FIXOS.test(email) || String(email || '').toLowerCase().endsWith(`@${dominioDeEmail(1)}`) };
const FAKE_EMAIL = /atuali|atuai|atulizar|naotem|nao\.tem|sememail|sem\.email|nenhum|teste@|^x+@|^a@a/i;

const norm = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const txt = (v, max) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s && s !== '.' && s !== '-' ? s.slice(0, max) : null; };

/** Colunas reconhecidas pelo título (a ordem pode mudar de uma exportação para outra). */
const COLUMNS = {
  name: ['cliente', 'fornecedor', 'nome', 'razao social', 'nome razao social'],
  doc: ['cpf cnpj', 'cnpj cpf', 'cpf', 'cnpj', 'documento'],
  phone: ['telefone', 'celular', 'whatsapp', 'fone'],
  email: ['e mail', 'email'],
  street: ['logradouro', 'endereco'],
  number: ['numero', 'n'],
  district: ['bairro'],
  city: ['municipio', 'cidade'],
  state: ['estado', 'uf'],
  cep: ['cep'],
  contact: ['contato'],
  categories: ['categorias', 'categoria'],
};

function headerMap(rows) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = rows[i].map(norm);
    const map = {};
    for (const [k, names] of Object.entries(COLUMNS)) {
      const idx = h.findIndex((x) => names.includes(x));
      if (idx >= 0) map[k] = idx;
    }
    if (map.name !== undefined && map.doc !== undefined) return { start: i + 1, map };
  }
  throw fail('PLANILHA_SEM_COLUNAS', 'Não achei as colunas de nome e CPF/CNPJ na planilha. Use o "Relatório Listagem" do sistema exportado em Excel.');
}

/** CPF/CNPJ válido (só dígitos) ou null. Recupera o zero da frente que o Excel tira de documento guardado como número. */
export function docOf(v) {
  let d = digits(v);
  if (d.length === 10 && isCpf(`0${d}`)) d = `0${d}`;
  if (d.length === 13 && isCnpj(`0${d}`)) d = `0${d}`;
  return isCpf(d) || isCnpj(d) ? d : null;
}

/** Celular brasileiro (55 + DDD + 9 + 8 dígitos) sem número de enchimento. */
const isMobile = (p) => /^55[1-9]\d9\d{8}$/.test(p) && !/^(\d)\1{7}$/.test(p.slice(-8));
/** Celular no formato antigo, sem o 9 da frente (55 + DDD + 6..9 + 7 dígitos): volta com o 9. */
const oldMobile = (p) => (/^55[1-9]\d[6-9]\d{7}$/.test(p) && !/^(\d)\1{7}$/.test(p.slice(-8)) ? `${p.slice(0, 4)}9${p.slice(4)}` : null);
const isLandline = (p) => /^55[1-9]\d[2-5]\d{7}$/.test(p) && !/^(\d)\1{7}$/.test(p.slice(-8));

function parseRows(rows) {
  const { start, map } = headerMap(rows);
  const cell = (r, k) => (map[k] === undefined ? '' : r[map[k]] ?? '');
  const items = [];
  const phoneCount = new Map();
  const emailCount = new Map();
  let invalid = 0;
  for (const r of rows.slice(start)) {
    if (!r.some((c) => String(c || '').trim())) continue;
    const doc = docOf(cell(r, 'doc'));
    const name = txt(cell(r, 'name'), 160);
    if (!doc || !name) { invalid++; continue; }
    const phone = normPhone(cell(r, 'phone'));
    const email = String(cell(r, 'email') || '').trim().toLowerCase();
    if (phone) phoneCount.set(phone, (phoneCount.get(phone) || 0) + 1);
    if (email) emailCount.set(email, (emailCount.get(email) || 0) + 1);
    items.push({
      doc, name, phone, email,
      street: txt(cell(r, 'street'), 160), number: txt(cell(r, 'number'), 20), district: txt(cell(r, 'district'), 80),
      city: txt(cell(r, 'city'), 80), state: txt(cell(r, 'state'), 2)?.toUpperCase() || null, cep: digits(cell(r, 'cep')).slice(0, 8) || null,
      contact: txt(cell(r, 'contact'), 120), categories: txt(cell(r, 'categories'), 500),
    });
  }
  for (const it of items) {
    const okPhone = it.phone && (phoneCount.get(it.phone) || 0) <= REPEAT_LIMIT;
    it.mobile = okPhone ? (isMobile(it.phone) ? it.phone : oldMobile(it.phone)) : null;
    it.landline = okPhone && !it.mobile && isLandline(it.phone) ? it.phone : null;
    it.email = it.email && isEmail(it.email) && !FAKE_EMAIL.test(it.email) && !OWN_DOMAINS.test(it.email) && (emailCount.get(it.email) || 0) <= REPEAT_LIMIT ? it.email.slice(0, 120) : null;
  }
  // o mesmo documento duas vezes na planilha: fica a linha com mais dados
  const byDoc = new Map();
  let repeated = 0;
  const score = (x) => (x.mobile ? 2 : 0) + (x.email ? 2 : 0) + (x.city ? 1 : 0);
  for (const it of items) {
    const cur = byDoc.get(it.doc);
    if (cur) repeated++;
    if (!cur || score(it) > score(cur)) byDoc.set(it.doc, it);
  }
  return { list: [...byDoc.values()], invalid, repeated };
}

const fmtPhone = (p) => { const d = String(p || '').replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : p; };
const today = () => new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Cuiaba' });

/** Contato que veio só da planilha: só recebe código depois de confirmado (ver accounts.contactTrusted). */
function untrusted(companyId, phone, email) {
  if (phone) markUntrusted(companyId, 'whatsapp', phone);
  if (email) markUntrusted(companyId, 'email', email);
}

function importCustomers(companyId, list) {
  const t = now();
  const st = { novos: 0, atualizados: 0, sem_mudanca: 0, com_whatsapp: 0, com_email: 0 };
  const sel = db.prepare('SELECT * FROM customers WHERE company_id = ? AND doc = ?');
  const ins = db.prepare(`INSERT INTO customers (company_id, type, name, doc, email, phone, cep, street, number, district, city, state, stage, source, notes, created_at, updated_at)
    VALUES (@company_id, @type, @name, @doc, @email, @phone, @cep, @street, @number, @district, @city, @state, 'cliente', 'importado', @notes, @t, @t)`);
  const identOwner = db.prepare('SELECT customer_id FROM customer_identities WHERE company_id = ? AND channel = ? AND value = ?');
  const identAdd = db.prepare('INSERT INTO customer_identities (company_id, channel, value, customer_id, created_at) VALUES (?, ?, ?, ?, ?)');
  const ident = (id, channel, value) => { if (value && !identOwner.get(companyId, channel, value)) identAdd.run(companyId, channel, value, id, t); };
  db.transaction(() => {
    for (const it of list) {
      if (it.mobile) st.com_whatsapp++;
      if (it.email) st.com_email++;
      const cur = sel.get(companyId, it.doc);
      if (cur?.anonymized_at) { st.sem_mudanca++; continue; } // LGPD: anonimizado não volta
      if (!cur) {
        const id = Number(ins.run({
          company_id: companyId, type: it.doc.length === 14 ? 'pj' : 'pf', name: it.name, doc: it.doc, email: it.email, phone: it.mobile,
          cep: it.cep, street: it.street, number: it.number, district: it.district, city: it.city, state: it.state,
          notes: it.landline ? `Telefone fixo (importado do sistema em ${today()}): ${fmtPhone(it.landline)}` : null, t,
        }).lastInsertRowid);
        ident(id, 'whatsapp', it.mobile);
        ident(id, 'email', it.email);
        untrusted(companyId, it.mobile, it.email);
        st.novos++;
        continue;
      }
      const sets = {};
      for (const k of ['email', 'cep', 'street', 'number', 'district', 'city', 'state']) if (!cur[k] && it[k]) sets[k] = it[k];
      if (!cur.phone && it.mobile) sets.phone = it.mobile;
      if (cur.stage === 'lead') sets.stage = 'cliente';
      if (!Object.keys(sets).length) { st.sem_mudanca++; continue; }
      db.prepare(`UPDATE customers SET ${Object.keys(sets).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...sets, t, id: cur.id });
      if (sets.phone) ident(cur.id, 'whatsapp', sets.phone);
      if (sets.email) ident(cur.id, 'email', sets.email);
      untrusted(companyId, sets.phone, sets.email);
      st.atualizados++;
    }
  })();
  return st;
}

function importSuppliers(companyId, list, actorId) {
  const t = now();
  const st = { novos: 0, atualizados: 0, sem_mudanca: 0, com_whatsapp: 0, com_email: 0 };
  const sel = db.prepare('SELECT * FROM suppliers WHERE company_id = ? AND cnpj = ?');
  const ins = db.prepare(`INSERT INTO suppliers (company_id, cnpj, name, contact_name, phone, email, categories, cities, address, status, notes, reviewed_by, reviewed_at, created_at, updated_at)
    VALUES (@company_id, @cnpj, @name, @contact_name, @phone, @email, @categories, @cities, @address, 'aprovado', @notes, @by, @t, @t, @t)`);
  db.transaction(() => {
    for (const it of list) {
      if (it.mobile) st.com_whatsapp++;
      if (it.email) st.com_email++;
      const cats = it.categories ? JSON.stringify(it.categories.split(/[,;|]/).map((x) => x.trim()).filter(Boolean).slice(0, 20)) : '[]';
      const cities = it.city ? `${it.city}${it.state ? `/${it.state}` : ''}` : null;
      const address = [it.street, it.number, it.district, it.cep ? `CEP ${it.cep}` : null].filter(Boolean).join(', ') || null;
      const cur = sel.get(companyId, it.doc);
      if (!cur) {
        ins.run({
          company_id: companyId, cnpj: it.doc, name: it.name, contact_name: it.contact && norm(it.contact) !== norm(it.name) ? it.contact : null,
          phone: it.mobile, email: it.email, categories: cats, cities, address, by: actorId || null, t,
          notes: `Importado do sistema de locação em ${today()}.${it.landline ? ` Telefone fixo: ${fmtPhone(it.landline)}.` : ''}`,
        });
        untrusted(companyId, it.mobile, it.email);
        st.novos++;
        continue;
      }
      const sets = {};
      if (!cur.phone && it.mobile) sets.phone = it.mobile;
      if (!cur.email && it.email) sets.email = it.email;
      if (!cur.cities && cities) sets.cities = cities;
      if (!cur.address && address) sets.address = address;
      if ((cur.categories || '[]') === '[]' && cats !== '[]') sets.categories = cats;
      if (!Object.keys(sets).length) { st.sem_mudanca++; continue; }
      untrusted(companyId, sets.phone, sets.email);
      db.prepare(`UPDATE suppliers SET ${Object.keys(sets).map((k) => `${k} = @${k}`).join(', ')}, updated_at = @t WHERE id = @id`).run({ ...sets, t, id: cur.id });
      st.atualizados++;
    }
  })();
  return st;
}

/** kind: clientes | fornecedores. Devolve o resumo para mostrar na tela. */
/**
 * 229 (P-228a): com autor, só PESSOA importa a listagem. Lion, rotinas, portal e autor vazio: recusados (403).
 * 230 (P-229a): a importação só é chamada por UMA operação (a rota POST /api/portal/import, que exige administrador). A rota
 * passou a entregar a ficha da pessoa, e a função confere por dentro a mesma regra da rota: administrador ou
 * superadministrador. Autor de pessoa sem a ficha ({ type: 'user', id }) não é mais aceito. Sem autor (chamada interna): como antes.
 */
function autorDaImportacao229(actor) {
  adminSo229(actor, 'importa a listagem', { superadmin: true });
}

export function importRows(companyId, actor, kind, rows) {
  autorDaImportacao229(actor);
  if (!['clientes', 'fornecedores'].includes(kind)) throw fail('TIPO_INVALIDO', 'Escolha: clientes ou fornecedores.');
  const { list, invalid, repeated } = parseRows(rows);
  if (!list.length) throw fail('PLANILHA_VAZIA', 'Nenhuma linha com nome e CPF/CNPJ válido na planilha.');
  const st = kind === 'clientes' ? importCustomers(companyId, list) : importSuppliers(companyId, list, actor?.id ?? actor?.user?.id);
  const result = { kind, linhas_validas: list.length, sem_documento_valido: invalid, repetidos_na_planilha: repeated, ...st };
  audit(companyId, actor, `portal.importacao_${kind}`, 'company', companyId, result);
  return result;
}

export function importXlsx(companyId, actor, kind, buffer) {
  autorDaImportacao229(actor); // 229 (P-228a): antes de abrir a planilha
  return importRows(companyId, actor, kind, readXlsx(buffer));
}
