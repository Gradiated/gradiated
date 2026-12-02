import { authClient } from "@/auth";
import {
  GITHUB_RETURN_PATH,
  githubInstallUrl,
} from "@/lib/engineer-onboarding";

export const startGithubInstall = async (): Promise<string> => {
  const returnUrl = new URL(
    GITHUB_RETURN_PATH,
    window.location.origin,
  ).toString();
  const result = await authClient.linkSocial({
    provider: "github",
    callbackURL: returnUrl,
    errorCallbackURL: returnUrl,
    disableRedirect: true,
  });
  if (result.error || !result.data?.url)
    throw new Error(
      result.error?.message ?? "Could not start the GitHub installation.",
    );

  return githubInstallUrl(result.data.url);
};
