// ---------------------------------------------------------------------------
// FRENTE 171 — SITUAÇÃO PATRIMONIAL DO VEÍCULO acionada pela desmobilização e pelo sinistro (amarração 169 × 170).
// O LOCAVIA muda o status do veículo para "À venda" (pré-venda concluída), "Roubado" e "Perda total" (tipo de sinistro
// ou desmobilização). A SAL não tinha esses status (o comparativo apontava "Falta"): agora tem, e quem os aciona é:
//   - desmobilização: pré-venda concluída (liberar para venda) → À venda; reabrir → volta ao status anterior;
//     desmobilização criada por "perda total" → Perda total; por "furto/roubo" → Roubado; cancelar → volta.
//   - sinistro (170): tipo marcado como roubo → Roubado; como perda total → Perda total (antes: "Sinistrado").
// Os três ficam FORA da capacidade de locação (src/rent/config.js) como inativo/vendido/sinistrado. "Vendido" nunca é
// sobrescrito. O status anterior fica em fleet_vehicles.patrimonio_prev_status para voltar sem adivinhar.
// ---------------------------------------------------------------------------
import { db } from '../db.js';
import { migration, hasColumn } from '../core/migrate.js';
import { audit } from '../core/tenancy.js';
import { requirePerm, PermissionError, can } from '../core/permissions.js'; // 228 (P-227a); 231 (P-230a)
import * as f from './store.js';

export const PATRIMONIAL = { a_venda: 'À venda', roubado: 'Roubado / furtado', perda_total: 'Perda total' };
for (const [k, v] of Object.entries(PATRIMONIAL)) if (!f.STATUS[k]) f.STATUS[k] = v;

migration('171_situacao_patrimonial', (d) => {
  if (!hasColumn('fleet_vehicles', 'patrimonio_prev_status')) d.exec('ALTER TABLE fleet_vehicles ADD COLUMN patrimonio_prev_status TEXT');
});

const now = () => Math.floor(Date.now() / 1000);
/** Põe o carro na situação patrimonial (guarda a anterior). Não mexe em carro vendido. */
export function marcarSituacao(cid, vehicleId, status, { origem, ref = null, actor = null, prev: prevIn = null } = {}) {
  // 229 (P-228a): com autor, só PESSOA marca o carro como "À venda", "Roubado" ou "Perda total". A permissão é a da operação que
  // chama (sinistro ou desmobilização) e já foi conferida lá. Sem autor: como antes.
  if (actor && (actor.type !== 'user' || !actor.user?.id)) throw new PermissionError('Só uma pessoa da equipe muda a situação do carro (o Lion e as automações não).'); if (actor && !can(actor, 'frota.editar') && !can(actor, 'sinistros.editar')) throw new PermissionError('Sem permissão: mudar a situação do carro exige "Frota: editar" (desmobilização) ou "Sinistros: editar"'); // 231 (P-230a): uma das permissões das operações que chamam
  if (!PATRIMONIAL[status]) throw new Error(`situação patrimonial desconhecida: ${status}`);
  const v = db.prepare('SELECT id, status, patrimonio_prev_status FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), Number(cid));
  if (!v || v.status === 'vendido' || v.status === status) return false;
  const prev = prevIn || ((PATRIMONIAL[v.status] || v.status === 'sinistrado') ? (v.patrimonio_prev_status || 'disponivel') : v.status);
  db.prepare('UPDATE fleet_vehicles SET status = ?, patrimonio_prev_status = ?, updated_at = ? WHERE id = ?').run(status, prev, now(), v.id);
  audit(Number(cid), actor?.type === 'user' ? { type: 'user', id: actor.user.id } : { type: 'system' }, 'frota.situacao_patrimonial', 'fleet_vehicle', v.id, { de: v.status, para: status, origem, ref });
  return true;
}
/** Volta ao status anterior se o carro ainda está na situação indicada. */
export function desfazerSituacao(cid, vehicleId, status, { origem, ref = null, actor = null } = {}) {
  // 228 (P-227a): com autor, só PESSOA com "Frota: editar" (o que as duas operações que chamam — cancelar e reabrir a
  // desmobilização — já exigem). Sem autor: como antes.
  if (actor) { if (actor.type !== 'user' || !actor.user?.id) throw new PermissionError('Só uma pessoa da equipe muda a situação do carro (o Lion e as automações não).'); requirePerm(actor, 'frota.editar'); }
  const v = db.prepare('SELECT id, status, patrimonio_prev_status FROM fleet_vehicles WHERE id = ? AND company_id = ?').get(Number(vehicleId), Number(cid));
  if (!v || v.status !== status) return false;
  const back = v.patrimonio_prev_status && !PATRIMONIAL[v.patrimonio_prev_status] ? v.patrimonio_prev_status : 'disponivel';
  db.prepare('UPDATE fleet_vehicles SET status = ?, patrimonio_prev_status = NULL, updated_at = ? WHERE id = ?').run(back, now(), v.id);
  audit(Number(cid), actor?.type === 'user' ? { type: 'user', id: actor.user.id } : { type: 'system' }, 'frota.situacao_patrimonial', 'fleet_vehicle', v.id, { de: status, para: back, origem, ref, desfeito: true });
  return true;
}
/** Situação que a desmobilização aciona pelo motivo (perda total / furto-roubo); null para os demais. */
export const situacaoDoMotivo = (reason) => (reason === 'perda_total' ? 'perda_total' : reason === 'furto_roubo' ? 'roubado' : null);
