import type { MonitoringSnapshot } from '../../../web/ITNotifier.Web/src/types/monitoring';
type LokiReading = { checkedAt: string; observedAt: string; status: 'UP' | 'DOWN' | 'UNKNOWN' };
export function projectLoki(input: unknown, checkedAt: string | null, generatedAt: string): LokiReading | undefined;
export function projectSnapshot(input: unknown): MonitoringSnapshot & { lokiReadiness?: LokiReading };
export function readJson(response: Response, limit: number): Promise<unknown>;
