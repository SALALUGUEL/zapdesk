// ---------------------------------------------------------------------------
// SAL DOCS — rotas /api/ged (repositório, versões, trilha de acesso, modelos → PDF, retenção, busca única e
// vencimentos de todos os módulos). Só pessoas: o Lion não tem rota nem ferramenta aqui.
// Documentação: docs/SAL-DOCS.md
// ---------------------------------------------------------------------------
import express from 'express';
import multer from 'multer';
import { companyOf } from '../core/tenancy.js';
import * as g from './store.js';
import { comLista } from '../core/lista-teto.js'; // 221 (P-219a)
import { searchAll, expiringAll, sourcesInfo } from './indice.js';
import { configView, saveConfig, runNow } from './avisos.js'; // 106: aviso automático de vencimento

export function gedRouter({ auth }) {
  const r = express.Router();
  const actor = (req) => ({ type: 'user', user: req.user });
  const cid = (req) => companyOf(req.user);
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (err) {
      const status = err.status || 400;
      if (status >= 500 || !err.code) console.error('SAL DOCS:', err);
      res.status(status).json({ error: err.message || 'Erro', code: err.code || null });
    }
  };
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: g.MAX_FILE, files: 1 } });
  const up = (req, res, next) => upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'O arquivo passa de 20 MB' : 'Falha no envio do arquivo', code: 'UPLOAD' }) : next()));
  const b = (req) => req.body || {};
  const qs = (req) => Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, String(v ?? '')]));

  r.get('/meta', auth, wrap((req) => g.meta(cid(req), actor(req))));
  r.get('/resumo', auth, wrap((req) => g.summary(cid(req), actor(req))));
  // pastas
  r.get('/pastas', auth, wrap((req) => ({ list: g.listFolders(cid(req), actor(req), { all: req.query.todas === '1' }) })));
  r.post('/pastas', auth, wrap((req) => g.createFolder(cid(req), actor(req), b(req))));
  r.post('/pastas/sugeridas', auth, wrap((req) => g.createSuggestedFolders(cid(req), actor(req))));
  r.put('/pastas/:id', auth, wrap((req) => g.renameFolder(cid(req), actor(req), req.params.id, b(req))));
  r.post('/pastas/:id/arquivar', auth, wrap((req) => g.archiveFolder(cid(req), actor(req), req.params.id)));
  // busca única e vencimentos de todos os módulos (cada módulo com a sua permissão)
  r.get('/busca', auth, wrap((req) => searchAll(cid(req), actor(req), qs(req))));
  r.get('/vencimentos', auth, wrap((req) => expiringAll(cid(req), actor(req), qs(req))));
  r.get('/fontes', auth, wrap((req) => sourcesInfo(cid(req), actor(req))));
  // 106: aviso automático de vencimento (ged.gerenciar; desligado por padrão)
  r.get('/aviso-vencimento', auth, wrap((req) => configView(cid(req), actor(req))));
  r.put('/aviso-vencimento', auth, wrap((req) => saveConfig(cid(req), actor(req), b(req))));
  r.post('/aviso-vencimento/rodar', auth, wrap((req) => runNow(cid(req), actor(req))));
  // retenção (só relata)
  r.get('/retencao', auth, wrap((req) => g.retentionReport(cid(req), actor(req))));
  // modelos
  r.get('/modelos', auth, wrap((req) => ({ list: g.listTemplates(cid(req), actor(req), qs(req)) })));
  r.post('/modelos', auth, wrap((req) => g.saveTemplate(cid(req), actor(req), null, b(req))));
  r.put('/modelos/:id', auth, wrap((req) => g.saveTemplate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/modelos/:id/arquivar', auth, wrap((req) => g.archiveTemplate(cid(req), actor(req), req.params.id)));
  r.post('/modelos/:id/previa', auth, wrap((req) => g.previewTemplate(cid(req), actor(req), req.params.id, b(req))));
  r.post('/modelos/:id/gerar', auth, wrap((req) => g.generateFromTemplate(cid(req), actor(req), req.params.id, b(req))));
  // quem acessa (administrador)
  r.get('/acesso', auth, wrap((req) => ({ list: g.listAccess(cid(req), actor(req)) })));
  r.put('/acesso/:userId', auth, wrap((req) => ({ list: g.setAccess(cid(req), actor(req), req.params.userId, b(req)) })));
  // documentos
  r.get('/documentos', auth, wrap((req) => comLista(g.listDocuments(cid(req), actor(req), qs(req)))));
  r.post('/documentos', auth, up, wrap((req) => g.createDocument(cid(req), actor(req), b(req), req.file)));
  r.get('/documentos/:id', auth, wrap((req) => g.documentDetail(cid(req), actor(req), req.params.id, req.ip)));
  r.put('/documentos/:id', auth, wrap((req) => g.updateDocument(cid(req), actor(req), req.params.id, b(req))));
  r.post('/documentos/:id/versoes', auth, up, wrap((req) => g.addVersion(cid(req), actor(req), req.params.id, b(req), req.file)));
  r.post('/documentos/:id/arquivar', auth, wrap((req) => g.archiveDocument(cid(req), actor(req), req.params.id, b(req))));
  r.post('/documentos/:id/reativar', auth, wrap((req) => g.reactivateDocument(cid(req), actor(req), req.params.id)));
  r.post('/documentos/:id/tarefa-renovacao', auth, wrap((req) => g.createRenewalTask(cid(req), actor(req), req.params.id, b(req))));
  r.get('/documentos/:id/arquivo', auth, (req, res) => {
    try {
      const view = req.query.view === '1';
      const f = g.readFile(cid(req), actor(req), req.params.id, { version: req.query.versao, action: view ? 'ver' : 'baixar', ip: req.ip });
      res.set({
        'Content-Type': f.mime, 'Content-Disposition': `${view ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name || 'documento')}"`,
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        'X-Integridade': f.intact ? 'ok' : 'divergente',
      });
      res.send(f.buffer);
    } catch (err) { res.status(err.status || 404).json({ error: err.message, code: err.code || null }); }
  });
  return r;
}
