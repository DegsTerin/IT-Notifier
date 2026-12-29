import { randomUUID } from 'node:crypto';
import { sources } from '@it-notifier/contracts';
import type { IncidentWriter } from '@it-notifier/application';
import { openResourceWriter } from '@it-notifier/infrastructure';

export async function resourceCycle(writer: IncidentWriter) {
  if ((await writer.unresolved()).length) throw new Error('Independent reconciliation required.');
  const pending = await writer.nextPending();
  if (pending && pending.evaluation.leaseUntil > pending.now) return;
  const identity = {ownerId:randomUUID(),attemptId:randomUUID(),leaseMs:45000};
  const {attempt} = pending ? await writer.recover({...identity,evaluationId:pending.evaluation.evaluationId,
    previousGeneration:pending.evaluation.leaseGeneration}) :
    await writer.reserve({...identity,evaluationId:randomUUID(),deadlineMs:25000});
  if (!attempt) return;
  if (pending?.evaluation.status !== 'ready' && Date.now() < attempt.deadlineAt) {
    const remaining = sources.filter(id => !pending?.results.some(r => r.sourceId === id));
    const results = await Promise.allSettled(remaining.map(async id => {
      const terminal = await writer.collect(attempt,id);
      if (Date.now() < attempt.deadlineAt) await writer.record(terminal);
    }));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
  const ready = await writer.prepare(attempt);
  if (ready.status !== 'ready' || !ready.contentFingerprint) return;
  const snapshot = await writer.inspect(attempt.evaluationId);
  if (!snapshot) throw new Error('Missing evaluation.');
  return writer.finalise(attempt,snapshot.stateVersion,ready.contentFingerprint);
}

async function main() {
  const {writer,close} = await openResourceWriter(process.env);
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    void close();
  };
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
  async function run() {
    try {
      const evaluation = await resourceCycle(writer);
      if (evaluation) console.info('resources.committed',evaluation.evaluationSequence);
    } catch {
      if (!stopping) console.error('resources.cycle_failed');
    }
    if (!stopping) timer = setTimeout(run,30000);
  }
  await run();
}
if (import.meta.main) await main().catch(() => { console.error('resources.start_failed'); process.exitCode=1; });
