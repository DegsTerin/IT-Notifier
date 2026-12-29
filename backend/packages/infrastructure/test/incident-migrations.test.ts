import { signatures } from '../src/incident-transaction.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { incidentInventory } from '@it-notifier/application';

const read = (name: string) => readFileSync(new URL('../../../migrations/' + name, import.meta.url), 'utf8');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const lifecycle = read('007_incident_lifecycle.sql');
const outbox = read('008_notification_outbox.sql');
const privileges = read('009_incident_privileges.sql');
const functions = privileges.split('CREATE FUNCTION :"namespace".').slice(1);
function body(name: string) {
  const fragment = functions.find(f => f.startsWith('incident_' + name + '('));
  expect(fragment).toBeDefined();
  return fragment!.split('$fn$')[1]!;
}

it('verifies the twelve ordered migration digests and the exact inventory pin', () => {
  const lines = read('SHA256SUMS').trimEnd().split('\n');
  expect(lines).toHaveLength(12);
  lines.forEach((line, index) => {
    const [hash, file] = line.split('  ');
    expect(file).toMatch(new RegExp('^' + String(index + 1).padStart(3,'0') + '_'));
    expect(sha(read(file!))).toBe(hash);
  });
  expect(body('inventory')).toContain(sha(JSON.stringify(incidentInventory)));
});

it.each([lifecycle, outbox, privileges])('isolates DDL and denies broad access (%#)', sql => {
  expect(sql.startsWith('\\set ON_ERROR_STOP on\nBEGIN;\nSET LOCAL search_path = pg_catalog;')).toBe(true);
  expect(sql.trimEnd().endsWith('COMMIT;')).toBe(true);
  expect(sql).toContain('FROM PUBLIC, it_notifier_api, it_notifier_worker');
  expect(sql).toContain('r.rolname = current_user AND NOT r.rolsuper');
  expect(sql).toContain("a.privilege_type = 'CREATE'");
  expect(sql.replace(/--.*$/gm, '')).not.toMatch(/\b(GRANT|EXECUTE|DROP|TRUNCATE|SKIP LOCKED|schema_migrations)\b|CREATE (ROLE|DATABASE|SCHEMA)/i);
  expect(sql.match(/\(/g)?.length).toEqual(sql.match(/\)/g)?.length);
});

it('fixes function search paths, argument types and exact revocations in the creation transaction', () => {
  expect(functions).toHaveLength(24);
  for (const f of functions) {
    const [,name,args] = /^(incident_\w+)\(([^)]*)\)/.exec(f)!;
    const types = args ? args.split(',').map(param => param.trim().split(' ')[1]) : [];
    expect(privileges).toContain('REVOKE ALL ON FUNCTION :"namespace".'+name+'('+types.join(',')+
      ') FROM PUBLIC, it_notifier_api, it_notifier_worker;');
    expect(f).toContain('SET search_path = pg_catalog, :"namespace", pg_temp AS $fn$');
    expect(f.match(/\$fn\$/g)).toHaveLength(2);
    const method = name!.slice(9);
    if (Object.hasOwn(signatures,method)) {
      expect(f).toContain('SECURITY DEFINER');
      expect(body(method)).toContain('PERFORM incident_lock(');
      expect(types).toEqual(['text','bigint','uuid','text',...signatures[method as keyof typeof signatures]]);
    } else expect(f).not.toContain('SECURITY DEFINER');
  }
});

it('locks the matching epoch before the scope and serialises revocation', () => {
  expect(body('lock')).toMatch(/generation=p_gen AND approved[\s\S]*actor=session_user[\s\S]*FOR SHARE[\s\S]*incident_scopes.*FOR UPDATE/);
  expect(body('set_epoch')).toMatch(/generation=p_expected[\s\S]+FOR UPDATE[\s\S]+generation=generation\+1/);
  expect(body('set_epoch')).not.toContain("p_target='incident-authorization-admin'");
});

it('requires a live fence and prevents late evidence, gaps and blind takeovers', () => {
  expect(body('recover')).toContain('lease_generation=lease_generation+1');
  expect(body('recover')).toContain('lease_until<=t OR authorization_generation<p_gen');
  expect(body('recover')).not.toMatch(/deadline_at=|evaluated_at=|last_sequence=/);
  for (const name of ['observe','prepare','apply']) expect(body(name)).toContain('incident_fence(');
  expect(body('fence')).toContain('attempt_id=p_attempt AND owner_id=p_owner AND lease_generation=p_lease');
  expect(body('observe')).toContain('least(e.deadline_at,e.lease_until)');
  expect(body('apply')).toContain("status IN ('abandoned','rejected')");
  expect(body('apply')).toContain('incident_validate(e,s.current_state,p_state,p_history,p_events)');
  expect(body('validate')).toContain('history IS DISTINCT FROM changes OR notifications IS DISTINCT FROM events');
  expect(privileges).not.toMatch(/sha256.*::text/);
});

