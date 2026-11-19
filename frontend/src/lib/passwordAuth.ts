/**
 * Email-and-password sign-in for Emerald's own screens, talking to Cognito
 * through AWS Amplify Auth. Amplify performs SRP (the password itself is never
 * sent), handles MFA challenges, and its state is kept in memory only. When a
 * sign-in completes, the tokens move to auth.ts, which owns the session.
 *
 * Callers validate input first (authValidation.ts); this module assumes clean
 * values and turns Amplify's next steps into a small set of screens.
 */
import { storeApiSession } from "./auth";

export type AuthStep =
  | { kind: "done" }
  | { kind: "totp" }
  | { kind: "totpSetup"; secret: string; uri: string }
  | { kind: "confirmSignUp"; destination: string | null }
  | { kind: "newPassword" }
  | { kind: "resetRequired" }
  /** Account confirmed, but the person needs to sign in to continue. */
  | { kind: "signInNeeded" }
  /** No passkey is registered for this account, so Face ID isn't available. */
  | { kind: "passkeyUnavailable" };

type AmplifyAuth = typeof import("aws-amplify/auth");

/** Amplify keeps sign-in state here, never in browser storage. */
class MemoryStorage {
  private items = new Map<string, string>();
  async setItem(key: string, value: string) { this.items.set(key, value); }
  async getItem(key: string) { return this.items.get(key) ?? null; }
  async removeItem(key: string) { this.items.delete(key); }
  async clear() { this.items.clear(); }
  refreshToken(): string | null {
    for (const [key, value] of this.items) if (key.endsWith(".refreshToken")) return value;
    return null;
  }
}

const memory = new MemoryStorage();
let loaded: Promise<AmplifyAuth> | null = null;
let currentEmail = "";

function amplify(): Promise<AmplifyAuth> {
  if (!loaded) {
    loaded = (async () => {
      const [{ Amplify }, auth, { cognitoUserPoolsTokenProvider }] = await Promise.all([
        import("aws-amplify"),
        import("aws-amplify/auth"),
        import("aws-amplify/auth/cognito")
      ]);
      Amplify.configure({
        Auth: {
          Cognito: {
            userPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID || "",
            userPoolClientId: import.meta.env.VITE_COGNITO_CLIENT_ID || "",
            loginWith: { email: true },
            signUpVerificationMethod: "code"
          }
        }
      });
      cognitoUserPoolsTokenProvider.setKeyValueStorage(memory);
      return auth;
    })().catch((error) => {
      loaded = null;
      throw error;
    });
  }
  return loaded;
}

async function finish(auth: AmplifyAuth): Promise<AuthStep> {
  const session = await auth.fetchAuthSession();
  const idToken = session.tokens?.idToken?.toString();
  const accessToken = session.tokens?.accessToken?.toString();
  if (!idToken || !accessToken) throw new Error("Sign-in response was incomplete.");
  storeApiSession({ idToken, accessToken, refreshToken: memory.refreshToken() });
  // Drop Amplify's copy. Not signOut(): that would revoke the new session.
  await memory.clear();
  return { kind: "done" };
}

type SignInLike = Awaited<ReturnType<AmplifyAuth["signIn"]>>;

