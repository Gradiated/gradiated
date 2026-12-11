export const STAFF_SESSION_RECOVERY_CODE = "STAFF_SESSION_RECOVERY_REQUIRED";

export class StaffSessionRecoveryRequired extends Error {}

// docs/AUTH_TOKENS.md §3: a gradr_ token presented as a bearer is refused before any lookup.
export class RefreshTokenAsBearer extends Error {}

export class SessionIdentityMismatch extends Error {}
