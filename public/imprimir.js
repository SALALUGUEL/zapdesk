// 147: comportamento dos botões das páginas geradas pelo servidor (impressão, 2ª via, fatura pública, contrato…),
// que têm CSP rígida de scripts (script-src 'self'; script-src-attr 'none') — nada de onclick= inline.
//   [data-imprimir]      → abre a impressão (salvar em PDF)
//   [data-selecionar]    → seleciona o texto do campo ao tocar (ex.: Pix copia e cola)
//   [data-copiar="id"]   → copia o valor/texto do elemento #id e mostra "Copiado ✓"
(function () {
  if (window.__salImprimir) return;
  window.__salImprimir = true;
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-imprimir],[data-selecionar],[data-copiar]') : null;
    if (!t) return;
    if (t.hasAttribute('data-imprimir')) { e.preventDefault(); window.print(); return; }
    if (t.hasAttribute('data-selecionar')) { if (t.select) t.select(); return; }
    var alvo = document.getElementById(t.getAttribute('data-copiar'));
    if (!alvo) return;
    var texto = 'value' in alvo ? alvo.value : alvo.textContent;
    var ok = function () { var antes = t.textContent; t.textContent = 'Copiado ✓'; setTimeout(function () { t.textContent = antes; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, function () { if (alvo.select) alvo.select(); });
    else if (alvo.select) { alvo.select(); try { document.execCommand('copy'); ok(); } catch (x) { /* o texto fica selecionado */ } }
  });
})();
