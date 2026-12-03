import { useEffect, useRef } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import {
  getPushNotificationPreferences,
  isMonitoringApiConfigured,
  type IncidentEvent,
  type PushNotificationPreferences,
  type SourceHealthEvent,
} from '../api/client';

const defaultPreferences: PushNotificationPreferences = {
  criticalEnabled: true,
  warningEnabled: true,
  informationEnabled: true,
  incidentRecoveryEnabled: true,
  sourceHealthEnabled: true,
};

function readCachedPreferences(): PushNotificationPreferences {
  try {
    const value = window.localStorage.getItem('itnotifier.notificationPreferences');
    if (!value)
      return defaultPreferences;
    const parsed = JSON.parse(value) as Partial<PushNotificationPreferences>;
    if (typeof parsed.criticalEnabled !== 'boolean' ||
        typeof parsed.warningEnabled !== 'boolean' ||
        typeof parsed.informationEnabled !== 'boolean' ||
        typeof parsed.incidentRecoveryEnabled !== 'boolean' ||
        typeof parsed.sourceHealthEnabled !== 'boolean')
      return defaultPreferences;
    return parsed as PushNotificationPreferences;
  } catch {
    return defaultPreferences;
  }
}

export default function useDesktopNotifications(
  events: IncidentEvent[] | undefined,
  sourceEvents: SourceHealthEvent[] | undefined,
) {
  const seenEventKeys = useRef<Set<string>>(new Set());
  const initialSnapshotReceived = useRef(false);
  const preferences = useRef<PushNotificationPreferences>(readCachedPreferences());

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
      if (isMonitoringApiConfigured) {
        void getPushNotificationPreferences().then(value => {
          preferences.current = value;
          window.localStorage.setItem('itnotifier.notificationPreferences', JSON.stringify(value));
        }).catch(() => {
          // Keep cached preferences if the API is unavailable.
        });
      }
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

    const preferencePromise = isMonitoringApiConfigured
      ? getPushNotificationPreferences().then(value => {
          preferences.current = value;
          try {
            window.localStorage.setItem('itnotifier.notificationPreferences', JSON.stringify(value));
          } catch {
            // Keep the in-memory preferences when local storage is unavailable.
          }
          return value;
        }).catch(() => {
          preferences.current = readCachedPreferences();
          return preferences.current;
        })
      : Promise.resolve(preferences.current);

    void Promise.all([
      import('@tauri-apps/plugin-notification'),
      preferencePromise,
    ]).then(async ([notifications, savedPreferences]) => {
      preferences.current = savedPreferences;
      if (!await notifications.isPermissionGranted())
        return;

      const isSeverityEnabled = (severity: string) => {
        switch (severity) {
          case 'Critical': return preferences.current.criticalEnabled;
          case 'Warning': return preferences.current.warningEnabled;
          case 'Information': return preferences.current.informationEnabled;
          default: return true;
        }
      };

      for (const event of newEvents) {
        if (!isSeverityEnabled(event.severity) ||
            (event.transition === 'Resolved' && !preferences.current.incidentRecoveryEnabled))
          continue;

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
        if (!preferences.current.sourceHealthEnabled || !isSeverityEnabled(event.severity))
          continue;
        const action = event.transition === 'Recovered' ? 'recovered' : 'unavailable';
        notifications.sendNotification({
          title: `${event.severity} source ${action}: ${event.source}`,
          body: event.message,
        });
      }
    }).catch(() => {
      // Native notification failures must not interrupt dashboard updates.
    });
  }, [events, sourceEvents]);
}
