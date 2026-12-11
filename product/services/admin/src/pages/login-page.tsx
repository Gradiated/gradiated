import { LoaderCircle } from "lucide-react";
import { useState, type FormEvent } from "react";

import { authClient } from "@/auth";
import { GoogleIcon } from "@/components/icons";
import { Logo } from "@/components/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const callbackOrigin = () =>
  import.meta.env.DEV && window.location.hostname === "127.0.0.1"
    ? `${window.location.protocol}//localhost${window.location.port ? `:${window.location.port}` : ""}`
    : window.location.origin;

export const LoginPage = () => {
  const callbackError = new URLSearchParams(window.location.search).get(
    "error",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signInWithGoogle = async () => {
    setPending(true);
    setError(null);

    try {
      const origin = callbackOrigin();
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: `${origin}/`,
        errorCallbackURL: `${origin}/login`,
      });

      if (result?.error) {
        setPending(false);
        setError("Google sign-in could not start. Try again.");
      }
    } catch {
      setPending(false);
      setError("Google sign-in could not start. Try again.");
    }
  };

  return (
    <main className="grid min-h-svh place-items-center bg-background p-6">
      <Card className="w-full max-w-sm">
        <CardContent className="space-y-6 p-6 md:p-8">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex items-center gap-2.5">
              <Logo className="size-6" />
              <span className="text-lg font-semibold">Gradiated</span>
              <Badge variant="secondary">Admin</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              Sign in with your Gradiated Google account to manage customer
              organizations.
            </p>
          </div>

          <Button
            type="button"
            className="w-full"
            disabled={pending}
            onClick={() => void signInWithGoogle()}
          >
            {pending ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <GoogleIcon className="size-4" />
            )}
            Continue with Google
          </Button>

          {error ? <FieldError>{error}</FieldError> : null}
          {callbackError ? (
            <FieldError>Sign-in failed. Try again.</FieldError>
          ) : null}

          {import.meta.env.DEV ? <LocalDevSignIn /> : null}
        </CardContent>
      </Card>
    </main>
  );
};

const LocalDevSignIn = () => {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;

    setPending(true);
    setError(null);

    try {
      const origin = callbackOrigin();
      const result = await authClient.signIn.magicLink({
        email: trimmed,
        callbackURL: `${origin}/`,
      });
      if (result.error) {
        setError("Could not start local magic-link sign-in.");
        return;
      }

      const response = await fetch(
        `/api/auth/test/magic-link?email=${encodeURIComponent(trimmed)}`,
      );
      const body = (await response.json().catch(() => null)) as {
        url?: string;
      } | null;
      if (!body?.url) {
        setError("Local API must run with AUTH_TEST_MODE=true.");
        return;
      }

      window.location.assign(body.url.replaceAll("&amp;", "&"));
    } catch {
      setError("Could not complete local sign-in.");
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="space-y-3 border-t pt-5"
    >
      <Field>
        <FieldLabel htmlFor="dev-email">Local dev sign-in</FieldLabel>
        <Input
          id="dev-email"
          type="email"
          placeholder="staff@gradiated.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          disabled={pending}
        />
      </Field>
      <Button
        type="submit"
        variant="outline"
        className="w-full"
        disabled={pending || !email.trim()}
      >
        {pending ? <LoaderCircle className="size-4 animate-spin" /> : null}
        Sign in locally (AUTH_TEST_MODE)
      </Button>
      {error ? <FieldError>{error}</FieldError> : null}
    </form>
  );
};
