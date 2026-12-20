// Formulários longos no padrão .ds-form / .ds-field (docs/UX-PADRAO.md).
// 145: a implementação foi para public/ds.js como dsFormCampo / dsFormSecao / dsFormValidar / dsFormErroServidor /
// dsFormLigar. window.fc continua como NOME ANTIGO (rh.js, juridico.js, compras.js, app.js…) e só repassa para elas.
// Código novo deve chamar as dsForm*. Este arquivo fica para quem carrega form-campos.js sem o ds.js antes.
(() => {
  if (window.fc && window.dsFormCampo) return; // ds.js já definiu o apelido
  window.fc = {
    campo: (...a) => window.dsFormCampo(...a),
    secao: (...a) => window.dsFormSecao(...a),
    validar: (form) => window.dsFormValidar(form),
    erroServidor: (form, err, msgEl) => window.dsFormErroServidor(form, err, msgEl),
    ligar: (form, msgEl) => window.dsFormLigar(form, msgEl),
  };
})();
