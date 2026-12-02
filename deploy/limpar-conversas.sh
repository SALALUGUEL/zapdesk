#!/bin/bash
# Apaga TODO o histórico de conversas do WhatsApp e desconecta o número atual.
# Mantém: usuários, senhas, setores, respostas rápidas, etiquetas, configurações e chat da equipe.
cd /opt/zapdesk || exit 1
echo "Parando o ZapDesk..."
docker compose stop zapdesk

echo "Apagando conversas do banco..."
docker compose run --rm --no-deps -T zapdesk node --input-type=module - <<'JS'
import Database from 'better-sqlite3';
const db = new Database('/app/data/zapdesk.db');
db.pragma('foreign_keys = OFF');
for (const t of ['chat_tags', 'scheduled_messages', 'tickets', 'messages', 'chats']) {
  try { const r = db.prepare(`DELETE FROM ${t}`).run(); console.log(`  ${t}: ${r.changes} apagados`); }
  catch (e) { console.log(`  ${t}: ${e.message}`); }
}
db.prepare("DELETE FROM settings WHERE key IN ('sup_jid', 'sup_jid_for')").run();
db.exec('VACUUM');
db.close();
JS

echo "Apagando arquivos recebidos, cópias de segurança locais e sessão do WhatsApp..."
rm -rf data/media/* data/backups/* data/whatsapp-auth

echo "Iniciando o ZapDesk..."
docker compose up -d
echo "OK! Historico apagado. Conecte o numero da empresa em Administracao > WhatsApp."
