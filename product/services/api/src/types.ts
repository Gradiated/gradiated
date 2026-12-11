import type { HttpBindings } from "@hono/node-server";

import type {
  CatalogBillingService,
  IntegrationService,
  MemberService,
  OAuthDeviceService,
  OrganizationService,
  UsageService,
  TraceService,
  TrainingService,
  WaitlistService,
  WorkspaceApiKeyService,
  WorkspaceIntegrationService,
} from "@gradiated/control";

import type {
  LegacyTrainingTokenSubject,
  ServiceTokenSubject,
  TrainingToken,
} from "./auth/training-tokens.js";
import type { VerifyAccessToken } from "./auth/credentials.js";
import type {
  AccessTokenSubject,
  OAuthResources,
  SignedAccessToken,
} from "./auth/access-tokens.js";
import type { BillingPaymentsService } from "./billing/payments.js";
import type { ApiAnalytics } from "./analytics.js";

export interface SessionUser {
  id: string;
  // Set for a browser session; absent when a workspace credential authenticates the request.
  sessionId?: string;
  name: string;
  email: string;
  emailVerified: boolean;
  isStaff: boolean;
  impersonatedBy?: string | null;
  impersonationExpiresAt?: Date | null;
  image: string | null;
  createdAt: Date;
}

export interface ApiEnvironment {
  Bindings: Partial<HttpBindings>;
  Variables: {
    requestId: string;
    analytics?: ApiAnalytics;
    resolveUser: () => Promise<SessionUser | null>;
    sessionUser?: SessionUser;
    logResourceIds?: { workspace_id?: string; api_key_id?: string };
  };
}

export interface AuthService {
  githubAccessToken?(headers: Headers): Promise<string | null>;
  handler(request: Request): Promise<Response>;
  legacyTokenIssuance?: boolean;
  // The OAuth resources (token audiences) this API issues for.
  resources: OAuthResources;
  // Verifies a grada_ access token for one audience (docs/AUTH_TOKENS.md §4).
  verifyAccessToken: VerifyAccessToken;
  // A §4 access token for a signed-in member (the console's calls to grad).
  signAccessToken(subject: AccessTokenSubject): Promise<SignedAccessToken>;
  signLegacyTrainingToken?(
    subject: LegacyTrainingTokenSubject,
  ): Promise<TrainingToken>;
  // For the product's calls to grad's internal listener.
  signServiceToken(subject: ServiceTokenSubject): Promise<TrainingToken>;
  authorizationServerMetadata(request: Request): Promise<Response>;
  resolveSession(headers: Headers): Promise<SessionUser | null>;
}

export interface ApiServices {
  waitlist: Pick<WaitlistService, "join">;
  billingPayments: BillingPaymentsService;
  catalogBilling: Pick<
    CatalogBillingService,
    | "listModels"
    | "getBillingAccount"
    | "getManagedBillingAccount"
    | "listBalanceTransactions"
    | "updateAutoTopUp"
    | "topUpStatus"
  >;
  organizations: Pick<
    OrganizationService,
    | "listForUser"
    | "createForUser"
    | "updateForUser"
    | "updateByStaff"
    | "getOnboarding"
    | "recordOnboardingNda"
    | "submitOnboarding"
    | "claimOnboardingSubmission"
    | "releaseOnboardingSubmission"
    | "resetOnboardingSubmission"
    | "recordAction"
    | "recordActionForWorkspace"
  >;
  integrations: IntegrationService;
  members: MemberService;
  usage: UsageService;
  traces: TraceService;
  training: TrainingService;
  workspaces: WorkspaceApiKeyService;
  workspaceIntegrations: Omit<WorkspaceIntegrationService, "internal">;
  oauthDevice: OAuthDeviceService;
}
