import {
  anonymousEventSchemas,
  anonymousEventSources,
  createAnalytics,
  groupSchemas,
  type AnalyticsEvent,
  type AnalyticsGroup,
  type AnonymousAnalyticsEvent,
  type AnonymousEventProperties,
  type EventProperties,
  type GroupProperties,
} from "./index.js";

export const createPostHogServer = ({
  key,
  host = "https://us.i.posthog.com",
  fetch: send = globalThis.fetch,
  onError = () => undefined,
}: {
  key?: string | undefined;
  host?: string | undefined;
  fetch?: typeof globalThis.fetch;
  onError?: () => void;
}) => {
  const pending = new Set<Promise<void>>();
  const anonymousPending = new Set<Promise<void>>();
  const endpoint = new URL("/capture/", host).toString();
  const reportError = () => {
    try {
      onError();
    } catch {
      return;
    }
  };

  const enqueueTo = (
    queue: Set<Promise<void>>,
    maxPending: number,
    maxAttempts: number,
    distinctId: string,
    event: string,
    properties: Record<string, unknown>,
    uuid: string,
  ) => {
    if (!key) return;
    if (queue.size >= maxPending) {
      reportError();
      return;
    }

    const timestamp = new Date().toISOString();
    const delivery = (async () => {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const response = await send(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: key,
              event,
              distinct_id: distinctId,
              properties,
              uuid,
              timestamp,
            }),
            signal: AbortSignal.timeout(3000),
          });
          await response.body?.cancel();
          if (response.ok) return;
          if (response.status < 500 && response.status !== 429) break;
        } catch {
          if (attempt === maxAttempts - 1) break;
        }
      }
      reportError();
    })();
    queue.add(delivery);
    void delivery.finally(() => queue.delete(delivery));
  };

  const enqueue = (
    distinctId: string,
    event: string,
    properties: Record<string, unknown>,
    uuid: string,
  ) => enqueueTo(pending, 1000, 2, distinctId, event, properties, uuid);

  return {
    enabled: Boolean(key),
    track: <Event extends AnalyticsEvent>(
      userId: string,
      event: Event,
      properties: EventProperties<Event>,
      eventId?: string,
      person?: { email: string; name?: string | undefined },
    ) =>
      createAnalytics("api", (name, payload) =>
        enqueue(
          userId,
          name,
          {
            ...payload,
            ...(person
              ? {
                  $set: {
                    email: person.email,
                    ...(person.name ? { name: person.name } : {}),
                  },
                }
              : {}),
          },
          eventId ?? crypto.randomUUID(),
        ),
      ).track(event, properties),
    group: <Group extends AnalyticsGroup>(
      userId: string,
      type: Group,
      groupId: string,
      properties: GroupProperties<Group>,
    ) => {
      const parsed = groupSchemas[type].safeParse(properties);
      if (!parsed.success) return;

      enqueue(
        userId,
        "$groupidentify",
        {
          $group_type: type,
          $group_key: groupId,
          $group_set: parsed.data,
        },
        crypto.randomUUID(),
      );
    },
    trackAnonymous: <Event extends AnonymousAnalyticsEvent>(
      distinctId: string,
      event: Event,
      properties: AnonymousEventProperties<Event>,
    ): boolean => {
      const parsed = anonymousEventSchemas[event].safeParse(properties);
      if (!parsed.success) return false;

      const source = anonymousEventSources[event];
      enqueueTo(
        anonymousPending,
        250,
        1,
        `${source}:${distinctId}`,
        event,
        {
          ...parsed.data,
          schema_version: 1,
          source,
          $process_person_profile: false,
          $ip: null,
          $geoip_disable: true,
        },
        crypto.randomUUID(),
      );
      return true;
    },
    flush: async () => {
      await Promise.all([...pending, ...anonymousPending]);
    },
  };
};

export type PostHogServer = ReturnType<typeof createPostHogServer>;
