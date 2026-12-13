// Relatório de saúde do WhatsApp: um resumo pequeno (só contagens e horários, nada de telefone
// nem texto de mensagem) gravado de hora em hora no Dropbox, para acompanhar o ZapDesk de fora
// do servidor. Configuração: ver DROPBOX_PASTA_DIAGNOSTICO no .env.example.

const JANELA_S = 24 * 3600;
const agoraS = () => Math.floor(Date.now() / 1000);
const iso = (s) => (s ? new Date(s * 1000).toISOString() : null);
const local = (s, fuso) => (s ? new Intl.DateTimeFormat('pt-BR', {
  timeZone: fuso, day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}).format(new Date(s * 1000)) : null);

/** Traduz o erro técnico da biblioteca do WhatsApp num rótulo curto (sem dados pessoais). */
export function rotuloFalha(texto = '') {
  const t = String(texto);
  if (/Bad MAC/i.test(t)) return 'chave de sessão não confere (Bad MAC)';
  if (/Key used already|never filled/i.test(t)) return 'chave já usada ou ausente';
  if (/PreKey/i.test(t)) return 'pré-chave inválida';
  if (/No matching sessions/i.test(t)) return 'sem sessão com o contato';
  if (/Message absent/i.test(t)) return 'mensagem ausente no servidor do WhatsApp';
  return 'outro';
}

/** Guarda, por 24 horas, as quedas e as falhas de descriptografia (cada mensagem conta uma vez). */
export function criarRegistro() {
  const falhas = new Map(); // id da mensagem → { at, motivo }
  let quedas = [];          // { at, codigo, motivo }
  let abertaEm = null;      // última vez que a conexão abriu (null = fechada)
  let semId = 0;
  return {
    falhaDescriptografia(id, texto, at = agoraS()) {
      falhas.set(id ? String(id) : `sem-id-${++semId}`, { at, motivo: rotuloFalha(texto) });
      for (const [k, v] of falhas) if (v.at < at - JANELA_S) falhas.delete(k);
    },
    queda({ code = null, reason = null, at = agoraS() } = {}) {
      quedas = [...quedas.filter((q) => q.at >= at - JANELA_S), { at, codigo: code, motivo: reason }].slice(-200);
      abertaEm = null;
    },
    abriu(at = agoraS()) {
      abertaEm = at;
    },
    foto(agora = agoraS()) {
      const desde = agora - JANELA_S;
      return {
        falhas: [...falhas.values()].filter((f) => f.at >= desde),
        quedas: quedas.filter((q) => q.at >= desde),
        abertaEm,
      };
    },
  };
}

/** Registro único do processo: o WhatsApp alimenta e o relatório lê. */
export const registroSaude = criarRegistro();

/**
 * Ligado ao logger do WhatsApp: conta cada "failed to decrypt message". Essas falhas nem sempre
 * chegam como mensagem (a biblioteca descarta algumas), por isso a contagem é feita no log.
 */
export function hooksDeLog(registro) {
  return {
    logMethod(args, method, level) {
      if (level === 50) { // erro
        try {
          const [obj, msg] = args;
          if (msg === 'failed to decrypt message' && obj && typeof obj === 'object') {
            registro.falhaDescriptografia(obj.key?.id, obj.err?.message);
          }
        } catch { /* o log nunca deve quebrar por causa disto */ }
      }
      return method.apply(this, args);
    },
  };
}

/** Mensagens do WhatsApp (sem o chat do site) nas últimas 24 horas e a última recebida (7 dias). */
export function contarMensagens(banco, agora = agoraS()) {
  const linha = banco.prepare(`SELECT
      COALESCE(SUM(CASE WHEN from_me = 0 THEN 1 ELSE 0 END), 0) AS recebidas,
      COALESCE(SUM(CASE WHEN from_me = 1 THEN 1 ELSE 0 END), 0) AS enviadas
    FROM messages WHERE ts >= ? AND chat_id NOT LIKE '%@web'`).get(agora - JANELA_S);
  const ultima = banco.prepare(`SELECT MAX(ts) AS ts FROM messages
    WHERE from_me = 0 AND ts >= ? AND chat_id NOT LIKE '%@web'`).get(agora - 7 * 86400);
  return { recebidas: linha.recebidas, enviadas: linha.enviadas, ultimaRecebida: ultima?.ts || null };
}

