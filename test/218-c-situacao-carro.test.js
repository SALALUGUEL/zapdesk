// Frente 218 (P-217c) — Cadastros LOCAVIA: a situação do carro aparecia como está gravada ("disponivel", "manutencao").
// As respostas que alimentam as telas trazem agora o nome de tela ao lado do código (o código gravado não muda).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zapdesk-218c-'));

let db, L, F, modelo;
const U = (id, role = 'agent', company_id = 1, permissions = '[]') => ({ type: 'user', user: { id, name: `U${id}`, role, company_id, permissions } });
const admin = U(1, 'admin');
const semFrota = U(3, 'agent', 1, '["-frota.ver"]');
const now = () => Math.floor(Date.now() / 1000);
const car = (plate, status, company = 1) => Number(db.prepare('INSERT INTO fleet_vehicles (company_id, plate, brand, model, km, status, created_at, updated_at) VALUES (?, ?, ?, ?, 1000, ?, ?, ?)')
  .run(company, plate, 'Fiat', 'Mobi', status, now(), now()).lastInsertRowid);

before(async () => {
  ({ db } = await import('../src/db.js'));
  const { runMigrations } = await import('../src/core/migrate.js');
  await import('../src/lion/index.js');
  runMigrations();
  L = await import('../src/locavia-186.js');
  F = await import('../src/locavia-187-frota.js');
  db.prepare("INSERT OR IGNORE INTO companies (id, name, slug, created_at) VALUES (2, 'Outra', 'outra', 0)").run();
  for (const [id, co, role] of [[1, 1, 'admin'], [3, 1, 'agent']]) db.prepare("INSERT OR IGNORE INTO users (id, name, username, password_hash, role, company_id) VALUES (?, ?, ?, 'x', ?, ?)").run(id, `U${id}`, `u218c${id}`, role, co);
  car('SIT1A11', 'disponivel'); car('SIT2B22', 'manutencao'); car('SIT3C33', 'uso_interno'); car('SIT9X99', 'manutencao', 2);
  const cat = Number(db.prepare("INSERT INTO vehicle_categories (company_id, name, code, active) VALUES (1, 'Econômico 218', 'E218', 1)").run().lastInsertRowid);
  modelo = Number(db.prepare("INSERT INTO vehicle_models (company_id, category_id, brand, model, year, created_at, updated_at) VALUES (1, ?, 'Fiat', 'Mobi', 2025, 0, 0)").run(cat).lastInsertRowid);
});

test('218 Cadastros LOCAVIA › Frota: a lista de carros traz a situação com nome de tela', () => {
  const lista = L.fleetForBatch(1, admin);
  const por = Object.fromEntries(lista.map((v) => [v.plate, v]));
  assert.equal(por.SIT1A11.status_label, 'Disponível');
  assert.equal(por.SIT2B22.status_label, 'Em manutenção');
  assert.equal(por.SIT3C33.status_label, 'Uso interno');
  assert.equal(por.SIT2B22.status, 'manutencao', 'o código gravado continua na resposta');
  assert.ok(!por.SIT9X99, 'carro de outra empresa não aparece');
  for (const v of lista) assert.ok(!/^[a-z_]+$/.test(v.status_label), `situação sem nome de tela: ${v.status_label}`);
  assert.throws(() => L.fleetForBatch(1, semFrota), (e) => e.name === 'PermissionError' || e.status === 403, 'sem "Ver a frota" continua sem a lista');
});

test('218 Cadastros LOCAVIA › modelo: os carros do modelo trazem a situação com nome de tela', () => {
  const d = F.modelEquipment(1, admin, modelo);
  const por = Object.fromEntries(d.vehicles.map((v) => [v.plate, v]));
  assert.equal(por.SIT1A11.status_label, 'Disponível');
  assert.equal(por.SIT2B22.status_label, 'Em manutenção');
  assert.ok(!por.SIT9X99);
  const m = F.implementMoves(1, admin);
  assert.ok(Array.isArray(m.coupled) && Array.isArray(m.moves));
});
