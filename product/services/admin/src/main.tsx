import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import {
  isSessionIdentityMismatch,
  needsStaffSessionRecovery,
} from "@/api/client";
import { getCurrentUser } from "@/api/queries";
import { Toaster } from "@/components/ui/sonner";
import { httpStatus, isClientError } from "@/lib/errors";
import { router } from "@/router";

import "./styles.css";

const MAX_QUERY_RETRIES = 3;

const signIn = () => {
  queryClient.clear();
  void router.navigate({ to: "/login", replace: true });
};

const handleAuthFailure = (error: unknown) => {
  if (isSessionIdentityMismatch(error)) {
    void queryClient.invalidateQueries({ queryKey: ["me"] });
    return;
  }

  if (needsStaffSessionRecovery(error)) {
    void getCurrentUser()
      .then(() => queryClient.invalidateQueries({ queryKey: ["me"] }))
      .catch((failure: unknown) => {
        if (httpStatus(failure) === 401) signIn();
      });
    return;
  }

  if (httpStatus(error) === 401) signIn();
};

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleAuthFailure }),
  mutationCache: new MutationCache({ onError: handleAuthFailure }),
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) =>
        failureCount < MAX_QUERY_RETRIES && !isClientError(error),
    },
  },
});

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("The admin portal needs a #root element.");

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
);
