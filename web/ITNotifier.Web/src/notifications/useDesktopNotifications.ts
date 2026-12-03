import { useEffect, useRef } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import type { IncidentEvent } from '../api/client';

export default function useDesktopNotifications(events: IncidentEvent[] | undefined) {
  const seenEventKeys = useRef<Set<string>>(new Set());
  const initialSnapshotReceived = useRef(false);

  useEffect(() => {
    if (!isTauri() || !events)
      return;

    if (!initialSnapshotReceived.current) {
      for (const event of events)
        seenEventKeys.current.add(event.eventKey);
      initialSnapshotReceived.current = true;
      return;
    }

    const newEvents = events.filter(event => !seenEventKeys.current.has(event.eventKey));
    for (const event of events)
      seenEventKeys.current.add(event.eventKey);

    if (seenEventKeys.current.size > 500)
      seenEventKeys.current = new Set(events.map(event => event.eventKey));

    if (newEvents.length === 0)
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
    }).catch(() => {
      // Native notification failures must not interrupt dashboard updates.
    });
  }, [events]);
}
