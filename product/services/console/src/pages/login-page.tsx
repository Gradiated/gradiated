import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle, MailCheck } from "@/components/pixel-icons";
import { GitHubIcon, GoogleIcon } from "@/components/icons";
import { PixelArrow } from "@/onboarding/pixel-arrow";
import { useForm } from "react-hook-form";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";

import { previewInvitation } from "@/api/queries";
import { authClient } from "@/auth";
import { signInCallbacks } from "@/lib/engineer-onboarding";
import { releaseArrivalInk, takeWebsiteArrival } from "@/lib/website-arrival";
import { analytics } from "@/lib/analytics";
import { Stage } from "@/onboarding/stage";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  logSignInCallbackFailure,
  logSignInFailure,
} from "@/pages/sign-in-failure";

const LoginSchema = z.object({
  email: z.email("Enter a valid email address."),
});

type LoginValues = z.infer<typeof LoginSchema>;

const SOCIAL_PROVIDERS = [
  { provider: "google", label: "Google", Icon: GoogleIcon },
  { provider: "github", label: "GitHub", Icon: GitHubIcon },
] as const;

type SocialProvider = (typeof SOCIAL_PROVIDERS)[number]["provider"];

export const LoginPage = () => {
  const search = useSearch({ from: "/login" });
  const navigate = useNavigate();
  const [arrival] = useState(takeWebsiteArrival);

  /* The marker has done its job: a reload shouldn't replay the arrival. */
  useEffect(() => {
    if (!arrival) return;

    const url = new URL(window.location.href);
    url.searchParams.delete("from");
    void navigate({ href: `${url.pathname}${url.search}`, replace: true });
  }, [arrival, navigate]);

  /* The page's own colour takes over from the rail's once it has faded.
     Leaving the sign-in ends the arrival (main.tsx). */
  useEffect(() => {
    if (!arrival) return;

    const settled = window.setTimeout(releaseArrivalInk, 600);

    return () => window.clearTimeout(settled);
  }, [arrival]);

  /* Already signed in (from the website's Login, say): straight on to where
     a sign-in would have gone. */
  const session = authClient.useSession();
  const signedIn = Boolean(session.data?.user);
  useEffect(() => {
    if (!signedIn) return;

    const { callbackURL } = signInCallbacks(search, window.location.origin);
    const url = new URL(callbackURL);
    void navigate({ href: `${url.pathname}${url.search}`, replace: true });
  }, [signedIn, search, navigate]);
  const { invitation } = search;
  const preview = useQuery({
    queryKey: ["invitation", invitation],
    queryFn: () => previewInvitation(invitation ?? ""),
    enabled: invitation !== undefined,
    retry: false,
  });
  const invited = preview.data?.status === "pending" ? preview.data : null;
  const callbackError = new URLSearchParams(window.location.search).get(
    "error",
  );
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [socialPending, setSocialPending] = useState<SocialProvider | null>(
    null,
  );
  const form = useForm<LoginValues>({
    resolver: zodResolver(LoginSchema),
    defaultValues: { email: "" },
  });

  useEffect(() => {
    if (invited && !form.getValues("email"))
      form.setValue("email", invited.email);
  }, [invited, form]);

  useEffect(() => {
    if (callbackError) logSignInCallbackFailure(callbackError);
  }, [callbackError]);

  const submit = async (values: LoginValues) => {
    analytics.track("sign_in_started", { method: "magic_link" });
    const failed = () =>
      form.setError("root", {
        message: "We could not send the sign-in link. Try again.",
      });

    try {
      const result = await authClient.signIn.magicLink({
        email: values.email,
        ...signInCallbacks(search, window.location.origin),
      });
      if (result.error) {
        logSignInFailure("magic_link", result.error);
        return failed();
      }
    } catch (error) {
      logSignInFailure("magic_link", error);
      return failed();
    }

    analytics.track("sign_in_link_sent", { method: "magic_link" });
    setSentTo(values.email);
  };

  const signInWithSocial = async (provider: SocialProvider, label: string) => {
    const failed = () => {
      setSocialPending(null);
      form.setError("root", {
        message: `${label} sign-in could not start. Try again.`,
      });
    };

    analytics.track("sign_in_started", { method: provider });
    setSocialPending(provider);

    try {
      const result = await authClient.signIn.social({
        provider,
        ...signInCallbacks(search, window.location.origin),
      });
      if (result?.error) {
        logSignInFailure(provider, result.error);
        failed();
      }
    } catch (error) {
      logSignInFailure(provider, error);
      failed();
    }
  };

  return (
    <Stage arrival={arrival} stickers>
      <Card className="stage-card w-full max-w-sm overflow-hidden p-0">
        <CardContent className="p-0">
          <form className="p-6 md:p-9" onSubmit={form.handleSubmit(submit)}>
            <FieldGroup>
              <div className="flex flex-col items-center gap-2 text-center">
                <h1 className="text-2xl font-bold tracking-tight">
                  {invited
                    ? `Sign in to join ${invited.organization_name}`
                    : "Sign in"}
                </h1>
                <p className="text-sm text-muted-foreground">
                  {invited ? (
                    <>
                      {invited.invited_by_email} invited{" "}
                      <span className="font-medium text-foreground">
                        {invited.email}
                      </span>{" "}
                      to {invited.organization_name}.
                    </>
                  ) : (
                    "Create an account or continue to your workspace."
                  )}
                </p>
              </div>
              <div className="flex flex-col gap-3">
                {SOCIAL_PROVIDERS.map(({ provider, label, Icon }) => (
                  <Button
                    key={provider}
                    className="w-full"
                    disabled={
                      socialPending !== null || form.formState.isSubmitting
                    }
                    onClick={() => void signInWithSocial(provider, label)}
                    type="button"
                    variant="secondary"
                  >
                    {socialPending === provider ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <Icon className="size-4" />
                    )}
                    Continue with {label}
                    <PixelArrow />
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-muted-foreground">
                <div className="h-px flex-1 bg-border" />
                or
                <div className="h-px flex-1 bg-border" />
              </div>
              {sentTo ? (
                <div className="rounded-lg border bg-muted/50 p-4 text-center">
                  <MailCheck className="mx-auto mb-3 size-6" />
                  <p className="font-medium">Check your email</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    We sent a sign-in link to {sentTo}.
                  </p>
                  {import.meta.env.DEV ? (
                    <LocalSignInLink email={sentTo} />
                  ) : null}
                  <Button
                    className="mt-3"
                    onClick={() => setSentTo(null)}
                    type="button"
                    variant="ghost"
                  >
                    Use another email
                  </Button>
                </div>
              ) : (
                <>
                  <Field data-invalid={Boolean(form.formState.errors.email)}>
                    <FieldLabel htmlFor="email">Email</FieldLabel>
                    <Input
                      id="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@company.com"
                      {...form.register("email")}
                    />
                    {form.formState.errors.email ? (
                      <FieldError errors={[form.formState.errors.email]} />
                    ) : null}
                    <Button
                      className="w-full"
                      disabled={
                        form.formState.isSubmitting || socialPending !== null
                      }
                      type="submit"
                    >
                      {form.formState.isSubmitting ? (
                        <LoaderCircle className="size-4 animate-spin" />
                      ) : null}
                      Email me a sign-in link
                      <PixelArrow />
                    </Button>
                  </Field>
                </>
              )}
              {form.formState.errors.root?.message ? (
                <FieldError>{form.formState.errors.root.message}</FieldError>
              ) : null}
              {callbackError ? (
                <FieldError>Sign-in failed. Try again.</FieldError>
              ) : null}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </Stage>
  );
};

/* Local development only: the API in AUTH_TEST_MODE keeps sign-in links in a
   test mailbox instead of emailing them. Taking a link uses it up, so fetch it
   on request rather than on render. */
const LocalSignInLink = ({ email }: { email: string }) => {
  const [error, setError] = useState("");

  const open = async () => {
    setError("");
    const response = await fetch(
      `/api/auth/test/magic-link?email=${encodeURIComponent(email)}`,
    ).catch(() => null);
    const body = (await response?.json().catch(() => null)) as {
      url?: string;
    } | null;
    if (!body?.url)
      return setError(
        "No sign-in link found. The local API must run with AUTH_TEST_MODE=true.",
      );

    window.location.assign(body.url.replaceAll("&amp;", "&"));
  };

  return (
    <div className="mt-3 flex flex-col items-center gap-1">
      <Button type="button" variant="outline" onClick={() => void open()}>
        Open sign-in link (local only)
      </Button>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
};
