// Pure client-side credential checks. Bounds match Better Auth defaults
// (min 8, max 128) and the 128 cap in src/persistence/auth.ts.
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const EMAIL_MAX = 254;
export const PASSWORD_HELP = "Password must be 8 to 128 characters.";

export const CREDENTIAL_MESSAGES = {
  email: "Enter a valid email address.",
  passwordShort: "Password must be at least 8 characters.",
  passwordLong: "Password must be at most 128 characters.",
} as const;

export type CredentialsResult = { ok: true } | { ok: false; field: "email" | "password"; message: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateCredentials({ email, password }: { email: string; password: string }): CredentialsResult {
  if (typeof email !== "string" || email.length === 0 || email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) {
    return { ok: false, field: "email", message: CREDENTIAL_MESSAGES.email };
  }
  if (typeof password !== "string" || password.length < PASSWORD_MIN) {
    return { ok: false, field: "password", message: CREDENTIAL_MESSAGES.passwordShort };
  }
  if (password.length > PASSWORD_MAX) {
    return { ok: false, field: "password", message: CREDENTIAL_MESSAGES.passwordLong };
  }
  return { ok: true };
}

/** Fixed friendly text for any authentication failure. Never forwards provider text. */
export function friendlyAuthError(code: string): string {
  return code === "UNAVAILABLE"
    ? "Saving is unavailable right now. Try again later."
    : "Could not sign in. Check your email and password and try again.";
}
