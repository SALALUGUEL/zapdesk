// SAL — Área do cliente, Fornecedores, Acompanhar solicitação e Minha conta (login).
// Os formulários vêm do ZapDesk (GET /portal/api/types): o que se pergunta aqui é o mesmo que a equipe vê no painel.
// O envio vai para o ZapDesk (aba Solicitações). Se o sistema estiver fora do ar, oferece o WhatsApp.
(function () {
  const raiz = document.querySelector("[data-portal]");
  if (!raiz) return;
  const API = (document.documentElement.dataset.portalApi || "https://atendimento.aluguenasal.com.br/portal/api").replace(/\/+$/, "");
  const WHATS = "556536261030";
  const modo = raiz.dataset.portal; // cliente | fornecedor | acompanhar | conta
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const linkWhats = (txt) => `https://wa.me/${WHATS}?text=${encodeURIComponent(txt)}`;
  const quando = (s) => new Date(s * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const foraDoAr = (extra = "") => `Não conseguimos falar com o nosso sistema agora. ${extra}<a href="${linkWhats("Olá! Tentei enviar uma solicitação pelo site e não consegui.")}" target="_blank" rel="noopener">Fale conosco pelo WhatsApp</a>.`;

  // Sessão da área logada (Minha conta): token guardado neste navegador por até 30 dias
  const SESSAO = "sal-portal-sessao";
  const sessao = {
    ler() { try { return JSON.parse(localStorage.getItem(SESSAO) || "null"); } catch { return null; } },
    gravar(v) { try { localStorage.setItem(SESSAO, JSON.stringify(v)); } catch { /* ok */ } },
    sair() { try { localStorage.removeItem(SESSAO); } catch { /* ok */ } },
  };
  const json = (corpo) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });

  // Avisos sem diálogo nativo do navegador (alert/confirm/prompt): caixa própria do site, que funciona igual no celular
  // e não é bloqueada pelo navegador. (Frente 151.)
  const semTags = (m) => String(m ?? "").replace(/<[^>]+>/g, "");
  function avisar(msg) {
    let el = document.querySelector(".site-aviso");
    if (!el) { el = document.createElement("div"); el.className = "site-aviso"; el.setAttribute("role", "alert"); document.body.appendChild(el); }
    el.textContent = semTags(msg);
    el.classList.add("on");
    clearTimeout(avisar.t); avisar.t = setTimeout(() => el.classList.remove("on"), 6000);
  }
  /** Caixa de diálogo do site. Com `codigo`, mostra o texto para copiar; com `pergunta`, devolve true/false. */
  function caixaDialogo({ texto, codigo = null, pergunta = false, sim = "Confirmar" }) {
    return new Promise((resolve) => {
      const d = document.createElement("dialog");
      d.className = "site-dlg";
      d.innerHTML = `<p></p>${codigo != null ? '<textarea readonly rows="4"></textarea>' : ""}
        <div class="site-dlg-acoes">${pergunta ? '<button type="button" class="btn btn-contorno-escuro" data-n>Cancelar</button>' : ""}<button type="button" class="btn btn-primario" data-s>${esc(pergunta ? sim : "Fechar")}</button></div>`;
      d.querySelector("p").textContent = semTags(texto);
      if (codigo != null) d.querySelector("textarea").value = codigo;
      const fim = (v) => { d.close(); d.remove(); resolve(v); };
      d.querySelector("[data-s]").onclick = () => fim(true);
      const n = d.querySelector("[data-n]"); if (n) n.onclick = () => fim(false);
      d.addEventListener("cancel", (e) => { e.preventDefault(); fim(false); });
      document.body.appendChild(d);
      d.showModal();
      const ta = d.querySelector("textarea"); if (ta) { ta.focus(); ta.select(); }
    });
  }
  const confirmar = (texto, sim) => caixaDialogo({ texto, pergunta: true, sim });
  const mostrarCodigo = (texto, codigo) => caixaDialogo({ texto, codigo });

  async function chamar(caminho, opcoes = {}) {
    const s = sessao.ler();
    const headers = { ...(opcoes.headers || {}) };
    if (s?.token) headers.Authorization = `Bearer ${s.token}`;
    let r;
    try { r = await fetch(API + caminho, { ...opcoes, headers }); } catch { throw new Error(foraDoAr()); }
    const dados = await r.json().catch(() => ({}));
    if (r.status === 401 && s?.token) sessao.sair();
    if (!r.ok) throw Object.assign(new Error(esc(dados.error || "Não foi possível concluir. Tente de novo.")), { dados, status: r.status });
    return dados;
  }

  /** Baixa um arquivo que precisa da sessão (não dá para ser um link simples). */
  async function baixarComSessao(caminho, nome) {
    const s = sessao.ler();
    const r = await fetch(API + caminho, { headers: s?.token ? { Authorization: `Bearer ${s.token}` } : {} });
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(esc(d.error || "Não foi possível baixar.")); }
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: nome || "arquivo" });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  // ------------------------------------------------------------ formulários (cliente e fornecedor)
  const MASCARA = {
    phone: (v) => { const d = v.replace(/\D/g, "").slice(0, 11); return d.length > 10 ? d.replace(/(\d{2})(\d{5})(\d{0,4})/, "($1) $2-$3") : d.replace(/(\d{2})(\d{0,4})(\d{0,4})/, (m, a, b, c) => (b ? `(${a}) ${b}${c ? "-" + c : ""}` : a)); },
    doc: (v) => { const d = v.replace(/\D/g, "").slice(0, 14); return d.length <= 11 ? d.replace(/(\d{3})(\d{3})?(\d{3})?(\d{0,2})/, (m, a, b, c, e) => [a, b, c].filter(Boolean).join(".") + (e ? "-" + e : "")) : d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2})/, "$1.$2.$3/$4-$5"); },
    plate: (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7),
  };

  function campo(f) {
    const id = `pf-${f.k}`;
    const req = f.req ? " required" : "";
    const ajuda = f.help ? `<small class="ajuda">${esc(f.help)}</small>` : "";
    const rotulo = `<label for="${id}">${esc(f.label)}${f.req ? ' <b class="obrig" aria-hidden="true">*</b>' : ' <small class="opc">(opcional)</small>'}</label>`;
    const largo = ["textarea", "multi", "file"].includes(f.type) || f.k === "name" || f.k === "location";
    let entrada = "";
    switch (f.type) {
      case "textarea": entrada = `<textarea id="${id}" name="${f.k}" maxlength="${f.max || 2000}"${req}></textarea>`; break;
      case "select": entrada = `<select id="${id}" name="${f.k}"${req}><option value="">Escolha…</option>${f.opts.map((o) => `<option>${esc(o)}</option>`).join("")}</select>`; break;
      case "multi": entrada = `<div class="opcoes" id="${id}">${f.opts.map((o) => `<label class="chip"><input type="checkbox" name="${f.k}" value="${esc(o)}"> ${esc(o)}</label>`).join("")}</div>`; break;
      case "yesno": entrada = `<div class="opcoes" id="${id}"><label class="chip"><input type="radio" name="${f.k}" value="sim"${req}> Sim</label><label class="chip"><input type="radio" name="${f.k}" value="nao"> Não</label></div>`; break;
      case "date": entrada = `<input id="${id}" type="date" name="${f.k}"${req}>`; break;
      case "datetime": entrada = `<input id="${id}" type="datetime-local" name="${f.k}"${req}>`; break;
      case "number": entrada = `<input id="${id}" type="text" inputmode="numeric" name="${f.k}"${req}>`; break;
      case "phone": entrada = `<input id="${id}" type="tel" name="${f.k}" autocomplete="tel" placeholder="(65) 90000-0000" data-mascara="phone"${req}>`; break;
      case "email": entrada = `<input id="${id}" type="email" name="${f.k}" autocomplete="email"${req}>`; break;
      case "doc": entrada = `<input id="${id}" type="text" inputmode="numeric" name="${f.k}" data-mascara="doc"${req}>`; break;
      case "plate": entrada = `<input id="${id}" type="text" name="${f.k}" autocapitalize="characters" placeholder="ABC1D23" data-mascara="plate"${req}>`; break;
      case "file": entrada = `<input id="${id}" type="file" name="files" multiple accept="image/*,application/pdf"><div class="arquivos" aria-live="polite"></div>`; break;
      default: entrada = `<input id="${id}" type="text" name="${f.k}" maxlength="${f.max || 300}"${f.k === "name" ? ' autocomplete="name"' : ""}${f.cnpj ? ' inputmode="numeric" data-mascara="doc"' : ""}${req}>`;
    }
    return `<div class="${largo ? "full" : ""}">${rotulo}${entrada}${ajuda}</div>`;
  }

  function montarFormulario(cfg, form) {
    const contato = ["name", "phone", "email", "doc", "contact_name"];
    const sobre = form.fields.filter((f) => !contato.includes(f.k));
    const quem = form.fields.filter((f) => contato.includes(f.k));
    return `
      <form class="form-card portal-form" novalidate>
        <button type="button" class="voltar" data-voltar>← Escolher outro assunto</button>
        <h2><span aria-hidden="true">${form.icon}</span> ${esc(form.label)}</h2>
        <p class="sub">${esc(form.desc)}</p>
        ${form.note ? `<p class="nota">⚠️ ${esc(form.note)}</p>` : ""}
        <input type="hidden" name="type" value="${esc(form.id)}">
        <div class="isca" aria-hidden="true"><label>Não preencha <input type="text" name="nao_preencha" tabindex="-1" autocomplete="off"></label></div>
        <h3>${form.audience === "fornecedor" ? "Sua empresa" : "Seus dados"}</h3>
        <div class="campos">${quem.map(campo).join("")}</div>
        <h3>${form.audience === "fornecedor" ? "Detalhes" : "Sobre o pedido"}</h3>
        <div class="campos">${sobre.map(campo).join("")}</div>
        <label class="consentimento"><input type="checkbox" name="consent" value="1" required>
          Concordo que a SAL use estes dados para atender esta solicitação e entrar em contato comigo, conforme a Lei Geral de Proteção de Dados (LGPD).</label>
        <button class="btn btn-primario btn-bloco" type="submit">Enviar solicitação</button>
        <div class="aviso" role="status" aria-live="polite"></div>
      </form>`;
  }

  function ligarMascaras(el) {
    el.querySelectorAll("[data-mascara]").forEach((i) => i.addEventListener("input", () => { i.value = MASCARA[i.dataset.mascara](i.value); }));
    el.querySelectorAll('input[type="file"]').forEach((i) => i.addEventListener("change", () => {
      const lista = i.parentElement.querySelector(".arquivos") || i.closest("form")?.querySelector(".arquivos");
      if (!lista) return;
      const max = Number(i.dataset.max || 6);
      const mb = Number(i.dataset.maxMb || 10);
      const arqs = [...i.files];
      const grandes = arqs.filter((a) => a.size > mb * 1024 * 1024);
      lista.innerHTML = arqs.map((a) => `<span>${a.type.startsWith("image/") ? "🖼️" : "📄"} ${esc(a.name)}</span>`).join("")
        + (arqs.length > max ? `<b class="erro-txt">Escolha no máximo ${max} arquivos.</b>` : "")
        + (grandes.length ? `<b class="erro-txt">Arquivo maior que ${mb} MB: ${esc(grandes[0].name)}</b>` : "");
    }));
  }

  function telaSucesso(r, form) {
    const url = `acompanhar.html?p=${encodeURIComponent(r.protocol)}`;
    const prazo = r.sla_hours <= 2 ? "em até 2 horas" : r.sla_hours <= 24 ? "em até 1 dia útil" : r.sla_hours <= 72 ? "em até 3 dias úteis" : "nos próximos dias úteis";
    return `
      <div class="form-card sucesso">
        <div class="ok-icone" aria-hidden="true">✓</div>
        <h2>Recebemos sua solicitação!</h2>
        <p>${esc(form.label)} — nossa equipe responde ${prazo}. Você também recebeu estes dados no WhatsApp.</p>
        <div class="protocolo">
          <div><small>Protocolo</small><strong>${esc(r.protocol)}</strong></div>
          <div><small>Chave de acompanhamento</small><strong>${esc(r.key)}</strong></div>
        </div>
        <p class="sub">Anote ou tire um print: com o protocolo e a chave você acompanha o andamento e conversa com a nossa equipe.</p>
        <div class="acoes">
          <a class="btn btn-primario" href="${url}" data-salvar-chave>Acompanhar agora</a>
          <button type="button" class="btn btn-contorno-escuro" data-copiar="${esc(`Protocolo ${r.protocol} · Chave ${r.key}`)}">Copiar protocolo e chave</button>
          <button type="button" class="btn btn-contorno-escuro" data-voltar>Enviar outra solicitação</button>
        </div>
        ${sessao.ler()?.token ? `<p class="sub" style="margin-top:14px">Ela já aparece em <a href="minha-conta.html">Minha conta › Meus pedidos</a>.</p>` : `<p class="sub" style="margin-top:14px">Dica: em <a href="minha-conta.html${form.audience === "fornecedor" ? "?tipo=fornecedor" : ""}">Minha conta</a> você entra com o seu WhatsApp e vê todos os seus pedidos e documentos, sem precisar da chave.</p>`}
      </div>`;
  }

  async function iniciarFormularios() {
    const grade = $(".portal-assuntos", raiz);
    const palco = $(".portal-palco", raiz);
    let cfg;
    try { cfg = await chamar("/types"); } catch (e) {
      grade.innerHTML = `<div class="aviso erro" style="display:block">${e.message}</div>`; return;
    }
    if (!cfg.enabled) {
      grade.innerHTML = `<div class="aviso erro" style="display:block">O envio pelo site está pausado no momento. <a href="${linkWhats("Olá! Preciso de atendimento.")}" target="_blank" rel="noopener">Fale conosco pelo WhatsApp</a>.</div>`;
      return;
    }
    const forms = cfg.forms.filter((f) => f.audience === modo);
    // logado: aviso no topo e dados já preenchidos; sem login: convite para entrar
    let preencher = null;
    const faixa = document.createElement("div");
    faixa.className = "portal-sessao";
    grade.before(faixa);
    const contaUrl = `minha-conta.html${modo === "fornecedor" ? "?tipo=fornecedor" : ""}`;
    faixa.innerHTML = `<span>Já tem cadastro com a SAL? <a href="${contaUrl}">Entre com o seu CPF ou CNPJ</a> para ver seus pedidos e documentos.</span>`;
    if (sessao.ler()?.token && sessao.ler()?.audience === modo) {
      chamar("/me").then((me) => {
        preencher = me.prefill;
        faixa.classList.add("logado");
        faixa.innerHTML = `<span>👋 Olá, <b>${esc(me.account.first_name || "")}</b>! Seus dados já vêm preenchidos.</span><a class="btn btn-contorno-escuro" href="minha-conta.html">Minha conta</a>`;
        const aberto = $("form", palco);
        if (aberto) preencherForm(aberto);
      }).catch(() => { /* sessão vencida: segue sem login */ });
    }
    const preencherForm = (el) => {
      if (!preencher) return;
      for (const [k, v] of Object.entries(preencher)) {
        const i = el.querySelector(`[name="${k}"]`);
        if (i && v && !i.value) { i.value = i.dataset.mascara ? MASCARA[i.dataset.mascara](String(v)) : v; }
      }
    };
    grade.innerHTML = forms.map((f) => `
      <button type="button" class="assunto" data-form="${esc(f.id)}">
        <span class="assunto-icone" aria-hidden="true">${f.icon}</span>
        <strong>${esc(f.label)}</strong><span>${esc(f.desc)}</span>
      </button>`).join("");
    const mostrarGrade = () => { palco.innerHTML = ""; palco.hidden = true; grade.hidden = false; history.replaceState(null, "", location.pathname); grade.scrollIntoView({ behavior: "smooth", block: "start" }); };
    const abrir = (id) => {
      const form = forms.find((f) => f.id === id);
      if (!form) return;
      grade.hidden = true; palco.hidden = false;
      palco.innerHTML = montarFormulario(cfg, form);
      history.replaceState(null, "", `#${id}`);
      const el = $("form", palco);
      ligarMascaras(el);
      preencherForm(el);
      el.querySelector("[data-voltar]").onclick = mostrarGrade;
      palco.scrollIntoView({ behavior: "smooth", block: "start" });
      el.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const aviso = $(".aviso", el);
        aviso.className = "aviso"; aviso.innerHTML = "";
        el.querySelectorAll(".invalido").forEach((x) => x.classList.remove("invalido"));
        // conferência rápida antes de enviar (o servidor confere tudo de novo)
        const faltando = [...el.querySelectorAll("[required]")].filter((i) => (i.type === "radio" ? !el.querySelector(`input[name="${i.name}"]:checked`) : i.type === "checkbox" ? !i.checked : !i.value.trim()));
        const multis = form.fields.filter((f) => f.type === "multi" && f.req && !el.querySelector(`input[name="${f.k}"]:checked`));
        if (faltando.length || multis.length) {
          faltando.forEach((i) => i.closest("div, label")?.classList.add("invalido"));
          multis.forEach((f) => $(`#pf-${f.k}`, el)?.parentElement.classList.add("invalido"));
          aviso.className = "aviso erro"; aviso.textContent = "Preencha os campos marcados.";
          (faltando[0] || $(`#pf-${multis[0].k}`, el)).focus?.();
          return;
        }
        const arquivos = el.querySelector('input[type="file"]');
        if (arquivos && (arquivos.files.length > cfg.max_files || [...arquivos.files].some((a) => a.size > cfg.max_file_mb * 1024 * 1024))) {
          aviso.className = "aviso erro"; aviso.textContent = `Envie até ${cfg.max_files} arquivos de até ${cfg.max_file_mb} MB cada.`; return;
        }
        const botao = el.querySelector('button[type="submit"]');
        botao.disabled = true; botao.textContent = "Enviando…";
        const fd = new FormData(el);
        fd.append("page", location.href.slice(0, 300));
        try {
          const r = await chamar("/requests", { method: "POST", body: fd });
          try { sessionStorage.setItem(`sal-chave-${r.protocol}`, r.key); } catch { /* ok */ }
          palco.innerHTML = telaSucesso(r, form);
          palco.querySelector("[data-voltar]").onclick = mostrarGrade;
          palco.querySelector("[data-copiar]").onclick = (e2) => { navigator.clipboard?.writeText(e2.target.dataset.copiar); e2.target.textContent = "Copiado ✓"; };
          palco.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (e) {
          aviso.className = "aviso erro";
          aviso.innerHTML = e.dados?.errors ? `<b>Confira:</b><ul>${e.dados.errors.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : e.message;
          botao.disabled = false; botao.textContent = "Enviar solicitação";
        }
      });
    };
    grade.addEventListener("click", (e) => { const b = e.target.closest("[data-form]"); if (b) abrir(b.dataset.form); });
    document.querySelectorAll("[data-abrir-form]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); abrir(a.dataset.abrirForm); }));
    if (location.hash) abrir(location.hash.slice(1));
  }

  // ------------------------------------------------------------ andamento (usado em Acompanhar e em Minha conta)
  /**
   * Mostra a linha do tempo e o formulário de resposta.
   * op.anexo(a, v) → HTML do anexo; op.responder(FormData, v) → Promise com o andamento atualizado; op.topo → HTML antes do cartão.
   */
  function mostrarAndamento(palco, v, op) {
    const autor = (e) => (e.author === "cliente" ? (v.audience === "fornecedor" ? "Sua empresa" : "Você") : e.author === "equipe" ? "Equipe SAL" : "SAL");
    const rotulo = { criada: "abriu a solicitação", status: "atualizou a situação" };
    palco.hidden = false;
    palco.innerHTML = `${op.topo || ""}
      <div class="form-card">
        <div class="acomp-topo"><div><small>Protocolo ${esc(v.protocol)}</small><h2>${esc(v.label)}</h2></div>
          <span class="selo selo-${esc(v.status)}">${esc(v.status_label)}</span></div>
        <p class="sub">Aberta em ${quando(v.created_at)}${v.plate ? ` · placa ${esc(v.plate)}` : ""} · última atualização ${quando(v.updated_at)}</p>
        <ol class="linha-tempo">${v.events.map((e) => `
          <li class="ev ev-${esc(e.author)} ev-${esc(e.kind)}">
            <div class="ev-topo"><b>${autor(e)}</b> ${rotulo[e.kind] ? `<span>${rotulo[e.kind]}</span>` : ""} <small>${quando(e.at)}</small></div>
            ${e.text ? `<div class="ev-texto">${esc(e.text).replace(/\n/g, "<br>")}</div>` : ""}
            ${e.attachments?.length ? `<div class="ev-anexos">${e.attachments.map((a) => (a.available ? op.anexo(a, v) : `<span>📎 ${esc(a.name)} (removido)</span>`)).join("")}</div>` : ""}
          </li>`).join("")}</ol>
        ${v.open ? `
        <form class="portal-resposta">
          <h3>Responder à equipe</h3>
          <textarea name="text" maxlength="3000" placeholder="Escreva sua mensagem…"></textarea>
          <div class="resp-linha"><input type="file" name="files" multiple accept="image/*,application/pdf"><button class="btn btn-primario" type="submit">Enviar</button></div>
          <div class="arquivos" aria-live="polite"></div>
          <div class="aviso" role="status" aria-live="polite"></div>
        </form>` : `<p class="nota">Esta solicitação foi encerrada. Precisa de algo mais? <a href="${v.audience === "fornecedor" ? "fornecedores.html" : "cliente.html"}">Abra uma nova solicitação</a>.</p>`}
      </div>`;
    const f = $(".portal-resposta", palco);
    if (!f) return;
    ligarMascaras(f);
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const aviso = $(".aviso", f);
      if (!f.text.value.trim() && !f.files.files.length) { aviso.className = "aviso erro"; aviso.textContent = "Escreva uma mensagem ou anexe um arquivo."; return; }
      const b = f.querySelector("button"); b.disabled = true;
      try { mostrarAndamento(palco, await op.responder(new FormData(f), v), op); } catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; b.disabled = false; }
    });
  }

  // ------------------------------------------------------------ acompanhar (protocolo + chave)
  function iniciarAcompanhar() {
    const busca = $(".portal-busca", raiz);
    const palco = $(".portal-palco", raiz);
    const q = new URLSearchParams(location.search);
    if (q.get("p")) {
      busca.protocol.value = q.get("p");
      try { const k = sessionStorage.getItem(`sal-chave-${q.get("p")}`); if (k) busca.key.value = k; } catch { /* ok */ }
    }
    const op = {
      anexo: (a, v) => `<a href="${API}/file/${a.id}?p=${encodeURIComponent(v.protocol)}&k=${encodeURIComponent(busca.key.value)}">📎 ${esc(a.name)}</a>`,
      responder: (fd, v) => { fd.append("protocol", v.protocol); fd.append("key", busca.key.value); return chamar("/reply", { method: "POST", body: fd }); },
    };
    busca.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const aviso = $(".aviso", busca);
      aviso.className = "aviso"; aviso.innerHTML = "";
      const fd = new FormData(busca);
      const b = busca.querySelector("button"); b.disabled = true;
      try { mostrarAndamento(palco, await chamar("/track", { method: "POST", body: fd }), op); history.replaceState(null, "", `?p=${encodeURIComponent(fd.get("protocol").trim().toUpperCase())}`); palco.scrollIntoView({ behavior: "smooth", block: "start" }); }
      catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; palco.hidden = true; }
      b.disabled = false;
    });
    if (busca.protocol.value && busca.key.value) busca.requestSubmit();
  }

  // ------------------------------------------------------------ Minha conta (login por CPF/CNPJ + código no WhatsApp ou e-mail)
  const tamanho = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const iconeArq = (nome) => (/\.(jpe?g|png|webp|heic)$/i.test(nome) ? "🖼️" : /\.pdf$/i.test(nome) ? "📕" : /\.(xlsx?|ods|csv)$/i.test(nome) ? "📊" : /\.(docx?|odt)$/i.test(nome) ? "📝" : "📄");
  const dataIso = (s) => new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  function iniciarConta() {
    const palco = $(".portal-palco", raiz);
    const q = new URLSearchParams(location.search);
    let publico = q.get("tipo") === "fornecedor" ? "fornecedor" : "cliente";

    // ---------- entrar
    function telaEntrar(etapa = "documento", dados = {}) {
      const s = sessao.ler();
      if (s?.token) return telaPainel();
      palco.hidden = false;
      const fornecedor = publico === "fornecedor";
      const rotuloDoc = "CPF ou CNPJ";
      const ondeTxt = (o) => (o.channel === "email" ? `E-mail <b>${esc(o.hint)}</b>` : `WhatsApp <b>${esc(o.hint)}</b>`);
      palco.innerHTML = `
        <div class="form-card conta-entrar">
          <h2>Entrar na ${fornecedor ? "Área do fornecedor" : "Área do cliente"}</h2>
          <div class="opcoes publico" role="radiogroup" aria-label="Quem é você">
            <label class="chip"><input type="radio" name="publico" value="cliente"${!fornecedor ? " checked" : ""}> Sou cliente</label>
            <label class="chip"><input type="radio" name="publico" value="fornecedor"${fornecedor ? " checked" : ""}> Sou fornecedor</label>
          </div>
          ${etapa === "documento" ? `
          <form data-etapa="documento">
            <p class="sub">Digite ${fornecedor ? "o CPF ou CNPJ cadastrado como fornecedor" : "o seu CPF (ou o CNPJ da empresa) cadastrado na SAL"}. Depois você escolhe se quer receber o código de acesso no WhatsApp ou no e-mail do cadastro.</p>
            <label for="c-doc">${rotuloDoc}</label>
            <input id="c-doc" type="text" inputmode="numeric" name="doc" autocomplete="username" placeholder="${fornecedor ? "00.000.000/0000-00" : "000.000.000-00"}" data-mascara="doc" value="${esc(dados.doc || "")}" required>
            <button class="btn btn-primario btn-bloco" type="submit">Continuar</button>
            <div class="aviso" role="status" aria-live="polite"></div>
            <div class="precad-chamada">
              <b>Ainda não tem cadastro com a SAL?</b>
              <span>Faça seu pré-cadastro aqui mesmo, em 1 minuto.</span>
              <button type="button" class="btn btn-amarelo btn-bloco" data-ir="precadastro">Fazer pré-cadastro</button>
            </div>
          </form>` : etapa === "precadastro" ? `
          <form data-etapa="precadastro">
            <h3 style="margin:4px 0 6px">Pré-cadastro${fornecedor ? " de fornecedor" : ""}</h3>
            ${dados.motivo ? `<div class="aviso info">${esc(dados.motivo)}</div>` : ""}
            <p class="sub">Preencha os dados abaixo. Enviamos um código para o seu WhatsApp para confirmar o número e, em seguida, você já entra na sua ${fornecedor ? "Área do fornecedor" : "Área do cliente"}.</p>
            <label for="g-doc">CPF ou CNPJ</label>
            <input id="g-doc" type="text" inputmode="numeric" name="doc" data-mascara="doc" value="${esc(dados.doc || "")}" required>
            <label for="g-nome" style="margin-top:10px">${fornecedor ? "Nome ou razão social" : "Nome completo (ou nome da empresa, se for CNPJ)"}</label>
            <input id="g-nome" type="text" name="name" autocomplete="name" value="${esc(dados.name || "")}" required>
            <label for="g-tel" style="margin-top:10px">WhatsApp</label>
            <input id="g-tel" type="tel" name="phone" inputmode="tel" autocomplete="tel" placeholder="(65) 99999-9999" data-mascara="phone" value="${esc(dados.phone || "")}" required>
            <label for="g-mail" style="margin-top:10px">E-mail <small>(opcional)</small></label>
            <input id="g-mail" type="email" name="email" autocomplete="email" value="${esc(dados.email || "")}">
            ${fornecedor ? `<label for="g-nota" style="margin-top:10px">O que você fornece ou qual serviço presta?</label>
            <textarea id="g-nota" name="note" rows="2" maxlength="300" placeholder="Ex.: peças automotivas, pneus, funilaria, lavagem…" required>${esc(dados.note || "")}</textarea>` : ""}
            <label class="consentimento"><input type="checkbox" name="consent" required${dados.consent ? " checked" : ""}> <span>Autorizo a SAL a usar estes dados para o meu cadastro e para falar comigo, conforme a LGPD.</span></label>
            ${fornecedor ? "" : `<label class="consentimento"><input type="checkbox" name="mkt_optin"${dados.mkt_optin ? " checked" : ""}> <span>Quero receber promoções e novidades da SAL pelo WhatsApp (opcional; para cancelar, é só responder SAIR).</span></label>`}
            <button class="btn btn-primario btn-bloco" type="submit">Enviar código para o meu WhatsApp</button>
            <p class="sub alternar"><button type="button" class="voltar" data-ir="documento">← Já tenho cadastro: entrar</button></p>
            <div class="aviso" role="status" aria-live="polite"></div>
          </form>` : etapa === "precodigo" ? `
          <form data-etapa="precodigo">
            <p class="sub">Enviamos um código para o WhatsApp <b>${esc(dados.hint || "")}</b>. Digite-o para concluir o pré-cadastro.</p>
            <label for="g-cod">Código</label>
            <input id="g-cod" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" class="codigo" required>
            <button class="btn btn-primario btn-bloco" type="submit">Concluir e entrar</button>
            <p class="sub alternar"><button type="button" class="voltar" data-ir="precadastro">← Corrigir os dados</button></p>
            <div class="aviso" role="status" aria-live="polite"></div>
          </form>` : etapa === "canal" ? `
          <form data-etapa="canal">
            <p class="sub">${esc(dados.docFmt || "")} — onde você quer receber o código de 6 dígitos?</p>
            <div class="canais">
              ${(dados.options || []).map((o, i) => `<label class="chip canal"><input type="radio" name="channel" value="${esc(o.channel)}"${i === 0 ? " checked" : ""}> ${o.channel === "email" ? "📧" : "💬"} ${ondeTxt(o)}</label>`).join("")}
            </div>
            ${dados.options?.length ? `<button class="btn btn-primario btn-bloco" type="submit">Enviar código</button>` : ""}
            <p class="sub alternar"><button type="button" class="voltar" data-ir="documento">← Trocar documento</button>${dados.has_password ? ` · <button type="button" class="voltar" data-ir="senha">Entrar com senha</button>` : ""}</p>
            <p class="sub">Não reconhece esse WhatsApp ou e-mail? <button type="button" class="voltar" data-ir="pedido">Peça a liberação com o seu contato atual</button></p>
            <div class="aviso" role="status" aria-live="polite"></div>
          </form>` : etapa === "codigo" ? `
          <form data-etapa="codigo">
            <p class="sub">Enviamos o código para o ${dados.channel === "email" ? "e-mail" : "WhatsApp"} <b>${esc(dados.hint || "")}</b>. Ele vale por 10 minutos.${dados.channel === "email" ? " Se não aparecer, olhe também a caixa de spam." : ""}</p>
            <label for="c-cod">Código</label>
            <input id="c-cod" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" class="codigo" required>
            <button class="btn btn-primario btn-bloco" type="submit">Entrar</button>
            <p class="sub alternar"><button type="button" class="voltar" data-ir="canal">← Receber de outro jeito</button> · <button type="button" class="voltar" data-reenviar disabled>Reenviar código (60s)</button></p>
            <div class="aviso" role="status" aria-live="polite"></div>
          </form>` : etapa === "pedido" ? `
          <form data-etapa="pedido">
            <h3 style="margin:4px 0 6px">Pedir liberação do acesso</h3>
            <p class="sub">${esc(dados.docFmt || MASCARA.doc(dados.doc || ""))} — informe seu WhatsApp atual. Vamos mandar um código para confirmar que o número é seu; depois a nossa equipe confere e libera o acesso, e você recebe o aviso.</p>
            <label for="p-nome">Nome completo</label>
            <input id="p-nome" type="text" name="name" autocomplete="name" value="${esc(dados.name || "")}" required>
            <label for="p-tel" style="margin-top:10px">WhatsApp</label>
            <input id="p-tel" type="tel" name="phone" inputmode="tel" autocomplete="tel" placeholder="(65) 99999-9999" data-mascara="phone" value="${esc(dados.phone || "")}" required>
            <label for="p-mail" style="margin-top:10px">E-mail <small>(opcional)</small></label>
            <input id="p-mail" type="email" name="email" autocomplete="email" value="${esc(dados.email || "")}">
            <label for="p-doc" style="margin-top:10px">Foto do documento <small>(opcional)</small></label>
            <input id="p-doc" type="file" name="files" accept="image/*,application/pdf" multiple>
            <p class="sub">${fornecedor ? "Cartão CNPJ ou documento do responsável" : "RG, CNH ou cartão CNPJ"} (até 3 fotos ou PDF). <b>Com o documento, a liberação é mais rápida.</b></p>
            <button class="btn btn-primario btn-bloco" type="submit">Enviar código para o meu WhatsApp</button>
            <p class="sub alternar"><button type="button" class="voltar" data-ir="documento">← Voltar</button></p>
            <div class="aviso" role="status" aria-live="polite"></div>
          </form>` : etapa === "pedidocodigo" ? `
          <form data-etapa="pedidocodigo">
            <p class="sub">Enviamos um código para o ${dados.channel === "email" ? "e-mail" : "WhatsApp"} <b>${esc(dados.hint || "")}</b>. Digite-o para confirmar o pedido.</p>
            <label for="p-cod">Código</label>
            <input id="p-cod" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" class="codigo" required>
            <button class="btn btn-primario btn-bloco" type="submit">Confirmar pedido</button>
            <p class="sub alternar"><button type="button" class="voltar" data-ir="pedido">← Corrigir os dados</button></p>
            <div class="aviso" role="status" aria-live="polite"></div>
          </form>` : etapa === "pedidook" ? `
          <div class="aviso ok" style="display:block">✅ ${esc(dados.message || "Recebemos seu pedido.")}</div>
          <p class="sub alternar"><button type="button" class="voltar" data-ir="documento">← Voltar ao início</button></p>` : `
          <form data-etapa="senha">
            <p class="sub">Para quem já criou uma senha em "Minha conta".</p>
            <label for="c-doc2">${rotuloDoc}</label>
            <input id="c-doc2" type="text" inputmode="numeric" name="doc" autocomplete="username" data-mascara="doc" value="${esc(dados.doc || "")}" required>
            <label for="c-senha" style="margin-top:10px">Senha</label>
            <input id="c-senha" type="password" name="password" autocomplete="current-password" required>
            <button class="btn btn-primario btn-bloco" type="submit">Entrar</button>
            <p class="sub alternar"><button type="button" class="voltar" data-ir="documento">Entrar com código (WhatsApp ou e-mail)</button></p>
            <div class="aviso" role="status" aria-live="polite"></div>
          </form>`}
          ${etapa === "documento" ? `<p class="sub rodape-entrar"><button type="button" class="voltar" data-ir="senha">Prefiro entrar com senha</button></p>` : ""}
        </div>`;
      const f = $("form", palco);
      if (!f) { palco.querySelectorAll("[data-ir]").forEach((b) => (b.onclick = () => telaEntrar(b.dataset.ir, {}))); return; }
      ligarMascaras(f);
      const aviso = $(".aviso", f);
      const erro = (e) => { aviso.className = "aviso erro"; aviso.innerHTML = e.message; };
      palco.querySelectorAll('input[name="publico"]').forEach((r) => r.addEventListener("change", () => {
        publico = r.value; history.replaceState(null, "", publico === "fornecedor" ? "?tipo=fornecedor" : location.pathname); telaEntrar(etapa === "senha" ? "senha" : etapa === "precadastro" ? "precadastro" : "documento", etapa === "precadastro" ? { doc: f.doc?.value } : {});
      }));
      palco.querySelectorAll("[data-ir]").forEach((b) => (b.onclick = () => telaEntrar(b.dataset.ir, { ...dados, doc: f.doc?.value || dados.doc })));
      const botao = f.querySelector('button[type="submit"]');
      const pedirCodigo = async (channel) => {
        const r = await chamar("/login/code", json({ audience: publico, doc: dados.doc, channel }));
        telaEntrar("codigo", { ...dados, channel: r.channel, hint: r.hint });
      };
      if (etapa === "pedidocodigo" || etapa === "precodigo") {
        f.code.addEventListener("input", () => { f.code.value = f.code.value.replace(/\D/g, "").slice(0, 6); if (f.code.value.length === 6) f.requestSubmit(); });
        f.code.focus();
      }
      if (etapa === "codigo") {
        const reenviar = $("[data-reenviar]", f);
        let falta = 60;
        const t = setInterval(() => { falta -= 1; reenviar.textContent = falta > 0 ? `Reenviar código (${falta}s)` : "Reenviar código"; if (falta <= 0) { reenviar.disabled = false; clearInterval(t); } }, 1000);
        reenviar.onclick = async () => { reenviar.disabled = true; try { await pedirCodigo(dados.channel); } catch (e) { erro(e); } };
        f.code.addEventListener("input", () => { f.code.value = f.code.value.replace(/\D/g, "").slice(0, 6); if (f.code.value.length === 6) f.requestSubmit(); });
        f.code.focus();
      }
      if (!botao) return;
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        aviso.className = "aviso"; aviso.innerHTML = "";
        if (!f.checkValidity()) { erro(new Error("Preencha os campos.")); return; }
        botao.disabled = true;
        try {
          if (etapa === "precadastro") {
            const pre = { doc: f.doc.value, name: f.elements.name.value, phone: f.elements.phone.value, email: f.elements.email.value, note: f.elements.note?.value || "", consent: true, mkt_optin: f.elements.mkt_optin?.checked ? "1" : "", page: location.href };
            let r;
            try { r = await chamar("/signup/start", json({ audience: publico, ...pre })); } catch (e) {
              if (e.dados?.code !== "JA_CADASTRADO") throw e;
              erro(e);
              aviso.innerHTML += ` <button type="button" class="btn btn-primario" data-entrar style="margin-top:10px">Entrar com este CPF/CNPJ</button>`;
              $("[data-entrar]", aviso).onclick = () => telaEntrar("documento", { doc: pre.doc });
              return;
            }
            return telaEntrar("precodigo", { ...dados, ...pre, motivo: "", token: r.token, hint: r.hint });
          }
          if (etapa === "precodigo") {
            const r = await chamar("/signup/verify", json({ token: dados.token, code: f.code.value }));
            sessao.gravar({ token: r.token, audience: publico, expires_at: r.expires_at });
            return telaPainel();
          }
          if (etapa === "pedido") {
            const arquivos = [...(f.elements.files.files || [])];
            if (arquivos.length > 3) throw new Error("Envie no máximo 3 fotos ou PDFs.");
            const grande = arquivos.find((a) => a.size > 10 * 1048576);
            if (grande) throw new Error(`"${esc(grande.name)}" passa de 10 MB.`);
            const pedido = { name: f.elements.name.value, phone: f.elements.phone.value, email: f.elements.email.value };
            const r = await chamar("/access/start", json({ audience: publico, doc: dados.doc, ...pedido, channel: "whatsapp" }));
            return telaEntrar("pedidocodigo", { ...dados, ...pedido, arquivos, token: r.token, hint: r.hint, channel: r.channel });
          }
          if (etapa === "pedidocodigo") {
            const fd = new FormData();
            fd.append("token", dados.token); fd.append("code", f.code.value);
            for (const a of dados.arquivos || []) fd.append("files", a, a.name);
            const r = await chamar("/access/verify", { method: "POST", body: fd });
            return telaEntrar("pedidook", { message: r.message });
          }
          if (etapa === "documento") {
            const doc = f.doc.value;
            let r;
            try { r = await chamar("/login/start", json({ audience: publico, doc })); } catch (e) {
              if (e.dados?.code === "NAO_CADASTRADO") return telaEntrar("precadastro", { doc, motivo: `Não encontramos ${publico === "fornecedor" ? "fornecedor cadastrado" : "cadastro"} com o ${MASCARA.doc(doc)}. Faça seu pré-cadastro agora: leva 1 minuto.` });
              if (e.dados?.code !== "SEM_CONTATO") throw e;
              erro(e);
              aviso.innerHTML += ` <button type="button" class="btn btn-primario" data-pedir style="margin-top:10px">Pedir liberação do acesso</button>`;
              $("[data-pedir]", aviso).onclick = () => telaEntrar("pedido", { doc, docFmt: MASCARA.doc(doc) });
              return;
            }
            return telaEntrar("canal", { doc, docFmt: MASCARA.doc(doc), options: r.options, has_password: r.has_password });
          }
          if (etapa === "canal") return await pedirCodigo(f.querySelector('input[name="channel"]:checked')?.value);
          const r = etapa === "codigo"
            ? await chamar("/login/verify", json({ audience: publico, doc: dados.doc, code: f.code.value }))
            : await chamar("/login/password", json({ audience: publico, doc: f.doc.value, password: f.password.value }));
          sessao.gravar({ token: r.token, audience: publico, expires_at: r.expires_at });
          telaPainel();
        } catch (e) {
          erro(e);
          if (["CODIGO_BLOQUEADO", "CODIGO_EXPIRADO"].includes(e.dados?.code)) aviso.innerHTML += ` <button type="button" class="voltar" data-ir2>Pedir novo código</button>`;
          const novo = $("[data-ir2]", aviso); if (novo) novo.onclick = () => telaEntrar(etapa === "precodigo" ? "precadastro" : "canal", dados);
        } finally { botao.disabled = false; }
      });
    }

    // ---------- painel
    let me = null;
    let aba = q.get("aba") || "pedidos";
    async function telaPainel() {
      palco.hidden = false;
      palco.innerHTML = `<div class="form-card"><p class="sub">Carregando…</p></div>`;
      try { me = await chamar("/me"); } catch (e) {
        if (e.status === 401 || e.status === 403) { sessao.sair(); telaEntrar(); if (e.status === 403) { const a = $(".aviso", palco); a.className = "aviso erro"; a.innerHTML = e.message; } return; }
        palco.innerHTML = `<div class="form-card"><div class="aviso erro" style="display:block">${e.message}</div></div>`; return;
      }
      publico = me.account.audience;
      const sup = me.account.supplier;
      palco.innerHTML = `
        <div class="conta-topo">
          <div><h2>Olá, ${esc(me.account.first_name || "")}!</h2>
            <p class="sub">${sup ? `${esc(sup.name)} · cadastro de fornecedor: <span class="selo selo-sup-${esc(sup.status)}">${esc(sup.status_label)}</span>` : esc(me.account.doc_hint || me.account.phone_hint || "")}</p></div>
          <button type="button" class="btn btn-contorno-escuro" data-sair>Sair</button>
        </div>
        <div class="abas" role="tablist">
          <button type="button" role="tab" data-aba="pedidos">📋 Meus pedidos</button>
          ${me.account.docs_enabled ? `<button type="button" role="tab" data-aba="documentos">📁 Documentos</button>` : ""}
          ${me.account.finance_enabled ? `<button type="button" role="tab" data-aba="financeiro">💰 Financeiro</button>` : ""}
          ${sup?.status === "aprovado" ? `<button type="button" role="tab" data-aba="requisicoes">🧾 Requisições</button>` : ""}
          ${me.portais?.frota ? `<button type="button" role="tab" data-aba="frota">🚚 Minha frota</button>` : ""}
          ${me.portais?.motorista ? `<button type="button" role="tab" data-aba="motorista">🪪 Motorista</button>` : ""}
          ${me.portais?.proprietario ? `<button type="button" role="tab" data-aba="proprietario">📈 Meus carros</button>` : ""}
          <button type="button" role="tab" data-aba="conta">👤 Minha conta</button>
        </div>
        <div class="aba-conteudo"></div>`;
      // apaga a sessão deste navegador na hora (chamar() já leu o token para avisar o servidor)
      $("[data-sair]", palco).onclick = () => { chamar("/logout", json({})).catch(() => {}); sessao.sair(); me = null; telaEntrar(); };
      palco.querySelectorAll("[data-aba]").forEach((b) => (b.onclick = () => abrirAba(b.dataset.aba)));
      if (aba === "documentos" && !me.account.docs_enabled) aba = "pedidos";
      if (aba === "financeiro" && !me.account.finance_enabled) aba = "pedidos";
      if (aba === "requisicoes" && me.account.supplier?.status !== "aprovado") aba = "pedidos";
      if (["frota", "motorista", "proprietario"].includes(aba) && !me.portais?.[aba]) aba = "pedidos";
      const pedido = q.get("p");
      abrirAba(aba);
      if (pedido) { history.replaceState(null, "", location.pathname); abrirPedido(pedido); }
    }

    function abrirAba(nome) {
      aba = nome;
      palco.querySelectorAll("[data-aba]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.aba === nome)));
      const alvo = $(".aba-conteudo", palco);
      if (nome === "pedidos") abaPedidos(alvo);
      else if (nome === "documentos") abaDocumentos(alvo);
      else if (nome === "financeiro") abaFinanceiro(alvo);
      else if (nome === "requisicoes") abaRequisicoes(alvo);
      else if (nome === "frota") abaFrota(alvo);
      else if (nome === "motorista") abaMotorista(alvo);
      else if (nome === "proprietario") abaProprietario(alvo);
      else abaConta(alvo);
    }

    // Unidade de medida por extenso vai para o plural quando a quantidade é 2 ou mais ("6 jogos"); abreviação
    // (un, cx, kg, L, m, pct) e palavra que não está na lista ficam como foram digitadas.
    const PLURAL_UNIDADE = { jogo: "jogos", par: "pares", unidade: "unidades", "peça": "peças", peca: "peças", caixa: "caixas", pacote: "pacotes",
      litro: "litros", metro: "metros", quilo: "quilos", rolo: "rolos", frasco: "frascos", "galão": "galões", galao: "galões", lata: "latas", kit: "kits", conjunto: "conjuntos" };
    function unidadeNoPlural(unidade, qtd) {
      const u = String(unidade || "").trim();
      const n = Number(String(qtd).replace(",", "."));
      return n >= 2 && PLURAL_UNIDADE[u.toLowerCase()] ? PLURAL_UNIDADE[u.toLowerCase()] : u;
    }

    function abaPedidos(alvo) {
      const novo = publico === "fornecedor" ? "fornecedores.html" : "cliente.html";
      const lista = me.requests;
      alvo.innerHTML = `
        <div class="aba-acoes"><a class="btn btn-primario" href="${novo}">+ Nova solicitação</a></div>
        ${lista.length ? `<ul class="pedidos">${lista.map((r) => `
          <li><button type="button" class="pedido" data-p="${esc(r.protocol)}">
            <span class="pedido-icone" aria-hidden="true">${r.icon}</span>
            <span class="pedido-txt"><strong>${esc(r.label)}</strong><small>${esc(r.protocol)} · ${quando(r.created_at)}${r.plate ? ` · ${esc(r.plate)}` : ""}</small>
              ${r.team_replied ? `<em class="novidade">💬 Nova resposta da equipe</em>` : ""}</span>
            <span class="selo selo-${esc(r.status)}">${esc(r.status_label)}</span>
          </button></li>`).join("")}</ul>`
          : `<p class="vazio">Você ainda não tem solicitações. Quando abrir uma, ela aparece aqui.</p>`}
        ${publico === "cliente" ? `<div class="minhas-reservas" data-reservas></div><div class="minhas-reservas" data-locacoes></div>` : ""}`;
      alvo.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => abrirPedido(b.dataset.p)));
      if (publico === "cliente") { minhasReservas($("[data-reservas]", alvo)); minhasLocacoes($("[data-locacoes]", alvo)); }
    }

    // Minhas locações (contratos): 2ª via do contrato, pedir prorrogação e avaliar depois da devolução. Servidor: src/portal/cliente.js
    async function minhasLocacoes(caixa) {
      if (!caixa) return;
      let d;
      try { d = await chamar("/me/locacoes"); } catch { caixa.remove(); return; } // servidor antigo (sem a rota): não mostra nada
      if (!d.list || !d.list.length) { caixa.remove(); return; }
      const dia = (t) => (t ? new Date(t * 1000).toLocaleString("pt-BR", { timeZone: "America/Cuiaba", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
      const nivel = d.loyalty ? `<p class="sub">🏅 ${d.loyalty.level ? `Seu nível: <b>${esc(d.loyalty.level.name)}</b>${d.loyalty.level.benefit ? ` · ${esc(d.loyalty.level.benefit)}` : ""}` : "Programa de fidelidade"} · ${d.loyalty.rentals} locação(ões) concluída(s)${d.loyalty.next ? ` · faltam ${d.loyalty.next.missing} para ${esc(d.loyalty.next.name)}` : ""}</p>` : "";
      caixa.innerHTML = `
        <h3>📄 Minhas locações</h3>${nivel}
        <ul class="fin-lista">${d.list.map((k) => `
          <li class="fin-item" data-k="${k.id}">
            <div class="fin-linha">
              <span class="fin-txt"><strong>Contrato ${esc(k.number)}</strong><small>${[k.vehicle ? esc(k.vehicle) : "", k.start_at ? `retirada ${dia(k.start_at)}` : "", k.end_at ? `devolução ${dia(k.end_at)}` : ""].filter(Boolean).join(" · ")}</small></span>
              <span class="fin-valor"><b>${brlP(k.total_cents)}</b><span class="selo ${k.status === "cancelado" ? "selo-cancelada" : "selo-resolvida"}">${esc(k.status_label)}</span></span>
            </div>
            <div class="fin-acoes">
              ${k.can_print ? `<button type="button" class="btn btn-contorno-escuro" data-k-via="${k.id}">2ª via do contrato</button>` : ""}
              ${k.can_extend ? `<button type="button" class="btn btn-contorno-escuro" data-k-prorr="${k.id}">Prorrogar ou antecipar devolução</button>` : ""}
              ${k.can_rate ? `<button type="button" class="btn btn-primario" data-k-nota="${k.id}">Avaliar esta locação</button>` : ""}
              ${k.rated != null ? `<small>Sua avaliação: ${k.rated}/10. Obrigado!</small>` : ""}
            </div>
            <div data-k-form></div>
          </li>`).join("")}</ul>`;
      const formDe = (id) => $(`[data-k="${id}"] [data-k-form]`, caixa);
      caixa.querySelectorAll("[data-k-via]").forEach((b) => (b.onclick = () => abrirComSessao(`/me/locacoes/${b.dataset.kVia}/contrato`).catch((e) => avisar(e.message))));
      caixa.querySelectorAll("[data-k-prorr]").forEach((b) => (b.onclick = () => {
        const alvo = formDe(b.dataset.kProrr);
        alvo.innerHTML = `<form class="form-card" style="margin-top:8px">
          <label>O que deseja <select name="action"><option>Prorrogar (ficar mais tempo)</option><option>Antecipar a devolução</option><option>Trocar o local de devolução</option></select></label>
          <label>Nova data e hora de devolução <input type="datetime-local" name="new_date" required></label>
          <label>Observações <textarea name="details" maxlength="1000" rows="2"></textarea></label>
          <p class="sub">A equipe confere a disponibilidade, informa o novo valor e responde em Meus pedidos. Nada muda no contrato até a confirmação.</p>
          <button class="btn btn-primario">Enviar pedido</button> <div class="aviso"></div></form>`;
        const f = $("form", alvo);
        f.onsubmit = async (e) => {
          e.preventDefault();
          const aviso = $(".aviso", f);
          try {
            const r = await chamar(`/me/locacoes/${b.dataset.kProrr}/prorrogacao`, json(Object.fromEntries(new FormData(f))));
            alvo.innerHTML = `<div class="aviso ok" style="display:block">Pedido enviado. Protocolo <b>${esc(r.protocol)}</b> — acompanhe em Meus pedidos.</div>`;
          } catch (err) { aviso.className = "aviso erro"; aviso.style.display = "block"; aviso.innerHTML = err.message; }
        };
      }));
      caixa.querySelectorAll("[data-k-nota]").forEach((b) => (b.onclick = () => {
        const alvo = formDe(b.dataset.kNota);
        alvo.innerHTML = `<form class="form-card" style="margin-top:8px">
          <p><b>De 0 a 10, quanto você recomendaria a SAL a um amigo?</b></p>
          <p class="nps-notas">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `<label style="display:inline-block;margin:2px"><input type="radio" name="score" value="${n}" required> ${n}</label>`).join("")}</p>
          <label>Quer contar mais? (opcional) <textarea name="comment" maxlength="1000" rows="2"></textarea></label>
          <button class="btn btn-primario">Enviar avaliação</button> <div class="aviso"></div></form>`;
        const f = $("form", alvo);
        f.onsubmit = async (e) => {
          e.preventDefault();
          const aviso = $(".aviso", f);
          try {
            await chamar(`/me/locacoes/${b.dataset.kNota}/avaliar`, json(Object.fromEntries(new FormData(f))));
            alvo.innerHTML = `<div class="aviso ok" style="display:block">Obrigado pela avaliação!</div>`; b.remove();
          } catch (err) { aviso.className = "aviso erro"; aviso.style.display = "block"; aviso.innerHTML = err.message; }
        };
      }));
    }

    // Pedidos de reserva (pelo CPF/CNPJ da conta). Depois que a equipe aprova e libera, aparece o "Pagar" (Pix copia e cola + link).
    async function minhasReservas(caixa) {
      if (!caixa) return;
      let d;
      try { d = await chamar("/me/reservas"); } catch { caixa.remove(); return; } // servidor antigo (sem a rota): não mostra nada
      if (!d.list || !d.list.length) { caixa.remove(); return; }
      const brl = (c) => ((c || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
      const dia = (t) => (t ? new Date(t * 1000).toLocaleString("pt-BR", { timeZone: "America/Cuiaba", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
      caixa.innerHTML = `
        <h3>🚗 Minhas reservas</h3>
        <ul class="fin-lista">${d.list.map((r) => `
          <li class="fin-item">
            <div class="fin-linha">
              <span class="fin-txt"><strong>Reserva ${esc(r.code)}</strong><small>${[r.vehicle ? esc(r.vehicle) : "", r.start_at ? `retirada ${dia(r.start_at)}` : "", r.end_at ? `devolução ${dia(r.end_at)}` : ""].filter(Boolean).join(" · ")}</small></span>
              <span class="fin-valor"><b>${brl(r.total_cents)}</b><span class="selo ${r.status === "confirmada" ? "selo-resolvida" : "selo-em_andamento"}">${esc(r.status_label)}</span></span>
            </div>
            ${r.calendario && r.calendario.faixas && r.calendario.faixas.length ? `<p class="fin-comp">Diária base ${brl(r.calendario.diaria_base_cents)} × ${esc(r.calendario.dias)} diária${r.calendario.dias > 1 ? "s" : ""}. O período inclui acréscimo de calendário: ${r.calendario.faixas.map((f) => `${esc(f.nome)} +${esc(String(f.pct).replace(".", ","))}% em ${esc(f.diarias)} diária${f.diarias > 1 ? "s" : ""} (${brl(f.cents)})`).join("; ")}. O acréscimo já está somado no valor acima.</p>` : ""}
            ${r.pay ? `<div class="fin-acoes">
              ${r.pay.sandbox ? `<em class="fin-alerta">Ambiente de testes: este pagamento não vale.</em>` : ""}
              ${r.pay.link ? `<a class="btn btn-primario" href="${esc(r.pay.link)}" target="_blank" rel="noopener">Pagar (Pix ou cartão)</a>` : ""}
              ${r.pay.pix ? `<button type="button" class="btn btn-contorno-escuro" data-pix-res="${esc(r.pay.pix)}">Copiar Pix copia e cola</button>` : ""}
            </div>` : ""}
          </li>`).join("")}</ul>
        <p class="sub">A confirmação do pagamento é automática. Dúvidas sobre a reserva? Fale com a nossa equipe pelo <a href="${linkWhats("Olá! Tenho uma dúvida sobre a minha reserva.")}" target="_blank" rel="noopener">WhatsApp</a>.</p>`;
      caixa.querySelectorAll("[data-pix-res]").forEach((b) => (b.onclick = async () => {
        try { await navigator.clipboard.writeText(b.dataset.pixRes); b.textContent = "✓ Pix copiado"; }
        catch { mostrarCodigo("Copie o código Pix:", b.dataset.pixRes); }
      }));
    }

    async function abrirPedido(protocolo) {
      const alvo = $(".aba-conteudo", palco);
      palco.querySelectorAll("[data-aba]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.aba === "pedidos")));
      try {
        const v = await chamar(`/me/requests/${encodeURIComponent(protocolo)}`);
        const op = {
          topo: `<button type="button" class="voltar" data-voltar-lista>← Voltar para Meus pedidos</button>`,
          anexo: (a) => `<a href="#" data-anexo="${a.id}" data-nome="${esc(a.name)}">📎 ${esc(a.name)}</a>`,
          responder: (fd) => chamar(`/me/requests/${encodeURIComponent(v.protocol)}/reply`, { method: "POST", body: fd }),
        };
        const ligar = () => {
          $("[data-voltar-lista]", alvo).onclick = async () => { me = await chamar("/me").catch(() => me); abrirAba("pedidos"); };
          alvo.querySelectorAll("[data-anexo]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); baixarComSessao(`/me/file/${a.dataset.anexo}?p=${encodeURIComponent(v.protocol)}`, a.dataset.nome).catch((err) => avisar(err.message)); }));
        };
        const original = op.responder;
        op.responder = async (fd) => { const r = await original(fd); setTimeout(ligar); return r; };
        mostrarAndamento(alvo, v, op);
        ligar();
        alvo.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (e) { alvo.innerHTML = `<div class="aviso erro" style="display:block">${e.message}</div>`; }
    }

    async function abaDocumentos(alvo) {
      alvo.innerHTML = `<p class="sub">Carregando seus documentos…</p>`;
      let d;
      try { d = await chamar("/me/docs"); } catch (e) { alvo.innerHTML = `<div class="aviso erro" style="display:block">${e.message}</div>`; return; }
      const grupo = (titulo, arquivos, vazio) => `
        <h3>${titulo}</h3>
        ${arquivos.length ? `<ul class="docs">${arquivos.map((f) => `
          <li><span class="doc-icone" aria-hidden="true">${iconeArq(f.name)}</span>
            <span class="doc-txt"><strong>${esc(f.name)}</strong><small>${dataIso(f.modified)} · ${tamanho(f.size)}${f.folder && !/^(enviados pelo|documentos da sal)/i.test(f.folder) ? ` · ${esc(f.folder)}` : ""}</small></span>
            <button type="button" class="btn btn-contorno-escuro" data-baixar="${esc(f.id)}">Baixar</button></li>`).join("")}</ul>` : `<p class="vazio">${vazio}</p>`}`;
      const daSal = d.files.filter((f) => f.from === "sal");
      const meus = d.files.filter((f) => f.from === "voce");
      alvo.innerHTML = `
        <form class="envio-docs">
          <h3>Enviar documentos</h3>
          <p class="sub">Foto, PDF, Word, Excel, XML ou TXT · até ${d.max_files} arquivos de ${d.max_file_mb} MB por vez.</p>
          <div class="resp-linha"><input type="file" name="files" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.odt,.ods,.xml,.txt,.csv" required>
            <button class="btn btn-primario" type="submit">Enviar arquivos</button></div>
          <div class="arquivos" aria-live="polite"></div>
          <div class="aviso" role="status" aria-live="polite"></div>
          <p class="nota">🔒 Por segurança, arquivos enviados não podem ser apagados nem trocados por aqui. Mandou algo errado? Avise a nossa equipe pelo WhatsApp.</p>
        </form>
        ${grupo("📥 Documentos da SAL para você", daSal, "Nenhum documento disponível ainda. Quando a SAL enviar contratos, recibos ou outros documentos, eles aparecem aqui.")}
        ${grupo("📤 Enviados por você", meus, "Você ainda não enviou documentos.")}`;
      const f = $(".envio-docs", alvo);
      const input = f.files;
      input.dataset.max = d.max_files;
      input.dataset.maxMb = d.max_file_mb;
      ligarMascaras(f);
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const aviso = $(".aviso", f);
        if (!input.files.length) { aviso.className = "aviso erro"; aviso.textContent = "Escolha pelo menos um arquivo."; return; }
        if (input.files.length > d.max_files || [...input.files].some((a) => a.size > d.max_file_mb * 1048576)) { aviso.className = "aviso erro"; aviso.textContent = `Envie até ${d.max_files} arquivos de até ${d.max_file_mb} MB cada.`; return; }
        const b = f.querySelector('button[type="submit"]'); b.disabled = true; b.textContent = "Enviando…";
        try {
          const r = await chamar("/me/docs", { method: "POST", body: new FormData(f) });
          await abaDocumentos(alvo);
          const a2 = $(".envio-docs .aviso", alvo); a2.className = "aviso ok"; a2.textContent = `✓ Enviado${r.sent.length > 1 ? "s" : ""}: ${r.sent.join(", ")}. A equipe da SAL foi avisada.`;
        } catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; b.disabled = false; b.textContent = "Enviar arquivos"; }
      });
      alvo.querySelectorAll("[data-baixar]").forEach((b) => (b.onclick = async () => {
        b.disabled = true;
        // link temporário do Dropbox (vale 4 h): o navegador baixa o arquivo e continua nesta página
        try { const r = await chamar("/me/docs/link", json({ id: b.dataset.baixar })); location.href = r.link; } catch (e) { avisar(e.message); }
        b.disabled = false;
      }));
    }

    async function abaFinanceiro(alvo) {
      alvo.innerHTML = `<p class="sub">Carregando…</p>`;
      let d;
      try { d = await chamar("/me/finance"); } catch (e) { alvo.innerHTML = `<div class="aviso erro" style="display:block">${e.message}</div>`; return; }
      const brl = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
      const dia = (s) => (s ? s.split("-").reverse().join("/") : "");
      const forn = d.audience === "fornecedor";
      const abertos = d.items.filter((i) => i.status === "aberto");
      const pagos = d.items.filter((i) => i.status !== "aberto");
      const item = (i) => `
        <li class="fin-item ${i.alert?.level === "vencido" ? "fin-vencido" : ""}">
          <div class="fin-linha">
            <span class="fin-txt"><strong>${esc(i.description)}</strong><small>${[i.ref ? esc(i.ref) : "", i.due_date ? `vence em ${dia(i.due_date)}` : "", i.paid_at ? `pago em ${dia(i.paid_at)}` : "", i.method_label ? esc(i.method_label) : ""].filter(Boolean).join(" · ")}</small>
              ${i.alert ? `<em class="fin-alerta">${esc(i.alert.text)}</em>` : ""}</span>
            <span class="fin-valor"><b>${brl(i.amount_cents)}</b><span class="selo ${i.status === "aberto" ? "selo-em_andamento" : "selo-resolvida"}">${esc(i.status_label)}</span></span>
          </div>
          ${i.pix_code || i.pay_link || i.has_file ? `<div class="fin-acoes">
            ${i.pay_link ? `<a class="btn btn-primario" href="${esc(i.pay_link)}" target="_blank" rel="noopener">Pagar agora</a>` : ""}
            ${i.pix_code ? `<button type="button" class="btn btn-contorno-escuro" data-pix="${esc(i.pix_code)}">Copiar Pix</button>` : ""}
            ${i.has_file ? `<button type="button" class="btn btn-contorno-escuro" data-arq="${esc(i.id)}" data-nome="${esc(i.file_name || "documento")}">📄 ${forn ? "Comprovante / nota" : "Boleto / nota"}</button>` : ""}
          </div>` : ""}
        </li>`;
      alvo.innerHTML = `
        <div class="fin-resumo">
          <div><small>${forn ? "A receber da SAL" : "Em aberto"}</small><b>${brl(d.totals.aberto_cents)}</b></div>
          ${d.totals.vencido_cents ? `<div class="fin-vencido"><small>Vencido</small><b>${brl(d.totals.vencido_cents)}</b></div>` : ""}
        </div>
        <h3>${forn ? "A receber" : "Em aberto"}</h3>
        ${abertos.length ? `<ul class="fin-lista">${abertos.map(item).join("")}</ul>` : `<p class="vazio">${forn ? "Nenhum pagamento pendente." : "Nada em aberto. ✓"}</p>`}
        ${pagos.length ? `<h3>Histórico</h3><ul class="fin-lista">${pagos.map(item).join("")}</ul>` : ""}
        <p class="sub">Alguma dúvida sobre valores? Fale com a nossa equipe pelo <a href="${linkWhats(forn ? "Olá! Tenho uma dúvida sobre um pagamento da SAL." : "Olá! Tenho uma dúvida sobre o meu financeiro.")}" target="_blank" rel="noopener">WhatsApp</a>.</p>`;
      alvo.querySelectorAll("[data-pix]").forEach((b) => (b.onclick = async () => {
        try { await navigator.clipboard.writeText(b.dataset.pix); b.textContent = "✓ Pix copiado"; }
        catch { mostrarCodigo("Copie o código Pix:", b.dataset.pix); }
      }));
      alvo.querySelectorAll("[data-arq]").forEach((b) => (b.onclick = () => baixarComSessao(`/me/finance/${encodeURIComponent(b.dataset.arq)}/file`, b.dataset.nome).catch((e) => avisar(e.message))));
    }

    // ---------- Fornecedor: lançar requisição (frente 187). Entra como solicitação; só a equipe de Compras decide.
    async function abaRequisicoes(alvo) {
      alvo.innerHTML = `<p class="sub">Carregando…</p>`;
      let d;
      try { d = await chamar("/me/requisicoes"); } catch (e) { alvo.innerHTML = `<div class="aviso erro" style="display:block">${e.message}</div>`; return; }
      const brl = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
      const linha = () => `<div class="req-item" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:14px">
          <input type="text" data-i="description" maxlength="160" placeholder="Item ou serviço" aria-label="Item ou serviço">
          <input type="text" data-i="qty" inputmode="decimal" placeholder="Qtde" aria-label="Quantidade">
          <input type="text" data-i="unit" maxlength="12" placeholder="un" aria-label="Unidade de medida">
          <input type="text" data-i="price" inputmode="decimal" placeholder="Preço (opcional)" aria-label="Preço unitário (opcional)"></div>`;
      const selo = { pendente: "selo-em_andamento", aceita: "selo-resolvida", recusada: "selo-cancelada", cancelada: "selo-cancelada" };
      alvo.innerHTML = `
        <h3>Lançar requisição</h3>
        <p class="sub">${esc(d.note)}</p>
        <form id="req-form">
          <label for="req-titulo">O que você propõe fornecer?</label>
          <input id="req-titulo" type="text" maxlength="160" required placeholder="ex.: Reposição de pneus 175/65 R14">
          <label style="margin-top:10px">Itens</label>
          <div id="req-itens">${linha()}${linha()}</div>
          <button type="button" class="btn btn-contorno-escuro" id="req-mais">+ Outro item</button>
          <label for="req-obs" style="margin-top:10px">Observações (prazo, condição de pagamento)</label>
          <textarea id="req-obs" rows="3" maxlength="1000"></textarea>
          <button class="btn btn-primario btn-bloco" type="submit" style="margin-top:10px">Enviar para análise</button>
          <div class="aviso" role="status" aria-live="polite"></div>
        </form>
        <h3>Minhas requisições</h3>
        ${d.list.length ? `<ul class="fin-lista">${d.list.map((r) => `
          <li class="fin-item"><div class="fin-linha">
            <span class="fin-txt"><strong>${esc(r.code)} · ${esc(r.title)}</strong><small>${r.items.map((i) => `${esc(String(i.qty).replace(".", ","))} ${esc(unidadeNoPlural(i.unit, i.qty))} · ${esc(i.description)}`).join(" · ")}</small>
              ${r.decision_reason ? `<em class="fin-alerta">Motivo: ${esc(r.decision_reason)}</em>` : ""}</span>
            <span class="fin-valor">${r.total_cents ? `<b>${brl(r.total_cents)}</b>` : ""}<span class="selo ${selo[r.status] || ""}">${esc(r.status_label)}</span></span>
          </div>${r.can_cancel ? `<div class="fin-acoes"><button type="button" class="btn btn-contorno-escuro" data-cancelar-req="${esc(r.id)}">Cancelar</button></div>` : ""}</li>`).join("")}</ul>` : `<p class="vazio">Você ainda não lançou nenhuma requisição.</p>`}`;
      const form = $("#req-form", alvo); const aviso = $(".aviso", form);
      $("#req-mais", alvo).onclick = () => { if (form.querySelectorAll(".req-item").length < 30) $("#req-itens", alvo).insertAdjacentHTML("beforeend", linha()); };
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const items = [...form.querySelectorAll(".req-item")].map((el) => Object.fromEntries([...el.querySelectorAll("[data-i]")].map((i) => [i.dataset.i, i.value.trim()]))).filter((i) => i.description);
        aviso.className = "aviso"; aviso.style.display = "none";
        try { await chamar("/me/requisicoes", json({ title: $("#req-titulo", alvo).value, notes: $("#req-obs", alvo).value, items })); abaRequisicoes(alvo); }
        catch (e) { aviso.className = "aviso erro"; aviso.style.display = "block"; aviso.innerHTML = e.message; }
      };
      alvo.querySelectorAll("[data-cancelar-req]").forEach((b) => (b.onclick = async () => {
        if (!(await confirmar("Cancelar esta requisição? Ela deixa de ser analisada.", "Cancelar requisição"))) return;
        try { await chamar(`/me/requisicoes/${encodeURIComponent(b.dataset.cancelarReq)}/cancelar`, json({})); abaRequisicoes(alvo); } catch (e) { avisar(e.message); }
      }));
    }

    // ---------- Portais M19: cliente de frota, motorista e proprietário (docs/PORTAIS.md no ZapDesk)
    const brlP = (c) => ((c || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const diaP = (s) => (s ? String(s).split("-").reverse().join("/") : "—");
    const kmP = (n) => (n == null ? "—" : `${Number(n).toLocaleString("pt-BR")} km`);
    const pct = (x) => `${Math.round((x || 0) * 100)}%`;
    const tabela = (cab, linhas, vazio) => (linhas.length
      ? `<div class="pt-tabela-wrap"><table class="pt-tabela"><thead><tr>${cab.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${linhas.join("")}</tbody></table></div>`
      : `<p class="vazio">${vazio}</p>`);
    const erroEm = (alvo, e) => { alvo.innerHTML = `<div class="aviso erro" style="display:block">${e.message}</div>`; };
    /** Abre a fatura/recibo (HTML para imprimir ou salvar em PDF) numa aba nova, com a sessão. */
    async function abrirComSessao(caminho) {
      const janela = window.open("", "_blank");
      const s = sessao.ler();
      const r = await fetch(API + caminho, { headers: s?.token ? { Authorization: `Bearer ${s.token}` } : {} });
      if (!r.ok) { janela?.close(); const d = await r.json().catch(() => ({})); throw new Error(esc(d.error || "Não foi possível abrir.")); }
      const url = URL.createObjectURL(new Blob([await r.text()], { type: "text/html" }));
      if (janela) janela.location.href = url; else location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    let frotaSub = "carros";
    async function abaFrota(alvo) {
      const subs = [["carros", "🚗 Carros"], ["contratos", "📄 Contratos"], ["faturas", "🧾 Faturas"], ["multas", "🚦 Multas"], ["pedagios", "🛣️ Pedágios"], ["agenda", "📅 Agenda"], ["motoristas", "🪪 Motoristas"], ["ocorrencias", "💥 Ocorrências"]];
      alvo.innerHTML = `
        <div class="aba-acoes pt-acoes">
          <a class="btn btn-primario" href="cliente.html">+ Abrir solicitação</a>
          <form class="pt-relatorio"><label>Relatório de uso: <input type="date" name="de"> a <input type="date" name="ate"></label> <button class="btn btn-contorno-escuro" type="submit">⬇️ CSV</button></form>
        </div>
        <div class="pt-subabas" role="tablist">${subs.map(([k, l]) => `<button type="button" data-sub="${k}" aria-selected="${k === frotaSub}">${l}</button>`).join("")}</div>
        <div class="pt-sub"><p class="sub">Carregando…</p></div>`;
      alvo.querySelectorAll("[data-sub]").forEach((b) => (b.onclick = () => { frotaSub = b.dataset.sub; abaFrota(alvo); }));
      $(".pt-relatorio", alvo).addEventListener("submit", (ev) => {
        ev.preventDefault();
        const f = ev.target; const qs = new URLSearchParams({ de: f.de.value, ate: f.ate.value });
        baixarComSessao(`/me/frota/relatorio.csv?${qs}`, "uso-frota.csv").catch((e) => avisar(e.message));
      });
      const box = $(".pt-sub", alvo);
      try {
        if (frotaSub === "carros") {
          const d = await chamar("/me/frota");
          box.innerHTML = `
            <div class="fin-resumo"><div><small>Carros com você</small><b>${d.counts.vehicles}</b></div><div><small>Motoristas</small><b>${d.counts.drivers}</b></div>
              <div><small>Multas aguardando condutor</small><b>${d.counts.fines_open}</b></div><div><small>Faturas a pagar</small><b>${d.counts.invoices_open}</b></div></div>
            ${tabela(["Placa", "Veículo", "Desde", "Devolução prevista", "Km", "Próxima revisão", "Motoristas"], d.vehicles.map((v) => `<tr>
              <td><b>${esc(v.plate)}</b></td><td>${esc(v.model)} ${v.year || ""}${v.color ? ` · ${esc(v.color)}` : ""}</td><td>${diaP(v.start_date)}</td><td>${diaP(v.end_date)}</td><td>${kmP(v.km)}</td>
              <td>${v.next_revision ? `${v.next_revision.km != null ? kmP(v.next_revision.km) : ""} ${v.next_revision.date ? diaP(v.next_revision.date) : ""}` : "—"}${v.alerts.map((a) => `<br><em class="fin-alerta">${esc(a.text)}</em>`).join("")}</td>
              <td>${v.drivers.map(esc).join(", ") || "—"}</td></tr>`), "Nenhum carro com a sua empresa agora.")}`;
        } else if (frotaSub === "contratos") {
          const d = await chamar("/me/frota/contratos");
          box.innerHTML = tabela(["Contrato", "Veículo", "Período", "Valor", "Situação"], d.list.map((k) => `<tr>
            <td><b>${esc(k.number)}</b>${k.is_renewal ? ` <small>(renovação ${k.renewal_seq})</small>` : ""}</td><td>${esc(k.vehicle || "—")}</td><td>${diaP(k.start_date)} a ${diaP(k.end_date)}</td>
            <td>${brlP(k.total_cents)}</td><td>${esc(k.status_label)}${k.renewal_hint ? `<br><em class="fin-alerta">${esc(k.renewal_hint)}</em>` : ""}</td></tr>`), "Nenhum contrato encontrado.");
        } else if (frotaSub === "faturas") {
          const d = await chamar("/me/frota/faturas");
          box.innerHTML = `<h3>Faturas</h3>${tabela(["Nº", "Emissão", "Vencimento", "Valor", "Recebido", "Situação", ""], d.invoices.map((i) => `<tr class="${i.overdue ? "pt-vencido" : ""}">
              <td><b>${esc(i.number)}</b>${i.plate ? `<br><small>${esc(i.plate)}</small>` : ""}</td><td>${diaP(i.issue_date)}</td><td>${diaP(i.due_date)}</td><td>${brlP(i.total_cents)}</td><td>${brlP(i.received_cents)}</td>
              <td>${esc(i.status_label)}</td><td><button type="button" class="btn btn-contorno-escuro" data-fat="${i.id}">Abrir</button></td></tr>`), "Nenhuma fatura disponível.")}
            <h3>Recibos</h3>${tabela(["Nº", "Fatura", "Pago em", "Valor", ""], d.receipts.map((r) => `<tr><td><b>${esc(r.number)}</b></td><td>${esc(r.invoice_number || "—")}</td><td>${diaP(r.paid_at)}</td><td>${brlP(r.amount_cents)}</td>
              <td><button type="button" class="btn btn-contorno-escuro" data-rec="${r.id}">Abrir</button></td></tr>`), "Nenhum recibo.")}
            <p class="sub">Boletos, Pix e demais cobranças ficam na aba 💰 Financeiro.</p>`;
          box.querySelectorAll("[data-fat]").forEach((b) => (b.onclick = () => abrirComSessao(`/me/frota/faturas/${b.dataset.fat}/imprimir`).catch((e) => avisar(e.message))));
          box.querySelectorAll("[data-rec]").forEach((b) => (b.onclick = () => abrirComSessao(`/me/frota/recibos/${b.dataset.rec}/imprimir`).catch((e) => avisar(e.message))));
        } else if (frotaSub === "multas") {
          const d = await chamar("/me/frota/multas");
          box.innerHTML = tabela(["Placa", "Data", "Infração", "Valor", "Situação", "Condutor"], d.list.map((f) => `<tr>
            <td><b>${esc(f.plate)}</b></td><td>${diaP(f.infraction_date)}${f.infraction_time ? ` ${esc(f.infraction_time)}` : ""}</td><td>${esc(f.description || "—")}${f.place ? `<br><small>${esc(f.place)}</small>` : ""}${f.ait ? `<br><small>AIT ${esc(f.ait)}</small>` : ""}</td>
            <td>${brlP(f.amount_cents)}${f.charge_label ? `<br><small>${esc(f.charge_label)}${f.charged_cents != null ? `: ${brlP(f.charged_cents)}` : ""}</small>` : ""}</td>
            <td>${esc(f.status_label)}${f.indication_due ? `<br><em class="fin-alerta">Indicar o condutor até ${diaP(f.indication_due)}</em>` : ""}${f.protocol ? `<br><small>Solicitação ${esc(f.protocol)}</small>` : ""}</td>
            <td>${esc(f.driver_name || "—")}</td></tr>`), "Nenhuma multa atribuída à sua empresa.") + `<p class="sub">Para indicar o condutor, responda a solicitação da multa em 📋 Meus pedidos.</p>`;
        } else if (frotaSub === "pedagios") {
          const d = await chamar("/me/frota/pedagios");
          box.innerHTML = `<div class="fin-resumo"><div><small>Total repassado</small><b>${brlP(d.total_cents)}</b></div></div>` + tabela(["Placa", "Data", "Praça", "Valor", "Cobrança"], d.list.map((t) => `<tr>
            <td><b>${esc(t.plate)}</b></td><td>${diaP(t.date)}${t.time ? ` ${esc(t.time)}` : ""}</td><td>${esc(t.plaza || "—")}</td><td>${brlP(t.amount_cents)}</td><td>${esc(t.fin_status_label)}</td></tr>`), "Nenhum pedágio repassado.");
        } else if (frotaSub === "agenda") {
          const d = await chamar("/me/frota/agenda");
          box.innerHTML = tabela(["Data", "O quê", "Placa", "Situação"], d.items.map((x) => `<tr class="${x.status === "atrasada" ? "pt-vencido" : ""}">
            <td>${diaP(x.date)}${x.time ? ` ${esc(x.time)}` : ""}</td><td>${esc(x.label)}${x.place ? `<br><small>${esc(x.place)}</small>` : ""}</td><td>${esc(x.plate || "—")}</td><td>${esc(x.status)}</td></tr>`), "Nada agendado para os seus carros.");
        } else if (frotaSub === "ocorrencias") {
          const d = await chamar("/me/frota/ocorrencias");
          box.innerHTML = tabela(["Protocolo", "Quando", "Placa", "Motorista", "Resumo", "Situação"], d.list.map((x) => `<tr>
            <td><b>${esc(x.protocol)}</b></td><td>${quando(x.created_at)}</td><td>${esc(x.plate || "—")}</td><td>${esc(x.driver || "—")}</td><td>${esc(x.summary || "")}</td><td>${esc(x.status_label)}</td></tr>`), "Nenhuma ocorrência comunicada pelos seus motoristas.");
        } else {
          await abaMotoristas(box);
        }
      } catch (e) { erroEm(box, e); }
    }

    async function abaMotoristas(box) {
      const d = await chamar("/me/frota/motoristas");
      const opcoes = (sel) => `<option value="">— nenhum —</option>${d.vehicles.map((v) => `<option value="${v.vehicle_id}"${sel === v.vehicle_id ? " selected" : ""}>${esc(v.plate)}</option>`).join("")}`;
      box.innerHTML = `
        <p class="sub">Cadastre quem dirige os carros da sua empresa. Com o <b>acesso liberado</b>, o motorista entra nesta página com o próprio CPF (o código vai para o WhatsApp informado) e vê só o carro atribuído a ele. Você pode revogar a qualquer momento.</p>
        ${tabela(["Motorista", "CNH", "WhatsApp", "Carro", "Acesso ao site", ""], d.list.map((m) => `<tr class="${m.active ? "" : "pt-inativo"}">
          <td><b>${esc(m.name)}</b><br><small>CPF ${esc(MASCARA.doc(m.cpf || ""))}</small></td>
          <td>${esc([m.cnh_number, m.cnh_category].filter(Boolean).join(" ") || "—")}${m.cnh_expires ? `<br><small>validade ${diaP(m.cnh_expires)}</small>` : ""}${m.cnh_expired ? `<br><em class="fin-alerta">CNH vencida</em>` : ""}
            <br>${m.has_doc ? `<button type="button" class="voltar" data-cnh-ver="${m.id}" data-nome="${esc(m.doc_name || "cnh")}">📄 ver CNH</button> · ` : ""}<label class="voltar pt-upload">📎 ${m.has_doc ? "trocar" : "enviar"} CNH<input type="file" accept="image/*,application/pdf" data-cnh="${m.id}" hidden></label></td>
          <td>${esc(m.phone ? MASCARA.phone(String(m.phone).replace(/^55/, "")) : "—")}</td>
          <td>${m.active ? `<select data-carro="${m.id}">${opcoes(m.vehicle?.id)}</select>` : "—"}</td>
          <td>${m.active ? (m.portal_access ? `✅ liberado <button type="button" class="btn btn-contorno-escuro" data-acesso="${m.id}" data-v="0">Revogar</button>` : `<button type="button" class="btn btn-primario" data-acesso="${m.id}" data-v="1">Liberar</button>`) : "inativo"}</td>
          <td><button type="button" class="voltar" data-ativo="${m.id}" data-v="${m.active ? 0 : 1}">${m.active ? "Desativar" : "Reativar"}</button></td></tr>`), "Nenhum motorista cadastrado.")}
        <form class="form-motorista">
          <h3>Novo motorista</h3>
          <div class="campos">
            <div><label for="m-nome">Nome completo</label><input id="m-nome" name="name" required maxlength="160"></div>
            <div><label for="m-cpf">CPF</label><input id="m-cpf" name="cpf" inputmode="numeric" data-mascara="doc" required></div>
            <div><label for="m-tel">WhatsApp</label><input id="m-tel" name="phone" type="tel" data-mascara="phone" placeholder="(65) 99999-9999"></div>
            <div><label for="m-cnh">Nº da CNH</label><input id="m-cnh" name="cnh_number" inputmode="numeric"></div>
            <div><label for="m-cat">Categoria</label><input id="m-cat" name="cnh_category" maxlength="5"></div>
            <div><label for="m-val">Validade da CNH</label><input id="m-val" name="cnh_expires" type="date"></div>
          </div>
          <button class="btn btn-primario" type="submit">Cadastrar motorista</button>
          <div class="aviso" role="status" aria-live="polite"></div>
        </form>`;
      ligarMascaras(box);
      const refaz = () => abaMotoristas(box).catch((e) => erroEm(box, e));
      const acao = (fn) => async (ev) => { try { if ((await fn(ev)) === CANCELADO) return; refaz(); } catch (e) { avisar(e.message); refaz(); } };
      const CANCELADO = Symbol("cancelado");
      box.querySelectorAll("[data-acesso]").forEach((b) => (b.onclick = acao(async () => {
        if (b.dataset.v === "1" && !(await confirmar("Liberar o acesso deste motorista ao site? Ele verá o carro atribuído e poderá comunicar ocorrências.", "Liberar acesso"))) return CANCELADO;
        return chamar(`/me/frota/motoristas/${b.dataset.acesso}/acesso`, json({ grant: b.dataset.v === "1" }));
      })));
      box.querySelectorAll("[data-ativo]").forEach((b) => (b.onclick = acao(() => chamar(`/me/frota/motoristas/${b.dataset.ativo}/ativo`, json({ active: b.dataset.v === "1" })))));
      box.querySelectorAll("[data-carro]").forEach((s) => (s.onchange = acao(() => chamar(`/me/frota/motoristas/${s.dataset.carro}/carro`, json({ vehicle_id: s.value || null })))));
      box.querySelectorAll("[data-cnh]").forEach((i) => (i.onchange = acao(() => { const fd = new FormData(); fd.append("file", i.files[0]); return chamar(`/me/frota/motoristas/${i.dataset.cnh}/cnh`, { method: "POST", body: fd }); })));
      box.querySelectorAll("[data-cnh-ver]").forEach((b) => (b.onclick = () => baixarComSessao(`/me/frota/motoristas/${b.dataset.cnhVer}/cnh`, b.dataset.nome).catch((e) => avisar(e.message))));
      const f = $(".form-motorista", box);
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const aviso = $(".aviso", f);
        try { await chamar("/me/frota/motoristas", json(Object.fromEntries(new FormData(f)))); refaz(); }
        catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; }
      });
    }

    // 101: formulário do checklist de retirada (itens do checklist da empresa marcados para o motorista)
    function checklistForm(g, ck) {
      if (!ck || !Object.keys(ck.items || {}).length) return "";
      if (g.checkout_pending) return `<div class="aviso ok" style="display:block">✓ Você já enviou o checklist desta retirada. A equipe da SAL está conferindo.</div>`;
      const fotos = ["frente", "traseira", "lateral_esq", "lateral_dir", "painel", "avaria"].filter((k) => ck.positions[k]);
      return `<form class="pt-checklist">
        <h4>📋 Checklist de retirada</h4>
        <p class="sub">Confira o carro na retirada e mande pelo celular. A equipe da SAL confere: nada é fechado ou cobrado por aqui.</p>
        <input type="hidden" name="driver_id" value="${g.driver_id}">
        <div class="campos">
          <div><label>Km do painel</label><input name="km" inputmode="numeric" required></div>
          <div><label>Combustível</label><select name="fuel" required><option value="">Escolha…</option>${ck.fuel.map((l, i) => `<option value="${i}">${esc(l)}</option>`).join("")}</select></div>
        </div>
        <p><button type="button" class="voltar" data-tudo-ok>Marcar o que falta como OK</button></p>
        <div class="campos">${Object.entries(ck.items).map(([k, l]) => `<div><label>${esc(l)}</label><select data-item="${esc(k)}"><option value="">—</option>${Object.entries(ck.status).map(([s, sl]) => `<option value="${s}">${esc(sl)}</option>`).join("")}</select>
          <input data-nota="${esc(k)}" placeholder="Onde / como (se houver avaria ou falta)" maxlength="200"></div>`).join("")}</div>
        <div class="campos">${fotos.map((k) => `<div><label>📷 ${esc(ck.positions[k])}</label><input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" data-pos="${k}" ${k === "avaria" ? "multiple" : ""}></div>`).join("")}</div>
        <div class="full"><label>Observações</label><textarea name="notes" maxlength="2000"></textarea></div>
        <button class="btn btn-primario" type="submit">Enviar checklist</button>
        <div class="aviso" role="status" aria-live="polite"></div>
      </form>`;
    }

    async function abaMotorista(alvo) {
      alvo.innerHTML = `<p class="sub">Carregando…</p>`;
      let d;
      try { d = await chamar("/me/motorista"); } catch (e) { erroEm(alvo, e); return; }
      alvo.innerHTML = d.assignments.map((g) => `
        <div class="pt-cartao">
          <h3>${esc(g.client)}</h3>
          ${g.cnh_expired ? `<div class="aviso erro" style="display:block">Sua CNH cadastrada está vencida (${diaP(g.cnh_expires)}). Avise a sua empresa.</div>` : ""}
          ${g.vehicle ? `<dl class="dados"><dt>Carro</dt><dd><b>${esc(g.vehicle.plate)}</b> · ${esc(g.vehicle.model)} ${g.vehicle.year || ""}${g.vehicle.color ? ` · ${esc(g.vehicle.color)}` : ""}</dd>
              <dt>Km registrado</dt><dd>${kmP(g.vehicle.km)}</dd><dt>Devolução prevista</dt><dd>${diaP(g.vehicle.end_date)}</dd>
              <dt>Próxima revisão</dt><dd>${g.vehicle.next_revision ? `${g.vehicle.next_revision.km != null ? kmP(g.vehicle.next_revision.km) : ""} ${g.vehicle.next_revision.date ? diaP(g.vehicle.next_revision.date) : ""}` : "—"}</dd></dl>
            <h4>Vistorias deste carro</h4>${tabela(["Quando", "Tipo", "Km", "Combustível", "Observações"], g.inspections.map((i) => `<tr><td>${quando(i.created_at)}</td><td>${esc(i.kind)}${i.by_driver ? `<br><small>${i.mine ? "enviado por você" : "enviado pelo motorista"}${i.review ? ` · ${esc(i.review)}` : ""}</small>` : ""}</td><td>${kmP(i.km)}</td><td>${esc(i.fuel || "—")}</td><td>${i.observations || "OK"}</td></tr>`), "Nenhuma vistoria registrada nesta locação.")}
            <h4>Agenda do carro</h4>${tabela(["Data", "O quê", "Situação"], g.agenda.map((x) => `<tr><td>${diaP(x.date)}${x.time ? ` ${esc(x.time)}` : ""}</td><td>${esc(x.label)}</td><td>${esc(x.status)}</td></tr>`), "Nada agendado.")}
            ${checklistForm(g, d.checklist)}`
            : `<p class="vazio">Nenhum carro atribuído a você agora. A sua empresa escolhe o carro na lista de motoristas.</p>`}
        </div>`).join("") + `
        <form class="pt-ocorrencia">
          <h3>💥 Comunicar uma ocorrência</h3>
          <p class="sub">Batida, arranhão, vidro, furto ou roubo do carro que está com você. Vira uma solicitação para a equipe da SAL analisar. Em emergência com vítima, ligue 190/193 antes de tudo.</p>
          ${d.assignments.length > 1 ? `<label>Empresa<select name="driver_id">${d.assignments.map((g) => `<option value="${g.driver_id}">${esc(g.client)}</option>`).join("")}</select></label>` : `<input type="hidden" name="driver_id" value="${d.assignments[0]?.driver_id || ""}">`}
          <div class="campos">
            <div><label for="o-quando">Quando aconteceu</label><input id="o-quando" type="datetime-local" name="when" required></div>
            <div><label for="o-local">Local</label><input id="o-local" name="location" required maxlength="300"></div>
            <div><label for="o-tipo">Tipo</label><select id="o-tipo" name="kind" required><option value="">Escolha…</option>${d.incident_types.map((o) => `<option>${esc(o)}</option>`).join("")}</select></div>
            <div><label>Há outro veículo ou pessoa envolvida?</label><div class="opcoes"><label class="chip"><input type="radio" name="third_party" value="sim" required> Sim</label><label class="chip"><input type="radio" name="third_party" value="nao"> Não</label></div></div>
            <div class="full"><label for="o-terc">Dados do terceiro (nome, telefone, placa, seguradora)</label><textarea id="o-terc" name="third_party_info" maxlength="800"></textarea></div>
            <div><label for="o-bo">Nº do Boletim de Ocorrência</label><input id="o-bo" name="bo" maxlength="40"></div>
            <div class="full"><label for="o-det">Como aconteceu</label><textarea id="o-det" name="details" required maxlength="2900"></textarea></div>
            <div class="full"><label for="o-fotos">Fotos (até 6, foto ou PDF)</label><input id="o-fotos" type="file" name="files" multiple accept="image/*,application/pdf"></div>
          </div>
          <button class="btn btn-primario" type="submit">Enviar para a SAL</button>
          <div class="aviso" role="status" aria-live="polite"></div>
        </form>`;
      // 101: checklist de retirada pelo celular → vistoria de saída para a equipe da SAL conferir
      alvo.querySelectorAll(".pt-checklist").forEach((fc) => {
        fc.querySelectorAll("[data-tudo-ok]").forEach((b) => (b.onclick = () => fc.querySelectorAll('select[data-item]').forEach((sel) => { if (!sel.value) sel.value = "ok"; })));
        fc.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const aviso = $(".aviso", fc); const b = fc.querySelector('button[type="submit"]');
          const items = {}; let falta = 0;
          fc.querySelectorAll("select[data-item]").forEach((sel) => {
            if (!sel.value) { falta += 1; return; }
            const nota = fc.querySelector(`input[data-nota="${sel.dataset.item}"]`);
            items[sel.dataset.item] = { s: sel.value, n: nota ? nota.value : "" };
          });
          if (falta) { aviso.className = "aviso erro"; aviso.textContent = "Marque todos os itens do checklist."; return; }
          const fd = new FormData();
          for (const k of ["driver_id", "km", "fuel", "notes"]) fd.append(k, fc.elements[k].value);
          fd.append("items", JSON.stringify(items));
          const pos = [];
          fc.querySelectorAll('input[type="file"][data-pos]').forEach((inp) => { for (const file of inp.files) { fd.append("photos", file); pos.push(inp.dataset.pos); } });
          if (pos.length > d.checklist.max_photos) { aviso.className = "aviso erro"; aviso.textContent = `No máximo ${d.checklist.max_photos} fotos.`; return; }
          fd.append("positions", JSON.stringify(pos));
          b.disabled = true; aviso.className = "aviso"; aviso.textContent = "Enviando…";
          try { await chamar("/me/motorista/checklist", { method: "POST", body: fd }); aviso.className = "aviso ok"; aviso.textContent = "✓ Checklist enviado. A equipe da SAL vai conferir."; setTimeout(() => abaMotorista(alvo), 1500); }
          catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; b.disabled = false; }
        });
      });
      const f = $(".pt-ocorrencia", alvo);
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const aviso = $(".aviso", f); const b = f.querySelector('button[type="submit"]');
        b.disabled = true;
        try { const r = await chamar("/me/motorista/ocorrencia", { method: "POST", body: new FormData(f) }); f.reset(); aviso.className = "aviso ok"; aviso.innerHTML = `✓ Ocorrência enviada. Protocolo <b>${esc(r.protocol)}</b>: acompanhe em 📋 Meus pedidos.`; }
        catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; } finally { b.disabled = false; }
      });
    }

    let periodoProp = "90";
    async function abaProprietario(alvo) {
      alvo.innerHTML = `<p class="sub">Carregando…</p>`;
      let d;
      try { d = await chamar(`/me/proprietario?periodo=${encodeURIComponent(periodoProp)}`); } catch (e) { erroEm(alvo, e); return; }
      const P = { 30: "30 dias", 90: "90 dias", 180: "180 dias", 365: "12 meses", ano: "Este ano", mes: "Este mês" };
      alvo.innerHTML = `
        <div class="aba-acoes"><label>Período <select data-periodo>${Object.entries(P).map(([k, l]) => `<option value="${k}"${k === periodoProp ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
        <p class="sub">${diaP(d.from)} a ${diaP(d.to)}</p>
        <div class="fin-resumo"><div><small>Carros</small><b>${d.totals.vehicles}</b></div><div><small>Ocupação</small><b>${pct(d.totals.occupancy)}</b></div>
          <div><small>Receita bruta</small><b>${brlP(d.totals.revenue_cents)}</b></div><div><small>Custos</small><b>${brlP(d.totals.costs_cents)}</b></div>
          <div class="${d.totals.result_cents < 0 ? "fin-vencido" : ""}"><small>Resultado</small><b>${brlP(d.totals.result_cents)}</b></div></div>
        ${tabela(["Carro", "Ocupação", "Receita bruta", "Manutenção", "Combustível / pedágio", "Outros custos", "Resultado"], d.list.map((v) => `<tr>
          <td><b>${esc(v.plate)}</b><br><small>${esc(v.model)} ${v.year || ""} · ${esc(v.status_label)}${v.owner_since ? ` · parceria desde ${diaP(v.owner_since)}` : ""}</small></td>
          <td>${pct(v.occupancy)}<br><small>${v.rented_days} de ${v.active_days} dias</small></td><td>${brlP(v.revenue_cents)}</td><td>${brlP(v.costs.maintenance_cents)}</td>
          <td>${brlP(v.costs.fuel_cents + v.costs.tolls_cents)}</td><td>${brlP(v.costs.supplier_cents + v.costs.fines_cents + v.costs.fixed_cents)}</td><td><b>${brlP(v.result_cents)}</b></td></tr>`), "Nenhum dado no período.")}
        <div class="aviso" style="display:block">ℹ️ ${esc(d.repasse.note)}</div>
        <div class="aba-acoes"><label>Extrato mensal (planilha) <input type="month" data-mes value="${new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 7)}"></label> <button type="button" class="btn btn-contorno-escuro" data-extrato>⬇️ Baixar extrato do mês</button> <button type="button" class="btn btn-contorno-escuro" data-repasse>💰 O que seria devido no mês</button></div>
        <div data-repasse-box></div>
        <h3>Documentos dos seus carros</h3><div data-docs-box><p class="sub">Carregando…</p></div>`;
      $("[data-periodo]", alvo).onchange = (e) => { periodoProp = e.target.value; abaProprietario(alvo); };
      $("[data-extrato]", alvo).onclick = () => { const m = $("[data-mes]", alvo).value; if (m) baixarComSessao(`/me/proprietario/extrato.csv?mes=${encodeURIComponent(m)}`, `extrato-carros-${m}.csv`).catch((e) => avisar(e.message)); };
      // 119: o que seria devido (estimativa pela regra de cada carro; não é pagamento) e documentos liberados pela SAL
      $("[data-repasse]", alvo).onclick = async () => {
        const box = $("[data-repasse-box]", alvo); const m = $("[data-mes]", alvo).value;
        if (!m) return;
        box.innerHTML = `<p class="sub">Carregando…</p>`;
        let r;
        try { r = await chamar(`/me/proprietario/repasse?mes=${encodeURIComponent(m)}`); } catch (e) { erroEm(box, e); return; }
        box.innerHTML = `<h3>O que seria devido — ${esc(m.split("-").reverse().join("/"))}</h3>
          ${tabela(["Carro", "Regra da parceria", "Base", "Seria devido"], r.list.map((x) => `<tr><td><b>${esc(x.plate)}</b><br><small>${esc(x.model)}</small></td>
            <td>${x.regra ? `${String(x.regra.owner_percent).replace(".", ",")}% da ${esc(x.regra.base_label.toLowerCase())}` : `<small>${esc(x.observacao)}</small>`}</td>
            <td>${x.base_cents == null ? "—" : brlP(x.base_cents)}${x.regra && x.observacao ? `<br><small>${esc(x.observacao)}</small>` : ""}</td><td><b>${x.devido_cents == null ? "a definir" : brlP(x.devido_cents)}</b></td></tr>`), "Nenhum carro.")}
          ${r.total_devido_cents != null ? `<p><b>Total estimado: ${brlP(r.total_devido_cents)}</b>${r.sem_regra ? ` <small>(${r.sem_regra} carro(s) ainda a definir)</small>` : ""}</p>` : ""}
          <div class="aviso" style="display:block">ℹ️ ${esc(r.aviso)}</div>`;
      };
      (async () => {
        const box = $("[data-docs-box]", alvo);
        let r;
        try { r = await chamar("/me/proprietario/documentos"); } catch (e) { erroEm(box, e); return; }
        box.innerHTML = r.list.length ? tabela(["Carro", "Documento", "Vencimento", ""], r.list.map((d) => `<tr><td>${esc(d.plate)}</td><td>${esc(d.kind_label)}${d.number ? ` <small>nº ${esc(d.number)}</small>` : ""}</td>
          <td>${diaP(d.due_date)}</td><td><button type="button" class="btn btn-contorno-escuro" data-doc="${d.id}" data-nome="${esc(d.file_name || "documento")}">⬇️ Baixar</button></td></tr>`), "")
          : `<p class="sub">Nenhum documento liberado pela SAL até agora.</p>`;
        box.querySelectorAll("[data-doc]").forEach((b) => { b.onclick = () => baixarComSessao(`/me/proprietario/documentos/${b.dataset.doc}`, b.dataset.nome).catch((e) => avisar(e.message)); });
      })();
    }

    function abaConta(alvo) {
      const a = me.account;
      alvo.innerHTML = `
        <h3>Seus dados</h3>
        <dl class="dados">
          <dt>Nome</dt><dd>${esc(a.name || "—")}</dd>
          ${a.doc_hint && !a.supplier ? `<dt>Documento</dt><dd>${esc(a.doc_hint)}</dd>` : ""}
          <dt>WhatsApp</dt><dd>${esc(a.phone_hint || "—")}</dd>
          ${a.email ? `<dt>E-mail</dt><dd>${esc(a.email)}</dd>` : ""}
          ${a.supplier ? `<dt>Empresa</dt><dd>${esc(a.supplier.name)} · ${String(a.supplier.cnpj || "").replace(/\D/g, "").length === 11 ? "CPF" : "CNPJ"} ${esc(MASCARA.doc(a.supplier.cnpj))}</dd><dt>Cadastro</dt><dd>${esc(a.supplier.status_label)}</dd>` : ""}
        </dl>
        <p class="sub">Para corrigir algum dado, fale com a nossa equipe pelo <a href="${linkWhats("Olá! Quero atualizar meus dados de cadastro.")}" target="_blank" rel="noopener">WhatsApp</a>.</p>
        <form class="form-senha">
          <h3>${a.has_password ? "Trocar senha" : "Criar senha (opcional)"}</h3>
          <p class="sub">${a.has_password ? "Você pode entrar com o código (WhatsApp ou e-mail) ou com a senha." : "Com uma senha, você também pode entrar só com o CPF/CNPJ e a senha, sem esperar o código."}</p>
          <div class="campos">
            ${a.has_password ? `<div><label for="s-atual">Senha atual</label><input id="s-atual" type="password" name="current" autocomplete="current-password" required></div>` : ""}
            <div><label for="s-nova">Nova senha</label><input id="s-nova" type="password" name="password" autocomplete="new-password" minlength="8" required><small class="ajuda">Mínimo 8 caracteres, com letras e números.</small></div>
          </div>
          <button class="btn btn-primario" type="submit">${a.has_password ? "Trocar senha" : "Criar senha"}</button>
          ${a.has_password ? `<button class="btn btn-contorno-escuro" type="button" data-remover>Remover senha</button>` : ""}
          <div class="aviso" role="status" aria-live="polite"></div>
        </form>`;
      const f = $(".form-senha", alvo);
      const aviso = $(".aviso", f);
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        try { me.account = await chamar("/me/password", json({ password: f.password.value, current: f.current?.value })); abaConta(alvo); const a2 = $(".form-senha .aviso", alvo); a2.className = "aviso ok"; a2.textContent = "✓ Senha salva."; }
        catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; }
      });
      const rem = $("[data-remover]", f);
      if (rem) rem.onclick = async () => {
        if (!f.current.value) { aviso.className = "aviso erro"; aviso.textContent = "Digite a senha atual para remover."; f.current.focus(); return; }
        try { me.account = await chamar("/me/password/remove", json({ current: f.current.value })); abaConta(alvo); const a2 = $(".form-senha .aviso", alvo); a2.className = "aviso ok"; a2.textContent = "✓ Senha removida. Entre com o código pelo WhatsApp ou e-mail."; }
        catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; }
      };
    }

    if (sessao.ler()?.token) telaPainel(); else telaEntrar();
  }

  if (modo === "acompanhar") iniciarAcompanhar();
  else if (modo === "conta") iniciarConta();
  else iniciarFormularios();
})();
