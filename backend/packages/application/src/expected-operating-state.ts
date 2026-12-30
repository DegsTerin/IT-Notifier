import type { Environment } from '@it-notifier/contracts';
import { n03Check, n03Inventory } from './n03-inventory.js';

export type ExpectedOperatingState = 'EXPECTED_RUNNING' | 'INTENTIONALLY_OFF' | 'MAINTENANCE';
export interface MaintenanceWindow {
  readonly state: 'MAINTENANCE';
  readonly from: number;
  readonly until: number;
}
export type OperatingStateAssignment = (
  | { readonly environment: Environment; readonly key?: never }
  | { readonly key: string; readonly environment?: never }
) & (MaintenanceWindow | { readonly state: 'INTENTIONALLY_OFF'; readonly from: number; readonly until: number | null });

export interface OperatingSchedule {
  readonly assignments?: readonly OperatingStateAssignment[];
  // Only an explicit, effective return can end the initial Hyper-V suspension.
  readonly hyperVResumeAt?: number;
}
export type ResumptionBoundary =
  | { readonly state: 'EXPECTED_RUNNING'; readonly resumeAt: number | null }
  | { readonly state: 'INTENTIONALLY_OFF' | 'MAINTENANCE'; readonly resumeAt: null };

export type TransitionEligibility = 'SUSPENDED' | 'INITIAL_BASELINE' | 'RESUMING' | 'ESTABLISHED';

function instant(t: number) {
  if (!Number.isSafeInteger(t) || t < 0) throw new Error('Invalid operating state time.');
}

export function operatingState(key: string, at: number, schedule: OperatingSchedule = {}): ResumptionBoundary {
  const check = n03Check(key);
  instant(at);
  if (schedule.hyperVResumeAt !== undefined) instant(schedule.hyperVResumeAt);
  let off = false;
  let maintenance = false;
  let resumeAt: number | null = null;
  if (check.environment === 'ubuntu-hyperv') {
    if (schedule.hyperVResumeAt === undefined || at < schedule.hyperVResumeAt) off = true;
    else resumeAt = schedule.hyperVResumeAt;
  }
  for (const entry of schedule.assignments ?? []) {
    instant(entry.from);
    if (entry.until !== null) instant(entry.until);
    if ((entry.state !== 'INTENTIONALLY_OFF' && entry.state !== 'MAINTENANCE') ||
        (entry.until === null ? entry.state !== 'INTENTIONALLY_OFF' : entry.until <= entry.from) ||
        ('key' in entry) === ('environment' in entry) ||
        !n03Inventory.catalogue.some(d => 'key' in entry ? d.key === entry.key : d.environment === entry.environment)) {
      throw new Error('Invalid operating state assignment.');
    }
    if (entry.from > at || ('key' in entry ? key !== entry.key : check.environment !== entry.environment)) continue;
    if (entry.until !== null && entry.until <= at) resumeAt = Math.max(resumeAt ?? 0, entry.until);
    else if (entry.state === 'INTENTIONALLY_OFF') off = true;
    else maintenance = true;
  }
  if (off || maintenance) return { state: off ? 'INTENTIONALLY_OFF' : 'MAINTENANCE', resumeAt: null };
  return { state: 'EXPECTED_RUNNING', resumeAt };
}

export function transitionEligibility(boundary: ResumptionBoundary, hasBaseline: boolean): TransitionEligibility {
  if (boundary.state !== 'EXPECTED_RUNNING') return 'SUSPENDED';
  if (hasBaseline) return 'ESTABLISHED';
  return boundary.resumeAt === null ? 'INITIAL_BASELINE' : 'RESUMING';
}
