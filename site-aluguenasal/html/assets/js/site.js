// SAL Aluguel de Carros — scripts do site
// Enquanto o site não está ligado ao sistema, os formulários abrem o WhatsApp
// com a mensagem já preenchida. Depois basta trocar enviarFormulario() por
// um POST para a API do sistema (sistema.aluguenasal.com.br).

const WHATSAPP = "556536261030";
const ANO_FUNDACAO = 2007;

// Menu no celular
const botaoMenu = document.querySelector(".menu-toggle");
const menu = document.querySelector("nav.menu");
if (botaoMenu && menu) {
  botaoMenu.addEventListener("click", () => {
    const aberto = menu.classList.toggle("aberto");
    botaoMenu.setAttribute("aria-expanded", aberto ? "true" : "false");
  });
  menu.querySelectorAll("a").forEach((a) =>
    a.addEventListener("click", () => menu.classList.remove("aberto"))
  );
}

// Banner rotativo: a foto e a frase do banner (em HTML) trocam juntas
const slides = document.querySelectorAll(".hero .slides img");
const frases = document.querySelectorAll(".hero .slide-frases p");
if (slides.length > 1) {
  let atual = 0;
  setInterval(() => {
    slides[atual].classList.remove("ativo");
    frases[atual]?.classList.remove("ativo");
    atual = (atual + 1) % slides.length;
    slides[atual].classList.add("ativo");
    frases[atual]?.classList.add("ativo");
  }, 6000);
}

// Anos de experiência e ano do rodapé, sempre atualizados
const anoAtual = new Date().getFullYear();
document.querySelectorAll("[data-anos-experiencia]").forEach((el) => {
  el.textContent = anoAtual - ANO_FUNDACAO;
});
document.querySelectorAll("[data-ano]").forEach((el) => {
  el.textContent = anoAtual;
});

// Animação ao rolar
const revelar = document.querySelectorAll(".revelar");
if ("IntersectionObserver" in window) {
  const obs = new IntersectionObserver(
    (entradas) =>
      entradas.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("visivel");
          obs.unobserve(e.target);
        }
      }),
    { threshold: 0.12 }
  );
  revelar.forEach((el) => obs.observe(el));
} else {
  revelar.forEach((el) => el.classList.add("visivel"));
}

// Datas mínimas nos formulários de reserva
const hoje = new Date();
const hojeISO = new Date(hoje.getTime() - hoje.getTimezoneOffset() * 60000)
  .toISOString()
  .slice(0, 10);
document.querySelectorAll('input[type="date"][data-min-hoje]').forEach((el) => {
  el.min = hojeISO;
});
document.querySelectorAll("form[data-reserva]").forEach((form) => {
  const ret = form.querySelector('[name="data_retirada"]');
  const dev = form.querySelector('[name="data_devolucao"]');
  if (ret && dev) {
    ret.addEventListener("change", () => {
      dev.min = ret.value || hojeISO;
      if (dev.value && dev.value < ret.value) dev.value = ret.value;
    });
  }
});

// Leva os dados da reserva rápida (home) para a página de reserva
const params = new URLSearchParams(location.search);
document.querySelectorAll("form[data-reserva] [name]").forEach((campo) => {
  const v = params.get(campo.name);
  if (v && !campo.value) campo.value = v;
});

function dataBR(iso) {
  if (!iso) return "";
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

function montarMensagem(form) {
  const tipo = form.dataset.tipo;
  const d = Object.fromEntries(new FormData(form).entries());
  const linhas = [];
  if (tipo === "contato") {
    linhas.push("Olá! Vim pelo site e gostaria de falar com a SAL.");
    linhas.push("");
    if (d.nome) linhas.push(`*Nome:* ${d.nome}`);
    if (d.email) linhas.push(`*E-mail:* ${d.email}`);
    if (d.telefone) linhas.push(`*Telefone:* ${d.telefone}`);
    if (d.assunto) linhas.push(`*Assunto:* ${d.assunto}`);
    if (d.mensagem) linhas.push("", d.mensagem);
  } else {
    linhas.push("Olá! Quero fazer uma *reserva* pelo site.");
    linhas.push("");
    if (d.categoria) linhas.push(`*Categoria:* ${d.categoria}`);
    linhas.push(`*Retirada:* ${dataBR(d.data_retirada)} às ${d.hora_retirada || "--"}`);
    linhas.push(`*Devolução:* ${dataBR(d.data_devolucao)} às ${d.hora_devolucao || "--"}`);
    if (d.cupom) linhas.push(`*Cupom:* ${d.cupom}`);
    if (d.nome) {
      linhas.push("");
      linhas.push(`*Nome:* ${d.nome}`);
      if (d.cpf) linhas.push(`*CPF/CNPJ:* ${d.cpf}`);
      if (d.telefone) linhas.push(`*Telefone:* ${d.telefone}`);
      if (d.email) linhas.push(`*E-mail:* ${d.email}`);
      if (d.observacoes) linhas.push(`*Observações:* ${d.observacoes}`);
    }
  }
  return linhas.join("\n");
}

document.querySelectorAll("form[data-tipo]").forEach((form) => {
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const aviso = form.querySelector(".aviso");
    if (aviso) aviso.className = "aviso";

    // Reserva rápida da home: segue para a página completa com os dados
    if (form.dataset.tipo === "reserva-rapida") {
      const q = new URLSearchParams(new FormData(form)).toString();
      location.href = `reservar.html?${q}`;
      return;
    }

    const ret = form.querySelector('[name="data_retirada"]');
    const dev = form.querySelector('[name="data_devolucao"]');
    if (ret && dev && ret.value && dev.value && dev.value < ret.value) {
      if (aviso) {
        aviso.textContent = "A data de devolução precisa ser igual ou depois da retirada.";
        aviso.className = "aviso erro";
      }
      dev.focus();
      return;
    }

    const url = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(montarMensagem(form))}`;
    window.open(url, "_blank", "noopener");
    if (aviso) {
      aviso.textContent =
        "Abrimos o WhatsApp com sua mensagem pronta. É só tocar em enviar e nossa equipe responde em seguida.";
      aviso.className = "aviso ok";
    }
  });
});
