// SAL — Área do cliente, Fornecedores e Acompanhar solicitação.
// Os formulários vêm do ZapDesk (GET /portal/api/types): o que se pergunta aqui é o mesmo que a equipe vê no painel.
// O envio vai para o ZapDesk (aba Solicitações). Se o sistema estiver fora do ar, oferece o WhatsApp.
(function () {
  const raiz = document.querySelector("[data-portal]");
  if (!raiz) return;
  const API = (document.documentElement.dataset.portalApi || "https://atendimento.aluguenasal.com.br/portal/api").replace(/\/+$/, "");
  const WHATS = "556536261030";
  const modo = raiz.dataset.portal; // cliente | fornecedor | acompanhar
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const linkWhats = (txt) => `https://wa.me/${WHATS}?text=${encodeURIComponent(txt)}`;
  const quando = (s) => new Date(s * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const foraDoAr = (extra = "") => `Não conseguimos falar com o nosso sistema agora. ${extra}<a href="${linkWhats("Olá! Tentei enviar uma solicitação pelo site e não consegui.")}" target="_blank" rel="noopener">Fale conosco pelo WhatsApp</a>.`;

  async function chamar(caminho, opcoes) {
    let r;
    try { r = await fetch(API + caminho, opcoes); } catch { throw new Error(foraDoAr()); }
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(esc(dados.error || "Não foi possível concluir. Tente de novo.")), { dados });
    return dados;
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
      const lista = i.parentElement.querySelector(".arquivos");
      const max = Number(i.dataset.max || 6);
      const arqs = [...i.files];
      const grandes = arqs.filter((a) => a.size > 10 * 1024 * 1024);
      lista.innerHTML = arqs.map((a) => `<span>${a.type.startsWith("image/") ? "🖼️" : "📄"} ${esc(a.name)}</span>`).join("")
        + (arqs.length > max ? `<b class="erro-txt">Escolha no máximo ${max} arquivos.</b>` : "")
        + (grandes.length ? `<b class="erro-txt">Arquivo maior que 10 MB: ${esc(grandes[0].name)}</b>` : "");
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

  // ------------------------------------------------------------ acompanhar
  function iniciarAcompanhar() {
    const busca = $(".portal-busca", raiz);
    const palco = $(".portal-palco", raiz);
    const q = new URLSearchParams(location.search);
    if (q.get("p")) {
      busca.protocol.value = q.get("p");
      try { const k = sessionStorage.getItem(`sal-chave-${q.get("p")}`); if (k) busca.key.value = k; } catch { /* ok */ }
    }
    let atual = null;
    const mostrar = (v) => {
      atual = v;
      const autor = (e) => (e.author === "cliente" ? (v.audience === "fornecedor" ? "Sua empresa" : "Você") : e.author === "equipe" ? "Equipe SAL" : "SAL");
      const rotulo = { criada: "abriu a solicitação", status: "atualizou a situação" };
      palco.hidden = false;
      palco.innerHTML = `
        <div class="form-card">
          <div class="acomp-topo"><div><small>Protocolo ${esc(v.protocol)}</small><h2>${esc(v.label)}</h2></div>
            <span class="selo selo-${esc(v.status)}">${esc(v.status_label)}</span></div>
          <p class="sub">Aberta em ${quando(v.created_at)}${v.plate ? ` · placa ${esc(v.plate)}` : ""} · última atualização ${quando(v.updated_at)}</p>
          <ol class="linha-tempo">${v.events.map((e) => `
            <li class="ev ev-${esc(e.author)} ev-${esc(e.kind)}">
              <div class="ev-topo"><b>${autor(e)}</b> ${rotulo[e.kind] ? `<span>${rotulo[e.kind]}</span>` : ""} <small>${quando(e.at)}</small></div>
              ${e.text ? `<div class="ev-texto">${esc(e.text).replace(/\n/g, "<br>")}</div>` : ""}
              ${e.attachments?.length ? `<div class="ev-anexos">${e.attachments.map((a) => (a.available ? `<a href="${API}/file/${a.id}?p=${encodeURIComponent(v.protocol)}&k=${encodeURIComponent(busca.key.value)}">📎 ${esc(a.name)}</a>` : `<span>📎 ${esc(a.name)} (removido)</span>`)).join("")}</div>` : ""}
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
        const fd = new FormData(f);
        fd.append("protocol", atual.protocol); fd.append("key", busca.key.value);
        const b = f.querySelector("button"); b.disabled = true;
        try { mostrar(await chamar("/reply", { method: "POST", body: fd })); } catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; b.disabled = false; }
      });
    };
    busca.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const aviso = $(".aviso", busca);
      aviso.className = "aviso"; aviso.innerHTML = "";
      const fd = new FormData(busca);
      const b = busca.querySelector("button"); b.disabled = true;
      try { mostrar(await chamar("/track", { method: "POST", body: fd })); history.replaceState(null, "", `?p=${encodeURIComponent(fd.get("protocol").trim().toUpperCase())}`); palco.scrollIntoView({ behavior: "smooth", block: "start" }); }
      catch (e) { aviso.className = "aviso erro"; aviso.innerHTML = e.message; palco.hidden = true; }
      b.disabled = false;
    });
    if (busca.protocol.value && busca.key.value) busca.requestSubmit();
  }

  if (modo === "acompanhar") iniciarAcompanhar(); else iniciarFormularios();
})();
