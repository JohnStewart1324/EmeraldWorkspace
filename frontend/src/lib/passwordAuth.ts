/**
 * Email-and-password sign-in for Emerald's own screens, talking to Cognito
 * through AWS Amplify Auth. Amplify performs SRP (the password itself is never
 * sent), handles the emailed sign-in code, and its state is kept in memory. When
 * a sign-in completes, the tokens move to auth.ts, which owns the session.
 *
 * The one exception is the remembered-device key. Cognito asks for an emailed
 * code only on devices it doesn't know; after a code is entered, Amplify
 * registers this browser as a remembered device, and those keys are kept in
 * localStorage so the next sign-in here skips the code. They are not tokens:
 * they don't sign anyone in without the password (or a passkey).
 *
 * Callers validate input first (authValidation.ts); this module assumes clean
 * values and turns Amplify's next steps into a small set of screens.
 */
import { storeApiSession } from "./auth";

export type AuthStep =
  | { kind: "done" }
  /** Cognito emailed a 6-digit sign-in code (a device it doesn't remember yet). */
  | { kind: "emailCode"; destination: string | null }
  | { kind: "confirmSignUp"; destination: string | null }
  | { kind: "newPassword" }
  | { kind: "resetRequired" }
  /** Account confirmed, but the person needs to sign in to continue. */
  | { kind: "signInNeeded" }
  /** No passkey is registered for this account, so Face ID isn't available. */
  | { kind: "passkeyUnavailable" };

type AmplifyAuth = typeof import("aws-amplify/auth");

/** Amplify's names for the remembered-device keys (Cognito device tracking). */
const DEVICE_KEY_SUFFIXES = [".deviceKey", ".deviceGroupKey", ".randomPasswordKey"];
const isDeviceKey = (key: string) => DEVICE_KEY_SUFFIXES.some((suffix) => key.endsWith(suffix));

function deviceStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Amplify keeps sign-in state here. Everything stays in memory except the
 * remembered-device keys, which persist so this browser stays a known device.
 */
class MemoryStorage {
  private items = new Map<string, string>();
  async setItem(key: string, value: string) {
    if (isDeviceKey(key)) deviceStorage()?.setItem(key, value);
    else this.items.set(key, value);
  }
  async getItem(key: string) {
    if (isDeviceKey(key)) return deviceStorage()?.getItem(key) ?? null;
    return this.items.get(key) ?? null;
  }
  async removeItem(key: string) {
    if (isDeviceKey(key)) deviceStorage()?.removeItem(key);
    else this.items.delete(key);
  }
  /** Clears sign-in state; remembered-device keys are kept. */
  async clear() { this.items.clear(); }
  refreshToken(): string | null {
    for (const [key, value] of this.items) if (key.endsWith(".refreshToken")) return value;
    return null;
  }
  /** This browser's device key for the user who just signed in, if Cognito tracks it. */
  deviceKey(): string | null {
    for (const [key, user] of this.items) {
      if (!key.endsWith(".LastAuthUser")) continue;
      const prefix = key.slice(0, -".LastAuthUser".length);
      return deviceStorage()?.getItem(`${prefix}.${user}.deviceKey`) ?? null;
    }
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
  // With device tracking on, Cognito needs the device key to refresh these tokens.
  storeApiSession({ idToken, accessToken, refreshToken: memory.refreshToken(), deviceKey: memory.deviceKey() });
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
    case "CONFIRM_SIGN_IN_WITH_EMAIL_CODE":
      return { kind: "emailCode", destination: step.codeDeliveryDetails?.destination ?? null };
    // Email codes are the pool's only code-based MFA, so choose it directly.
    case "CONTINUE_SIGN_IN_WITH_MFA_SELECTION":
    case "CONTINUE_SIGN_IN_WITH_MFA_SETUP_SELECTION":
      return next(auth, await auth.confirmSignIn({ challengeResponse: "EMAIL" }));
    // Codes go to the account's own (already verified) email address.
    case "CONTINUE_SIGN_IN_WITH_EMAIL_SETUP":
      return next(auth, await auth.confirmSignIn({ challengeResponse: currentEmail }));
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

/** The 6-digit sign-in code Cognito emailed. */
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
