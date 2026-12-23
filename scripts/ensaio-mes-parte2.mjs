// Frente 208 — ENSAIO GERAL, 2ª PARTE: janeiro/2027 em cima de dezembro (docs/ENSAIO-GERAL-208.md).
// Cobre o que a 1ª parte (frente 207) não conseguiu simular: pagamento online (gateway simulado local), virada de mês
// e de ano, fatura parcelada, multa, carro substituto do Fleet, alçada de desconto, documentos conferidos pelo texto e
// os perfis prontos de acesso (matriz tarefa → quem consegue).
// Chamado por scripts/ensaio-mes.mjs (--parte2 ou --base=pasta). Nada sai para a internet; dados 100% fictícios.
import { agenda } from './ensaio-mes-apoio.mjs';
import { subirAsaasFalso } from '../test/apoio-asaas-falso.js';
import { online } from './ensaio-mes-p2-online.mjs';
import { conferirOnline } from './ensaio-mes-p2-online-conf.mjs';
import { conferirPerfis } from './ensaio-mes-p2-perfis.mjs';
import { rotinas, conferirRotinas } from './ensaio-mes-p2-rotinas.mjs';
import { virada, conferirVirada } from './ensaio-mes-p2-virada.mjs';

/** Roda a 2ª parte. Devolve a função que encerra o que ela subiu (gateway falso, receptor de e-mail). */
export async function parte2(E, X, C, log, { pdfs = null, so = null } = {}) {
  const quer = (k) => !so || so.split(',').includes(k);
  const G = { asaas: await subirAsaasFalso(), token: null, pdfs };
  process.env.ZAPDESK_TESTE_ASAAS_URL = G.asaas.base; // SÓ teste: o servidor do ensaio fala com o gateway falso em 127.0.0.1
  const encerrar = async () => { await G.asaas.parar(); delete process.env.ZAPDESK_TESTE_ASAAS_URL; };
  try {
    X.p2 = { mes: '2027-01', inicio: '2027-01-01', fim: '2027-01-31' };
    const A = agenda(E, { log });
    if (quer('virada')) virada(E, X, C, log, A, { pdfs });
    if (quer('rotinas')) rotinas(E, X, C, log, A);
    if (quer('online')) online(E, X, C, log, A, G);
    log('\n== Janeiro/2027, dia a dia (2ª parte)');
    X.p2.erros = await A.rodar();
    for (const e of X.p2.erros) C.achado('roteiro', `2ª parte: a história "${e.nome}" parou: ${e.erro.message}`);
    await E.irPara('2027-01-31T18:00:00-04:00');
    if (quer('online')) await conferirOnline(E, X, C, log, G);
    if (quer('virada')) await conferirVirada(E, X, C, log);
    if (quer('rotinas')) await conferirRotinas(E, X, C, log, { pdfs });
    if (quer('perfis')) await conferirPerfis(E, X, C, log); // por último: cria as pessoas dos perfis que faltam
    const fora = G.asaas.G.chamadas.filter((c) => !c.chave_ok).length;
    if (quer('online')) C.confere('P2-0. Nenhuma chamada saiu para a internet', `${G.asaas.G.chamadas.length} chamadas ao gateway, todas em ${G.asaas.base} (servidor falso local); ${fora} com chave errada`, G.asaas.G.chamadas.length > 0 && fora === 0);
  } catch (e) { await encerrar(); throw e; }
  return encerrar;
}
