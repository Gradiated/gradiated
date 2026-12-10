import { createHash } from "node:crypto";
import {
  anonymousEventSchemas,
  anonymousEventSources,
  createAnalytics,
  groupSchemas,
  prepareAnalyticsEvent,
  type AnalyticsEvent,
  type AnalyticsGroup,
  type AnonymousAnalyticsEvent,
  type AnonymousEventProperties,
  type EventProperties,
  type GroupProperties,
} from "./index.js";

const ANONYMOUS_EVENT_UUID_NAMESPACE = "6f3f6c2e-9b1c-4b7d-8f0e-2a7d1e4c9a11";

const deterministicAnonymousUuid = (
  source: string,
  distinctId: string,
  eventId: string,
): string => {
  const bytes = createHash("sha1")
    .update(
      `${ANONYMOUS_EVENT_UUID_NAMESPACE}:${source}:${distinctId}:${eventId}`,
    )
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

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

  const sendEvent = async (
    distinctId: string,
    event: string,
    properties: Record<string, unknown>,
    uuid: string,
    maxAttempts = 2,
  ): Promise<boolean> => {
    if (!key) return false;

    const timestamp = new Date().toISOString();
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

        if (response.ok) return true;

        if (response.status < 500 && response.status !== 429) break;
      } catch {
        if (attempt === maxAttempts - 1) break;
      }
    }
    reportError();
    return false;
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

    const delivery = sendEvent(
      distinctId,
      event,
      properties,
      uuid,
      maxAttempts,
    ).then(() => undefined);
    queue.add(delivery);
    void delivery.finally(() => queue.delete(delivery));
  };

  const enqueue = (
    distinctId: string,
    event: string,
    properties: Record<string, unknown>,
    uuid: string,
  ) => enqueueTo(pending, 1000, 2, distinctId, event, properties, uuid);

  const buildPayload = (
    payload: Record<string, unknown>,
    person?: { email: string; name?: string | undefined },
  ) => ({
    ...payload,
    ...(person
      ? {
          $set: {
            email: person.email,
            ...(person.name ? { name: person.name } : {}),
          },
        }
      : {}),
  });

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
          buildPayload(payload, person),
          eventId ?? crypto.randomUUID(),
        ),
      ).track(event, properties),
    deliver: async <Event extends AnalyticsEvent>(
      userId: string,
      event: Event,
      properties: EventProperties<Event>,
      eventId?: string,
      person?: { email: string; name?: string | undefined },
    ): Promise<boolean> => {
      if (!key) return false;

      const payload = prepareAnalyticsEvent("api", event, properties);

      if (!payload) {
        reportError();
        return false;
      }

      return sendEvent(
        userId,
        event,
        buildPayload(payload, person),
        eventId ?? crypto.randomUUID(),
      );
    },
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
      eventId?: string,
    ): boolean => {
      const parsed = anonymousEventSchemas[event].safeParse(properties);
      if (!parsed.success) return false;

      const source = anonymousEventSources[event];
      const uuid = eventId
        ? deterministicAnonymousUuid(source, distinctId, eventId)
        : crypto.randomUUID();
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
        uuid,
      );
      return true;
    },
    flush: async () => {
      await Promise.all([...pending, ...anonymousPending]);
    },
  };
};

export type PostHogServer = ReturnType<typeof createPostHogServer>;
