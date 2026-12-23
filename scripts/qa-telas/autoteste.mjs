// Frente 205 — QA de telas: AUTOTESTE das medições (node scripts/qa-telas/rodar.mjs --autoteste).
// Abre no navegador páginas pequenas com UM defeito plantado cada e confere que scripts/qa-telas/medir.mjs acusa
// exatamente esse tipo; e que a página certa (e cada exceção aceita) não acusa nada. Não precisa de servidor.
// Rode depois de mexer em medir.mjs ou em excecoes.mjs: medição que deixa de enxergar o defeito é pior que não medir.
import { medir } from './medir.mjs';

const BASE = '<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:14px sans-serif} button,input,select{min-height:40px;min-width:40px;font:inherit} .dlg{border:0;padding:8px;width:100%;max-width:100%;box-sizing:border-box;margin:0}</style>';
const janela = (corpo) => `${BASE}<dialog open class="dlg" id="tDlg"><h3>Ficha de teste</h3>${corpo}</dialog>`;

/** [nome, html, tipos esperados, opções] — tipos esperados vazio = a tela está certa. */
export const CASOS = [
  ['tela certa', janela('<p>Cliente Exemplo Um · (65) 99999-0101 · 22/12/2026 14:30 · R$ 1.531,80</p><button>Salvar</button><a href="#x">ver o contrato</a> assinado.'), []],
  ['janela mais larga que a tela', janela('<div style="width:520px">conteúdo largo demais para a tela</div>'), ['transbordo-janela', 'transbordo-pagina']],
  ['página mais larga que a tela', `${BASE}<div style="width:900px;height:20px"></div><p>texto de teste da página</p>`, ['transbordo-pagina']],
  ['botão fora da tela', janela('<div style="position:relative;height:60px"><button style="position:absolute;left:420px">Excluir</button></div>'), ['transbordo-janela', 'transbordo-pagina', 'fora-da-tela']],
  ['tabela larga rola no próprio quadro (certo)', janela('<div style="overflow-x:auto"><table style="width:700px"><tr><th>Coluna</th><td><button>Abrir</button></td></tr></table></div>'), []],
  ['botão com 32 px de altura', janela('<button style="min-height:0;height:32px">← Voltar</button>'), ['toque']],
  ['link sozinho com 18 px', janela('<table><tr><td><a href="#p">RES-2026-00001</a></td></tr></table>'), ['toque']],
  ['link sozinho com área de toque ampliada (certo)', janela('<style>td a{position:relative} td a::after{content:"";position:absolute;left:50%;top:50%;width:max(100%,40px);height:max(100%,40px);transform:translate(-50%,-50%)}</style><table><tr><td><a href="#p">RES-2026-00001</a></td></tr></table>'), []],
  ['campo espremido a 22 px', janela('<input style="min-width:0;width:22px">'), ['toque']],
  ['rótulo de botão cortado', janela('<button style="width:60px;overflow:hidden;white-space:nowrap">Registrar a devolução do carro</button>'), ['texto-cortado']],
  ['imagem quebrada', janela('<img src="/nao-existe-205.png" width="40" height="40" alt="foto">'), ['imagem-quebrada']],
  ['data crua', janela('<p>Vencimento: 2026-12-19</p>'), ['data-crua']],
  ['hora com segundos', janela('<p>Último backup: 22/12/2026, 20:13:17</p>'), ['data-crua']],
  ['telefone cru', janela('<p>Telefone: 65999990101</p>'), ['telefone-cru']],
  ['CPF sem máscara não é telefone (certo)', janela('<p>CPF 52998224725 · RENAVAM 00101199887</p>'), []],
  ['código com sublinhado', janela('<p>Situação: aguardando_qr</p>'), ['codigo-interno']],
  ['código de pendência', janela('<p>Falta resolver a P-204a antes de publicar.</p>'), ['codigo-interno']],
  ['permissão com ponto', janela('<p>Você precisa da permissão frota.editar para mudar o carro.</p>'), ['codigo-interno'], { permissoes: ['frota.editar'] }],
  ['e-mail, endereço de site e nome de usuário não são código (certo)', janela('<p>ana.atendente · contato@locadora_exemplo.example · https://exemplo.example/a_b/c_d.pdf</p>'), [], { permissoes: ['frota.editar'] }],
  ['exceção aceita: variável de modelo', janela('<p>Use {{nome_cliente}} e {{data_retirada}} no texto.</p>'), [], { ignorar: true }],
  ['exceção aceita: barra do calendário', janela('<button class="r2-ev" style="width:60px;overflow:hidden;white-space:nowrap">Locação: Cliente Exemplo Quatro</button>'), [], { ignorar: true }],
];

/** Roda os casos em 390 px. Devolve as falhas (lista vazia = medições funcionando). */
export async function autoteste(browser, ignorar) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const falhas = [];
  for (const [nome, html, esperados, o = {}] of CASOS) {
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(150);
    const m = await page.evaluate(medir, { celular: true, largura: 390, permissoes: o.permissoes || [], ignorar: o.ignorar ? ignorar : [] });
    const tipos = [...new Set(m.problemas.map((p) => p.tipo))].sort();
    const ok = JSON.stringify(tipos) === JSON.stringify([...esperados].sort());
    console.log(`  ${ok ? 'ok  ' : 'FALHOU'} ${nome}${ok ? '' : ` — esperado [${esperados.join(', ')}], medido [${tipos.join(', ')}] ${m.problemas.map((p) => p.detalhe).join(' ; ').slice(0, 200)}`}`);
    if (!ok) falhas.push(nome);
  }
  await ctx.close();
  return falhas;
}
