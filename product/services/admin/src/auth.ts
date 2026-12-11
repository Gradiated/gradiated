import { createAuthClient } from "better-auth/react";
import { magicLinkClient } from "better-auth/client/plugins";

import { adminConfig } from "@/config";

export const authClient = createAuthClient({
  baseURL: adminConfig.apiUrl || window.location.origin,
  plugins: [magicLinkClient()],
});
