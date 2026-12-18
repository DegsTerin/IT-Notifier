export const targetStatuses = Object.freeze([
  'UP',
  'DEGRADED',
  'DOWN',
  'UNKNOWN',
] as const);

export type TargetStatus = (typeof targetStatuses)[number];
