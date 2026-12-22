export const signalLifetime = 75_000;
export const workerLifetime = 45_000;

export function fresh(timestamp: string | null, now: number, lifetime: number): boolean {
  if (!timestamp) return false;
  const age = now - Date.parse(timestamp);
  return age >= 0 && age < lifetime;
}
