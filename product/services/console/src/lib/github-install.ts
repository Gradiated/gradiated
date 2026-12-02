import { authClient } from "@/auth";
import {
  GITHUB_RETURN_PATH,
  githubInstallUrl,
} from "@/lib/engineer-onboarding";

/**
 * The GitHub app's install URL for the signed-in user: GitHub returns to
 * Better Auth's callback, which links the user's GitHub account so the API
 * can verify the installation.
 */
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
