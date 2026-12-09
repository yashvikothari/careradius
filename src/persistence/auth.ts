// Lazy-only module: must not be imported from the guest path.
import { fail, getBackend, succeed, type PersistenceResult } from "./backend";

export interface AuthUserInfo {
  id: string;
  email: string | null;
}

export interface Credentials {
  email: string;
  password: string;
}

function validCredentials(c: Credentials): boolean {
  return (
    typeof c.email === "string" &&
    c.email.length > 0 &&
    c.email.length <= 254 &&
    typeof c.password === "string" &&
    c.password.length > 0 &&
    c.password.length <= 128
  );
}

function toUser(u: { id?: unknown; email?: unknown } | null | undefined): AuthUserInfo | null {
  if (!u || typeof u.id !== "string") return null;
  return { id: u.id, email: typeof u.email === "string" ? u.email : null };
}

export async function signUp(c: Credentials): Promise<PersistenceResult<AuthUserInfo | null>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");
  if (!validCredentials(c)) return fail("AUTH_FAILED");
  try {
    const { data, error } = await backend.auth.signUp.email({ email: c.email, password: c.password });
    if (error) return fail("AUTH_FAILED");
    return succeed(toUser(data?.user));
  } catch {
    return fail("UNAVAILABLE");
  }
}

export async function signIn(c: Credentials): Promise<PersistenceResult<AuthUserInfo | null>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");
  if (!validCredentials(c)) return fail("AUTH_FAILED");
  try {
    const { data, error } = await backend.auth.signIn.email({ email: c.email, password: c.password });
    if (error) return fail("AUTH_FAILED");
    const user = (data as { user?: { id?: unknown; email?: unknown } | null } | null)?.user;
    return succeed(toUser(user));
  } catch {
    return fail("UNAVAILABLE");
  }
}

export async function signOut(): Promise<PersistenceResult<null>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");
  try {
    const { error } = await backend.auth.signOut();
    return error ? fail("UNAVAILABLE") : succeed(null);
  } catch {
    return fail("UNAVAILABLE");
  }
}

/** Reads the current session on demand (never called at page load). */
export async function getSession(): Promise<PersistenceResult<AuthUserInfo | null>> {
  const backend = getBackend();
  if (!backend) return fail("UNAVAILABLE");
  try {
    const { data, error } = await backend.auth.getSession();
    if (error) return fail("UNAVAILABLE");
    return succeed(toUser(data?.session?.user));
  } catch {
    return fail("UNAVAILABLE");
  }
}
