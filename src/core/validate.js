// Validações e normalizações de dados brasileiros (CPF, CNPJ, telefone, CEP, e-mail).

export const digits = (v) => String(v ?? '').replace(/\D/g, '');

export function isCpf(v) {
  const d = digits(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (len) => {
    let s = 0;
    for (let i = 0; i < len; i++) s += Number(d[i]) * (len + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}

export function isCnpj(v) {
  const d = digits(v);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (len) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = w.reduce((acc, wi, i) => acc + Number(d[i]) * wi, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

/** Telefone em formato internacional só com dígitos (assume Brasil quando vier com DDD). */
export function normPhone(v) {
  let d = digits(v);
  if (!d) return null;
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return d.length >= 12 && d.length <= 15 ? d : null;
}

/**
 * As duas grafias do mesmo celular brasileiro: com e sem o 9 da frente.
 * O WhatsApp guarda muitos números (DDD de fora de SP/RJ, contas antigas) sem o 9,
 * enquanto o cliente digita com ele. Devolve sempre 2 itens, para usar em "phone IN (?, ?)".
 */
export function phoneVariants(p) {
  const s = String(p || '');
  let m = s.match(/^55(\d{2})9(\d{8})$/);
  if (m) return [s, `55${m[1]}${m[2]}`];
  m = s.match(/^55(\d{2})([6-9]\d{7})$/);
  if (m) return [s, `55${m[1]}9${m[2]}`];
  return [s, s];
}

export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());

export function fmtDoc(v) {
  const d = digits(v);
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return v || '';
}

/** Data "AAAA-MM-DD" válida (ou null). */
export function isoDate(v) {
  const s = String(v || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) || null;
  if (!m) { const b = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s); if (b) m = [null, b[3], b[2], b[1]]; }
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3]) ? null : `${m[1]}-${m[2]}-${m[3]}`;
}

export class ValidationError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.status = 400; }
}
/** 122: registro inexistente ou de outra empresa — a rota responde 404 (não 400). Continua sendo um ValidationError. */
export class NotFoundError extends ValidationError {
  constructor(code = 'NAO_ENCONTRADO', msg = 'Não encontrado') { super(code, msg); this.status = 404; }
}
