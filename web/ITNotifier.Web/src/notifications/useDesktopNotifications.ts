import { useEffect, useRef } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import type { IncidentEvent, SourceHealthEvent } from '../api/client';

export default function useDesktopNotifications(
  events: IncidentEvent[] | undefined,
  sourceEvents: SourceHealthEvent[] | undefined,
) {
  const seenEventKeys = useRef<Set<string>>(new Set());
  const initialSnapshotReceived = useRef(false);

  useEffect(() => {
    if (!isTauri() || (!events && !sourceEvents))
      return;

    const incidentEvents = events ?? [];
    const healthEvents = sourceEvents ?? [];

    if (!initialSnapshotReceived.current) {
      for (const event of incidentEvents)
        seenEventKeys.current.add(`incident:${event.eventKey}`);
      for (const event of healthEvents)
        seenEventKeys.current.add(`source:${event.eventKey}`);
      initialSnapshotReceived.current = true;
      return;
    }

    const newEvents = incidentEvents.filter(event => !seenEventKeys.current.has(`incident:${event.eventKey}`));
    const newSourceEvents = healthEvents.filter(event => !seenEventKeys.current.has(`source:${event.eventKey}`));

    for (const event of incidentEvents)
      seenEventKeys.current.add(`incident:${event.eventKey}`);
    for (const event of healthEvents)
      seenEventKeys.current.add(`source:${event.eventKey}`);

    if (seenEventKeys.current.size > 500) {
      seenEventKeys.current = new Set([
        ...incidentEvents.map(event => `incident:${event.eventKey}`),
        ...healthEvents.map(event => `source:${event.eventKey}`),
      ]);
    }

    if (newEvents.length === 0 && newSourceEvents.length === 0)
      return;

    void import('@tauri-apps/plugin-notification').then(async notifications => {
      if (!await notifications.isPermissionGranted())
        return;

      for (const event of newEvents) {
        const action = event.transition === 'Resolved'
          ? 'recovered'
          : event.transition === 'Escalated'
            ? 'escalated'
            : 'firing';
        const body = [event.host, event.summary]
          .filter(value => Boolean(value?.trim()))
          .join(': ');

        notifications.sendNotification({
          title: `${event.severity} alert ${action}: ${event.title}`,
          body: body || 'An infrastructure monitoring event was recorded.',
        });
      }

      for (const event of newSourceEvents) {
        const action = event.transition === 'Recovered' ? 'recovered' : 'unavailable';
        notifications.sendNotification({
          title: `${event.severity} source ${action}: ${event.source}`,
          body: event.message,
        });
      }
    }).catch(() => {
      // Native notification failures must not interrupt dashboard updates.
    });
  }, [events]);
}