/** Monta o relatório (objeto simples, pronto para virar JSON). */
export function montarRelatorio({ agora = agoraS(), estado = {}, foto, mensagens = {}, fuso = 'America/Cuiaba', uptimeS = 0 }) {
  const status = estado.status || 'desconhecido';
  const falhas1h = foto.falhas.filter((f) => f.at >= agora - 3600);
  const motivos = {};
  for (const f of foto.falhas) motivos[f.motivo] = (motivos[f.motivo] || 0) + 1;
  const queda = foto.quedas.at(-1) || null;
  const alertas = [];
  if (status !== 'conectado') alertas.push(`WhatsApp não está conectado (status: ${status}).`);
  if (falhas1h.length >= 3) {
    alertas.push(`${falhas1h.length} falhas de descriptografia na última hora: a sessão pode estar dessincronizada. Solução: religar o número no painel (Desconectar número e depois o código de pareamento).`);
  }
  if (foto.quedas.length >= 3) alertas.push(`O WhatsApp caiu ${foto.quedas.length} vezes nas últimas 24 horas.`);
  return {
    gerado_em: iso(agora),
    gerado_em_local: local(agora, fuso),
    servidor_no_ar_desde: iso(agora - Math.floor(uptimeS)),
    whatsapp: {
      status,
      conectado_desde: iso(foto.abertaEm),
      quedas_24h: foto.quedas.length,
      ultima_queda: queda && { quando: iso(queda.at), quando_local: local(queda.at, fuso), codigo: queda.codigo, motivo: queda.motivo },
    },
    descriptografia: { falhas_24h: foto.falhas.length, falhas_1h: falhas1h.length, motivos_24h: motivos },
    mensagens: {
      recebidas_24h: mensagens.recebidas ?? 0,
      enviadas_24h: mensagens.enviadas ?? 0,
      ultima_recebida: iso(mensagens.ultimaRecebida ?? null),
      ultima_recebida_local: local(mensagens.ultimaRecebida ?? null, fuso),
    },
    alertas,
  };
}

/** Relatório com os dados do momento. */
export function relatorioSaude({ banco, estado, registro = registroSaude, fuso = 'America/Cuiaba', agora = agoraS() }) {
  return montarRelatorio({
    agora, estado, foto: registro.foto(agora), mensagens: contarMensagens(banco, agora), fuso, uptimeS: process.uptime(),
  });
}

/** Caminho do arquivo no Dropbox: na raiz do app, ou dentro da pasta indicada em DROPBOX_PASTA_DIAGNOSTICO. */
export function caminhoRelatorio(pasta) {
  const p = String(pasta ?? '').trim().replace(/^\/+|\/+$/g, '');
  return p ? `/${p}/saude-whatsapp.json` : '/saude-whatsapp.json';
}

/** Gera e envia o relatório logo depois de ligar e depois a cada hora. */
export function agendarRelatorio({ gerar, enviar, caminho, intervaloMs = 60 * 60 * 1000, primeiroMs = 60 * 1000 }) {
  let rodando = false;
  let avisou = false;
  const rodar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const enviado = await enviar(caminho, JSON.stringify(gerar(), null, 2));
      if (enviado === false && !avisou) {
        avisou = true;
        console.warn('Relatório de saúde do WhatsApp: Dropbox não conectado (Backup › Dropbox).');
      }
    } catch (err) {
      console.error('Relatório de saúde do WhatsApp:', err.message);
    } finally {
      rodando = false;
    }
  };
  setTimeout(rodar, primeiroMs).unref();
  setInterval(rodar, intervaloMs).unref();
  return rodar;
}
