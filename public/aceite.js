// 147: formulário de aceite do contrato/aditivo pelo link público (antes era script inline na página).
// O formulário traz data-de="/contrato/" e data-para="/api/public/contracts/" (ou os do aditivo).
(function () {
  var f = document.getElementById('acc');
  if (!f) return;
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = document.getElementById('msg'), b = f.querySelector('button');
    b.disabled = true; msg.textContent = 'Enviando…'; msg.style.color = '';
    var url = location.pathname.replace(f.getAttribute('data-de'), f.getAttribute('data-para')) + '/accept';
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: f.elements.doc.value, agree: f.elements.agree.checked }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Erro'); location.reload(); }); })
      .catch(function (err) { msg.textContent = err.message; msg.style.color = '#a40000'; b.disabled = false; });
  });
})();
