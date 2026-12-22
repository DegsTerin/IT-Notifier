import type { repository } from './monitoring-store.js';

export interface Database {
  probe(): Promise<boolean>;
  readonly monitoring?: ReturnType<typeof repository>['monitoring'];
  readonly snapshot?: ReturnType<typeof repository>['snapshot'];
  close(): Promise<void>;
  forceClose(): void;
}