it('links every non-silent change in both directions and permits exactly six notification types', () => {
  expect(outbox).toContain('PRIMARY KEY (scope_id, event_id)');
  expect(outbox).toContain('UNIQUE (scope_id, evaluation_sequence, event_ordinal)');
  expect(outbox.match(/FOREIGN KEY \(scope_id, evaluation_sequence, event_id\)/g)).toHaveLength(2);
  expect(outbox).toContain('DEFERRABLE INITIALLY DEFERRED');
  expect(outbox.match(/'(?:incident|source)\.[a-z]+'/g)).toEqual([
    "'incident.warning'", "'incident.critical'", "'incident.escalated'", "'incident.resolved'",
    "'source.unavailable'", "'source.recovered'",
  ]);
  expect(body('apply')).toMatch(/INSERT INTO incident_history[\s\S]+INSERT INTO notification_outbox[\s\S]+status='committed'/);
  expect(body('apply')).not.toContain('ON CONFLICT');
});

it('audits abandonment by operation and actor without rewriting state or emitting events', () => {
  expect(lifecycle).toContain('PRIMARY KEY (scope_id, operation_id)');
  expect(body('abandon')).toContain('Conflicting operation');
  expect(body('abandon')).toContain('p_op,p_id,session_user');
  expect(body('abandon')).toContain("status IN ('collecting','incomplete')");
  expect(body('abandon')).not.toMatch(/incident_operations|UPDATE incident_scopes|last_sequence|evaluation_cursor|current_state|notification_outbox|incident_history/);
});

it.each(['materialise','set_epoch','reserve','recover','observe','prepare','apply','abandon'])(
  'requires a matching intent before the first business mutation in %s',name=>{
    expect(body(name)).toMatch(/PERFORM incident_lock\([\s\S]*PERFORM incident_require_intent\([\s\S]*(?:INSERT INTO|UPDATE )/);
    expect(body(name).split('PERFORM incident_require_intent')[0]).not.toMatch(/INSERT INTO|UPDATE |DELETE FROM/);
  });

it('guards both sides of an abandonment conflict under scoped locks',()=>{
  expect(lifecycle).toContain('CREATE TABLE :"namespace".incident_intents');
  expect(lifecycle).toContain("CHECK ((resolution='pending') = (settled_at IS NULL))");
  expect(body('intend')).toContain("evaluation_id=eid AND (p_cap='incident-abandon' OR capability='incident-abandon')");
  expect(body('target')).toContain('incident_evaluations WHERE scope_id=p_scope AND evaluation_id=eid FOR UPDATE');
  expect(body('require_intent')).toMatch(/incident_target[\s\S]*resolution='pending'[\s\S]*ORDER BY capability,operation_id FOR UPDATE/);
  expect(body('require_intent')).toContain("i.resolution NOT IN ('pending','confirmed')");
  expect(body('require_intent')).toContain('Missing receipt');
});

it('fences absent operations and compares business receipts before closing an intent',()=>{
  const sql = body('reconcile');
  expect(sql).toMatch(/incident_lock[\s\S]*p_witness IS NULL THEN RETURN .*unknown[\s\S]*INSERT INTO incident_intents/);
  expect(sql).toMatch(/FOR UPDATE[\s\S]*i.context_id=p_context[\s\S]*FROM incident_abandonments[\s\S]*FROM incident_operations[\s\S]*UPDATE incident_intents/);
  expect(sql).toContain('op.actor<>i.actor OR op.generation<>i.generation');
  expect(sql).toContain('a.authorization_generation<>i.generation');
  expect(sql).toContain("outcome := 'superseded'");
  expect(body('unresolved')).toContain("capability=p_cap AND resolution='pending'");
});

it('binds unique request and response identities outside the canonical content',()=>{
  expect(lifecycle).toContain('UNIQUE (scope_id, request_id)');
  expect(lifecycle).toContain('UNIQUE (scope_id, response_id)');
  expect(lifecycle).toContain('CHECK ((request_id IS NULL) = (response_id IS NULL))');
  expect(body('observe')).toContain('p_lease,p_request_id,p_canonical,p_fingerprint');
  expect(body('content')).not.toMatch(/request_id|response_id/);
});

it('rechecks materialised inventory bytes and document on reuse',()=>{
  expect(body('materialise')).toMatch(/ON CONFLICT DO NOTHING[\s\S]*incident_inventory\(p_version\)[\s\S]*canonical=p_canonical/);
  expect(body('inventory')).toContain("sha256(convert_to(i.canonical,'UTF8'))");
  expect(body('inventory')).toContain('i.inventory <> i.canonical::jsonb');
  expect(lifecycle).toContain('CHECK (canonical::jsonb = inventory AND');
});
