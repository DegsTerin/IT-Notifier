export type LivenessResponse = Readonly<{ status: 'live' }>;
export type ReadinessResponse = Readonly<{ status: 'ready' | 'not-ready' }>;
