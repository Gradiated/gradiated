import {
  eventSchemas,
  type AnalyticsEvent,
  type AnonymousAnalyticsEvent,
  type AnonymousEventProperties,
  type EventProperties,
  type WorkspaceEvent,
} from "@gradiated/analytics";
import type { PostHogServer } from "@gradiated/analytics/server";
import type { SignupUser } from "@gradiated/control";

export const createApiAnalytics = (
  client: PostHogServer,
  resolveOrganization: (workspaceId: string) => Promise<string | undefined>,
  onError: () => void,
) => {
  const pending = new Set<Promise<void>>();
  const reportError = () => {
    try {
      onError();
    } catch {
      return;
    }
  };

  return {
    track: <Event extends AnalyticsEvent>(
      userId: string,
      event: Event,
      properties: EventProperties<Event>,
      person?: { email: string; name?: string | undefined },
    ) => {
      if (event === "workspace_created") {
        const parsed = eventSchemas.workspace_created.safeParse(properties);
        if (parsed.success)
          client.group(userId, "workspace", parsed.data.workspace_id, {
            organization_id: parsed.data.organization_id,
            is_default: parsed.data.is_default,
          });
      }
      if (event === "organization_created") {
        const parsed = eventSchemas.organization_created.safeParse(properties);
        if (parsed.success)
          client.group(userId, "organization", parsed.data.organization_id, {
            status: "active",
          });
      }

      if (!client.track(userId, event, properties, undefined, person))
        reportError();
    },
    deliver: async <Event extends AnalyticsEvent>(
      userId: string,
      event: Event,
      properties: EventProperties<Event>,
      person?: { email: string; name?: string | undefined },
    ): Promise<boolean> => {
      if (!client.enabled) return false;

      return client.deliver(userId, event, properties, undefined, person);
    },
    trackWorkspace: <Event extends WorkspaceEvent>(
      userId: string,
      event: Event,
      properties: Omit<EventProperties<Event>, "organization_id"> & {
        workspace_id: string;
      },
    ) => {
      if (!client.enabled) return;
      if (pending.size >= 1000) return reportError();

      const delivery = (async () => {
        try {
          const organizationId = await resolveOrganization(
            properties.workspace_id,
          );
          if (!organizationId) return reportError();

          client.track(userId, event, {
            ...properties,
            organization_id: organizationId,
          } as EventProperties<Event>);
        } catch {
          reportError();
        }
      })();
      pending.add(delivery);
      void delivery.finally(() => pending.delete(delivery));
    },
    trackAnonymous: <Event extends AnonymousAnalyticsEvent>(
      distinctId: string,
      event: Event,
      properties: AnonymousEventProperties<Event>,
      eventId?: string,
    ) => {
      if (!client.trackAnonymous(distinctId, event, properties, eventId))
        reportError();
    },
    flush: async () => {
      await Promise.all(pending);
      await client.flush();
    },
  };
};

export type ApiAnalytics = ReturnType<typeof createApiAnalytics>;

export const createSignupHandler =
  (
    ensureOrganization: (
      user: SignupUser,
    ) => Promise<{ id: string; defaultWorkspaceId: string }>,
    client: PostHogServer,
  ) =>
  async (user: SignupUser) => {
    const organization = await ensureOrganization(user);
    client.group(user.id, "organization", organization.id, {
      status: "active",
    });
    client.group(user.id, "workspace", organization.defaultWorkspaceId, {
      organization_id: organization.id,
      is_default: true,
    });
    client.track(
      user.id,
      "user_signed_up",
      {
        user_id: user.id,
        organization_id: organization.id,
        workspace_id: organization.defaultWorkspaceId,
      },
      user.id,
      { email: user.email },
    );
  };
