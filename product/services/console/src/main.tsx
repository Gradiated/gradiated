import { SessionSync } from "@/components/session-sync";
import { Toaster } from "@/components/ui/sonner";
import NiceModal from "@ebay/nice-modal-react";
import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { needsStaffSessionRecovery } from "@/api/client";
import { getCurrentUser } from "@/api/queries";
import { httpStatus, isClientError } from "@/lib/errors";
import { isGradKey } from "@/lib/grad/config";
import { loginSearchFor } from "@/lib/engineer-onboarding";
import { toastMutationError } from "@/lib/mutation-errors";
import { endSession } from "@/lib/session";
import { applyTheme } from "@/lib/theme";
import { router } from "@/router";

import "./styles.css";

const MAX_QUERY_RETRIES = 3;

const signIn = () =>
  endSession(queryClient, router, loginSearchFor(router.state.location));

const handleUnauthorized = (error: Error) => {
  if (needsStaffSessionRecovery(error)) {
    void getCurrentUser().catch((failure: unknown) => {
      if (httpStatus(failure) === 401) void signIn();
    });
  } else if (httpStatus(error) === 401) void signIn();
};

const queryFailed = (error: Error, { queryKey }: { queryKey: QueryKey }) => {
  const status = httpStatus(error);

  if (status === 401 && !isGradKey(queryKey)) {
    handleUnauthorized(error);
    return;
  }

  console.error("query_failed", String(queryKey[0]), status ?? error.name);
};

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: queryFailed }),
  mutationCache: new MutationCache({
    onError: (error, variables, context, mutation) => {
      if (!isGradKey(mutation.options.mutationKey)) handleUnauthorized(error);
      toastMutationError(error, variables, context, mutation);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) =>
        failureCount < MAX_QUERY_RETRIES && !isClientError(error),
    },
  },
});

applyTheme();

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("The console needs a #root element.");

const render = () =>
  createRoot(rootElement).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <SessionSync />
        <NiceModal.Provider>
          <RouterProvider router={router} />
          <Toaster />
        </NiceModal.Provider>
      </QueryClientProvider>
    </StrictMode>,
  );

if (import.meta.env.VITE_DEMO === "true")
  void import("@/demo/start")
    .then(({ startDemo }) => startDemo())
    // Without its state server the demo still renders, with no dummy data.
    .catch((error: unknown) => console.error("demo failed to start", error))
    .then(render);
else render();
