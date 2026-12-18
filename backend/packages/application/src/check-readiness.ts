export type ReadinessProbe = () => Promise<boolean>;
export type ReadinessResult = 'ready' | 'not-ready' | 'probe-error';

export async function checkReadiness(probe: ReadinessProbe): Promise<ReadinessResult> {
  try {
    const result = await probe();
    if (result === true) return 'ready';
    if (result === false) return 'not-ready';
    return 'probe-error';
  } catch {
    return 'probe-error';
  }
}
