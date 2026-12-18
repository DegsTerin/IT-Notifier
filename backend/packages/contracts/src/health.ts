export const healthRoutes = Object.freeze({
  live: '/health/live',
  ready: '/health/ready',
} as const);

export type HealthRouteName = keyof typeof healthRoutes;
export type HealthRoute = (typeof healthRoutes)[HealthRouteName];
