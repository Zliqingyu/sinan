import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backfillMachineBindings, ensureAgentPublicKey, ensureAgentIdentity, getBoundMachineId, registerIdentifier } from '../server/machine/identity.ts';
import { runMachineMigrations } from '../server/machine/migrations.ts';

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-migration-pairing-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE devices (
      id TEXT PRIMARY KEY, data TEXT NOT NULL,
      password_enc TEXT NOT NULL DEFAULT '', totp_enc TEXT NOT NULL DEFAULT '',
      agent_token_hash TEXT NOT NULL DEFAULT '', is_real INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
  `);
  runMachineMigrations(db);
  return { db, dir };
}

test('legacy device without identity key backfills the public key onto the same machine', () => {
  const { db, dir } = freshDb();
  try {
    const legacyNodeId = 'm_' + '1'.repeat(32);
    db.prepare('INSERT INTO machines (id,name,identity_strength,created_ms,updated_ms) VALUES (?,?,?,?,?)')
      .run(legacyNodeId, 'old box', 'strong', 1, 1);
    db.prepare('INSERT INTO devices (id,data,machine_id,is_real) VALUES (?,?,?,1)')
      .run('legacy-device', JSON.stringify({ id: 'legacy-device', machineId: legacyNodeId }), legacyNodeId);
    backfillMachineBindings(db);
    registerIdentifier(db, legacyNodeId, {
      type: 'agent_node_id',
      value: legacyNodeId,
      strength: 'strong',
      source: 'local',
    });
    const nodeResult = ensureAgentIdentity(db, 'legacy-device', legacyNodeId);
    assert.equal(nodeResult.status, 'resolved');

    const fingerprint = 'a'.repeat(64);
    const pubResult = ensureAgentPublicKey(db, 'legacy-device', fingerprint);
    assert.equal(pubResult.status, 'resolved');
    assert.equal(getBoundMachineId(db, 'legacy-device'), legacyNodeId);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
