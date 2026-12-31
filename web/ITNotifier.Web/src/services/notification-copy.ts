import type { Subject } from './notification-icons';
import type { patterns } from './alert-audio';

export type Category = keyof typeof patterns;
// Keep the worker's closed vocabulary in sync via the cross-channel test.
export const notices: Record<Category, readonly [string,string]> = {
  'incident.warning': ['Warning','A monitored resource requires attention.'],
  'incident.critical': ['Critical alert','A monitored resource requires urgent attention.'],
  'incident.escalated': ['Critical alert','An incident has escalated.'],
  'incident.resolved': ['Recovery','A previously reported incident has been resolved.'],
  'source.unavailable': ['Monitoring warning','A monitoring source is unavailable.'],
  'source.recovered': ['Recovery','A monitoring source is available again.'],
};
export const categories = Object.keys(notices) as Category[];
export const priority: Category[] = [
  'incident.escalated','incident.critical','source.unavailable','incident.warning','incident.resolved','source.recovered',
];

export function notificationCopy(type: Category, subject?: Subject) {
  if (subject) {
    const actions = {
      'incident.warning': ['Warning',subject.resource ? 'Usage is above the warning threshold.' : 'Service is degraded.'],
      'incident.critical': ['Critical',subject.resource ? 'Usage is above the critical threshold.' : 'Service is unavailable.'],
      'incident.escalated': ['Critical','The incident has escalated to critical.'],
      'incident.resolved': ['Recovery',subject.resource ? 'Usage is back within limits.' : 'Service is available again.'],
      'source.unavailable': ['Warning','Monitoring source is unavailable.'],
      'source.recovered': ['Recovery','Monitoring source is available again.'],
    };
    const [label,body] = actions[type];
    return {title:subject.label+' — '+label,body};
  }
  const [label,body] = notices[type];
  return {title:'IT-Notifier — '+label,body};
}