async function next(auth: AmplifyAuth, result: SignInLike): Promise<AuthStep> {
  const step = result.nextStep;
  switch (step.signInStep) {
    case "DONE":
      return finish(auth);
    case "CONFIRM_SIGN_IN_WITH_TOTP_CODE":
      return { kind: "totp" };
    case "CONTINUE_SIGN_IN_WITH_TOTP_SETUP":
      return {
        kind: "totpSetup",
        secret: step.totpSetupDetails.sharedSecret,
        uri: step.totpSetupDetails.getSetupUri("Emerald", currentEmail).toString()
      };
    // Authenticator apps are the pool's only MFA method, so choose it directly.
    case "CONTINUE_SIGN_IN_WITH_MFA_SELECTION":
    case "CONTINUE_SIGN_IN_WITH_MFA_SETUP_SELECTION":
      return next(auth, await auth.confirmSignIn({ challengeResponse: "TOTP" }));
    case "CONFIRM_SIGN_UP": {
      const sent = await auth.resendSignUpCode({ username: currentEmail });
      return { kind: "confirmSignUp", destination: sent.destination ?? null };
    }
    case "RESET_PASSWORD":
      return { kind: "resetRequired" };
    case "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED":
      return { kind: "newPassword" };
    // Asked for a passkey, but Cognito offered only password options.
    case "CONTINUE_SIGN_IN_WITH_FIRST_FACTOR_SELECTION":
      await memory.clear();
      return { kind: "passkeyUnavailable" };
    default:
      throw new Error("This sign-in step isn't supported. Contact support.");
  }
}

export async function signInWithPassword(email: string, password: string): Promise<AuthStep> {
  const auth = await amplify();
  currentEmail = email;
  await memory.clear();
  return next(auth, await auth.signIn({ username: email, password, options: { authFlowType: "USER_SRP_AUTH" } }));
}

/**
 * Sign in with a passkey (Face ID on iPhone). Amplify runs the browser's
 * passkey prompt; with user verification required, Cognito treats a
 * successful Face ID check as multi-factor sign-in.
 */
export async function signInWithPasskey(email: string): Promise<AuthStep> {
  const auth = await amplify();
  currentEmail = email;
  await memory.clear();
  return next(auth, await auth.signIn({ username: email, options: { authFlowType: "USER_AUTH", preferredChallenge: "WEB_AUTHN" } }));
}

/** Six-digit code from an authenticator app, during sign-in or right after setup. */
export async function submitMfaCode(code: string): Promise<AuthStep> {
  const auth = await amplify();
  return next(auth, await auth.confirmSignIn({ challengeResponse: code }));
}

export async function submitNewPassword(password: string): Promise<AuthStep> {
  const auth = await amplify();
  return next(auth, await auth.confirmSignIn({ challengeResponse: password }));
}

export async function registerAccount(email: string, password: string): Promise<AuthStep> {
  const auth = await amplify();
  currentEmail = email;
  await memory.clear();
  const result = await auth.signUp({
    username: email,
    password,
    options: { userAttributes: { email }, autoSignIn: { authFlowType: "USER_SRP_AUTH" } }
  });
  if (result.nextStep.signUpStep === "CONFIRM_SIGN_UP") {
    return { kind: "confirmSignUp", destination: result.nextStep.codeDeliveryDetails.destination ?? null };
  }
  return signInAfterSignUp(auth);
}

async function signInAfterSignUp(auth: AmplifyAuth): Promise<AuthStep> {
  try {
    return next(auth, await auth.autoSignIn());
  } catch {
    // Auto sign-in only survives within this page; fall back to signing in.
    return { kind: "signInNeeded" };
  }
}

/** Confirm the email code; returns the next sign-in step, or "signInNeeded". */
export async function confirmRegistration(email: string, code: string): Promise<AuthStep> {
  const auth = await amplify();
  currentEmail = email;
  const result = await auth.confirmSignUp({ username: email, confirmationCode: code });
  if (result.nextStep.signUpStep === "COMPLETE_AUTO_SIGN_IN") return signInAfterSignUp(auth);
  return { kind: "signInNeeded" };
}

export async function resendRegistrationCode(email: string): Promise<string | null> {
  const auth = await amplify();
  return (await auth.resendSignUpCode({ username: email })).destination ?? null;
}

export async function requestPasswordReset(email: string): Promise<string | null> {
  const auth = await amplify();
  const result = await auth.resetPassword({ username: email });
  return result.nextStep.codeDeliveryDetails?.destination ?? null;
}

export async function confirmPasswordReset(email: string, code: string, newPassword: string): Promise<void> {
  const auth = await amplify();
  await auth.confirmResetPassword({ username: email, confirmationCode: code, newPassword });
}
