// Frente 201 — formatadores de TELA (só exibição; nada muda no que é gravado ou buscado). Carrega antes dos módulos.
//  • fmtTel(v): telefone brasileiro com máscara — "5565999990105" → "(65) 99999-0105" (o +55 fica implícito).
//    Número estrangeiro, ramal, texto ou qualquer coisa fora do padrão volta exatamente como veio.
//  • fiscalCompBr(c): competência fiscal por extenso — "2026-11" → "11/2026"; "2026-T1" → "1º trimestre de 2026".
//  • fiscalCompIso(txt): o que a pessoa digita ("11/2026", "1º trimestre de 2026", "T1/2026" e o formato antigo
//    "2026-11" / "2026-T1" / "2026") → o formato que o servidor sempre recebeu; texto que não é competência → null.
//  • permNome(rotulo): nome da permissão sem o número interno da frente — "Segurança (093): ver a auditoria…" →
//    "Segurança: ver a auditoria…".
(function (alvo) {
  const window = alvo; // no navegador é a própria janela; no servidor (src/core/formato-tela.js) é o globalThis
  const DDD = (d) => Number(d) >= 11 && Number(d) <= 99 && d[1] !== '0';
  window.fmtTel = (v) => {
    if (v === null || v === undefined) return '';
    const cru = String(v).trim();
    if (!cru) return '';
    if (/[a-zA-Z@]/.test(cru)) return cru; // "ramal 12", endereço de conversa etc.: não é só um número
    if (/^\+(?!55)/.test(cru)) return cru; // outro país
    let d = cru.replace(/\D/g, '');
    if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
    if (d.length !== 10 && d.length !== 11) return cru;
    const ddd = d.slice(0, 2); const resto = d.slice(2);
    if (!DDD(ddd)) return cru;
    if (resto.length === 9 && resto[0] !== '9') return cru; // celular tem 9 na frente; senão não é padrão
    if (resto.length === 8 && !/[2-9]/.test(resto[0])) return cru;
    return `(${ddd}) ${resto.slice(0, resto.length - 4)}-${resto.slice(-4)}`;
  };

  window.permNome = (rotulo) => String(rotulo ?? '').replace(/ \((?:M|frente )?\d{2,3}[a-z]?\)(?=:)/g, '');

  window.fiscalCompBr = (c) => {
    const s = String(c ?? '').trim();
    let m;
    if ((m = /^(\d{4})-(\d{2})$/.exec(s))) return `${m[2]}/${m[1]}`;
    if ((m = /^(\d{4})-T([1-4])$/.exec(s))) return `${m[2]}º trimestre de ${m[1]}`;
    return s;
  };
  window.fiscalCompIso = (txt) => {
    const s = String(txt ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    let m;
    if ((m = /^(\d{4})-(\d{2})$/.exec(s)) && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[1]}-${m[2]}`;
    if ((m = /^(\d{4})-t([1-4])$/.exec(s))) return `${m[1]}-T${m[2]}`;
    if (/^\d{4}$/.test(s)) return s;
    if ((m = /^(\d{1,2})[/.-](\d{4})$/.exec(s)) && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${m[2]}-${m[1].padStart(2, '0')}`;
    if ((m = /^t([1-4])[/ -](\d{4})$/.exec(s))) return `${m[2]}-T${m[1]}`;
    if ((m = /^([1-4])[ºo°]? ?tri(?:mestre|m)?\.?(?: de|\/)? ?(\d{4})$/.exec(s))) return `${m[2]}-T${m[1]}`;
    return null;
  };
})(typeof window !== 'undefined' ? window : globalThis);
