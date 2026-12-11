import { accountRuleMessage } from "./authValidation";
const region = import.meta.env.VITE_COGNITO_REGION || "us-east-2";
const userPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID || "";
const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID || "";
const domain = import.meta.env.VITE_COGNITO_DOMAIN || "";
/** Sign-in host: a custom domain (auth.emeraldworkspace.com) or a Cognito prefix. */
const authHost = domain.includes(".") ? domain : `${domain}.auth.${region}.amazoncognito.com`;

const TOKEN_KEY = "midas.cognito.idToken";
const ACCESS_TOKEN_KEY = "midas.cognito.accessToken";
const REFRESH_KEY = "midas.cognito.refreshToken";
const EXP_KEY = "midas.cognito.expiresAt";
const OAUTH_STATE_KEY = "midas.cognito.oauth.state";
const OAUTH_NONCE_KEY = "midas.cognito.oauth.nonce";
const OAUTH_VERIFIER_KEY = "midas.cognito.oauth.verifier";
// "api" when tokens came from Emerald's own sign-in screens (Cognito API),
// otherwise they came from the OAuth redirect (Google, or Cognito's pages).
const SOURCE_KEY = "midas.cognito.source";
// This browser's Cognito device key (remembered device), needed to refresh
// tokens issued to a tracked device. Not a credential on its own.
const DEVICE_KEY = "midas.cognito.deviceKey";

let refreshPromise: Promise<string | null> | null = null;

// Keep browser credentials scoped to the current tab. A BFF with HttpOnly
// cookies would be stronger, but sessionStorage avoids persistent token
// storage while preserving refresh behavior across a normal page reload.
const tokenStorage = () => window.sessionStorage;

export function cognitoConfigured(): boolean {
  return Boolean(userPoolId && clientId && domain);
}

export function getStoredIdToken(): string | null {
  const storage = tokenStorage();
  const token = storage.getItem(TOKEN_KEY);
  const expiresAt = Number(storage.getItem(EXP_KEY) || "0");
  if (!token || !expiresAt) return null;
  if (Date.now() >= expiresAt - 60_000) return null;
  return token;
}

export function getStoredAccessToken(): string | null {
  const storage = tokenStorage();
  const token = storage.getItem(ACCESS_TOKEN_KEY);
  const expiresAt = Number(storage.getItem(EXP_KEY) || "0");
  if (!token || !expiresAt) return null;
  if (Date.now() >= expiresAt - 60_000) return null;
  return token;
}

export function clearStoredTokens(): void {
  const storage = tokenStorage();
  storage.removeItem(TOKEN_KEY);
  storage.removeItem(ACCESS_TOKEN_KEY);
  storage.removeItem(REFRESH_KEY);
  storage.removeItem(EXP_KEY);
  storage.removeItem(SOURCE_KEY);
  storage.removeItem(DEVICE_KEY);
  storage.removeItem(OAUTH_STATE_KEY);
  storage.removeItem(OAUTH_NONCE_KEY);
  storage.removeItem(OAUTH_VERIFIER_KEY);
}

function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function createOAuthTransaction(): Promise<{
  state: string;
  nonce: string;
  verifier: string;
  challenge: string;
}> {
  if (!crypto.subtle) throw new Error("Secure sign-in is unavailable in this browser.");
  const state = randomBase64Url();
  const nonce = randomBase64Url();
  const verifier = randomBase64Url(48);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier)
  );
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const storage = tokenStorage();
  storage.setItem(OAUTH_STATE_KEY, state);
  storage.setItem(OAUTH_NONCE_KEY, nonce);
  storage.setItem(OAUTH_VERIFIER_KEY, verifier);
  return { state, nonce, verifier, challenge };
}

const GOOGLE_RETRY_KEY = "midas.google-link-retry";

/** True once Google has been enabled in Cognito (VITE_GOOGLE_SIGN_IN=true at build time). */
export function googleSignInEnabled(): boolean {
  return cognitoConfigured() && import.meta.env.VITE_GOOGLE_SIGN_IN === "true";
}

/** Skip the Cognito page and go straight to Google's account chooser. */
export async function loginWithGoogle(): Promise<void> {
  if (!googleSignInEnabled()) return;
  const url = new URL(await cognitoAuthUrl("oauth2/authorize"));
  url.searchParams.set("identity_provider", "Google");
  window.location.assign(url.toString());
}

async function cognitoAuthUrl(path: "login" | "signup" | "oauth2/authorize"): Promise<string> {
  const redirectUri = `${window.location.origin}/`;
  const transaction = await createOAuthTransaction();
  const url = new URL(`https://${authHost}/${path}`);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile aws.cognito.signin.user.admin");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", transaction.state);
  url.searchParams.set("nonce", transaction.nonce);
  url.searchParams.set("code_challenge", transaction.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/** True when Emerald's own sign-in screens are enabled (VITE_CUSTOM_SIGN_IN=true at build time). */
export function customSignInEnabled(): boolean {
  return cognitoConfigured() && import.meta.env.VITE_CUSTOM_SIGN_IN === "true";
}

/** Save tokens returned by a sign-in through the Cognito API (Emerald's own screens). */
export function storeApiSession(session: { idToken: string; accessToken: string; refreshToken?: string | null; deviceKey?: string | null }): void {
  const expiresAt = Number(decodeJwtNumberClaim(session.idToken, "exp")) * 1000;
  if (!session.idToken || !session.accessToken || !expiresAt) throw new Error("Sign-in response was incomplete.");
  if (decodeJwtClaim(session.idToken, "aud") !== clientId) throw new Error("Sign-in validation failed. Start sign-in again.");
  const storage = tokenStorage();
  storage.setItem(TOKEN_KEY, session.idToken);
  storage.setItem(ACCESS_TOKEN_KEY, session.accessToken);
  if (session.refreshToken) storage.setItem(REFRESH_KEY, session.refreshToken);
  storage.setItem(EXP_KEY, String(expiresAt));
  storage.setItem(SOURCE_KEY, "api");
  if (session.deviceKey) storage.setItem(DEVICE_KEY, session.deviceKey);
}

export async function loginWithCognito(): Promise<void> {
  if (!cognitoConfigured()) return;
  window.location.assign(await cognitoAuthUrl("login"));
}

export async function signupWithCognito(): Promise<void> {
  if (!cognitoConfigured()) return;
  window.location.assign(await cognitoAuthUrl("signup"));
}

/** True when the website requires Cognito before showing portfolio/import UI. */
export function authRequired(): boolean {
  return cognitoConfigured();
}

export function logoutWithCognito(): void {
  // Best effort: revoke the refresh token so a copied token stops working.
  const refreshToken = tokenStorage().getItem(REFRESH_KEY);
  if (refreshToken && cognitoConfigured()) {
    void fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "AWSCognitoIdentityProviderService.RevokeToken" },
      body: JSON.stringify({ ClientId: clientId, Token: refreshToken })
    }).catch(() => undefined);
  }
  // Password and Face ID sign-ins never create a Cognito browser session, so
  // there is nothing to end on Cognito's sign-out page; stay in the app.
  const apiSession = tokenStorage().getItem(SOURCE_KEY) === "api";
  clearStoredTokens();
  if (!cognitoConfigured() || apiSession) {
    window.location.replace("/");
    return;
  }
  const redirectUri = `${window.location.origin}/`;
  const url = new URL(`https://${authHost}/logout`);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("logout_uri", redirectUri);
  window.location.assign(url.toString());
}

async function exchangeCode(code: string): Promise<void> {
  const redirectUri = `${window.location.origin}/`;
  const verifier = tokenStorage().getItem(OAUTH_VERIFIER_KEY);
  if (!verifier) throw new Error("The sign-in session expired. Start sign-in again.");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier
  });
  const response = await fetch(
    `https://${authHost}/oauth2/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    }
  );
  if (!response.ok) {
    throw new Error("Sign-in failed. Try again.");
  }
  const data = (await response.json()) as {
    id_token: string;
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  if (!data.id_token || !data.access_token || !data.expires_in) {
    throw new Error("Sign-in response was incomplete.");
  }
  const expectedNonce = tokenStorage().getItem(OAUTH_NONCE_KEY);
  if (!expectedNonce || decodeJwtClaim(data.id_token, "nonce") !== expectedNonce) {
    throw new Error("Sign-in validation failed. Start sign-in again.");
  }
  const storage = tokenStorage();
  storage.setItem(TOKEN_KEY, data.id_token);
  storage.setItem(ACCESS_TOKEN_KEY, data.access_token);
  if (data.refresh_token) storage.setItem(REFRESH_KEY, data.refresh_token);
  storage.setItem(EXP_KEY, String(Date.now() + data.expires_in * 1000));
}

function decodeJwtClaim(token: string, claim: string): string | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
    return typeof payload[claim] === "string" ? payload[claim] : null;
  } catch {
    return null;
  }
}

function decodeJwtNumberClaim(token: string, claim: string): number | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
    return typeof payload[claim] === "number" ? payload[claim] : null;
  } catch {
    return null;
  }
}

/**
 * Refresh tokens issued to Emerald's own screens. The app client rotates
 * refresh tokens, so Cognito requires GetTokensFromRefreshToken here; the
 * response can include a replacement refresh token, which is stored.
 */
async function refreshApiTokens(refreshToken: string): Promise<string | null> {
  const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService.GetTokensFromRefreshToken"
    },
    body: JSON.stringify({ ClientId: clientId, RefreshToken: refreshToken, DeviceKey: tokenStorage().getItem(DEVICE_KEY) || undefined })
  });
  if (!response.ok) throw new Error("Token refresh failed.");
  const data = (await response.json()) as {
    AuthenticationResult?: { IdToken?: string; AccessToken?: string; RefreshToken?: string };
  };
  const result = data.AuthenticationResult;
  if (!result?.IdToken || !result.AccessToken) throw new Error("Token refresh response was incomplete.");
  storeApiSession({ idToken: result.IdToken, accessToken: result.AccessToken, refreshToken: result.RefreshToken ?? refreshToken });
  return result.IdToken;
}

async function refreshIdToken(): Promise<string | null> {
  const storage = tokenStorage();
  const refreshToken = storage.getItem(REFRESH_KEY);
  if (!refreshToken || !cognitoConfigured()) return null;
  if (storage.getItem(SOURCE_KEY) === "api") {
    try {
      return await refreshApiTokens(refreshToken);
    } catch {
      clearStoredTokens();
      return null;
    }
  }

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: refreshToken
  });
  try {
    const response = await fetch(
      `https://${authHost}/oauth2/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body
      }
    );
    if (!response.ok) throw new Error("Token refresh failed.");

    const data = (await response.json()) as {
      id_token?: string;
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!data.id_token || !data.access_token || !data.expires_in) throw new Error("Token refresh response was incomplete.");
    storage.setItem(TOKEN_KEY, data.id_token);
    storage.setItem(ACCESS_TOKEN_KEY, data.access_token);
    if (data.refresh_token) storage.setItem(REFRESH_KEY, data.refresh_token);
    storage.setItem(EXP_KEY, String(Date.now() + data.expires_in * 1000));
    return data.id_token;
  } catch {
    clearStoredTokens();
    return null;
  }
}

/** Consume ?code= from Cognito Hosted UI redirect. */
export async function completeCognitoRedirect(): Promise<boolean> {
  if (!cognitoConfigured()) return false;
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error_description") || params.get("error");
  if (error) {
    window.history.replaceState({}, document.title, window.location.pathname);
    // The first Google sign-in for an existing account links the two in
    // Cognito and then reports this error once. Starting sign-in again
    // completes it, so retry automatically (only once per tab).
    if (/already found an entry for username/i.test(error) && !sessionStorage.getItem(GOOGLE_RETRY_KEY)) {
      sessionStorage.setItem(GOOGLE_RETRY_KEY, "1");
      await loginWithGoogle();
      return false;
    }
    sessionStorage.removeItem(GOOGLE_RETRY_KEY);
    const ruleMessage = accountRuleMessage(error);
    if (ruleMessage) throw new Error(ruleMessage);
    throw new Error(/cancel|access_denied/i.test(error) ? "Sign-in was cancelled." : "Sign-in did not complete. Try again.");
  }
  const code = params.get("code");
  if (!code) return Boolean(getStoredIdToken());
  sessionStorage.removeItem(GOOGLE_RETRY_KEY);
  const expectedState = tokenStorage().getItem(OAUTH_STATE_KEY);
  const returnedState = params.get("state");
  if (!expectedState || !returnedState || expectedState !== returnedState) {
    clearStoredTokens();
    throw new Error("Sign-in validation failed. Start sign-in again.");
  }
  try {
    await exchangeCode(code);
    window.history.replaceState({}, document.title, window.location.pathname);
    tokenStorage().removeItem(OAUTH_STATE_KEY);
    tokenStorage().removeItem(OAUTH_NONCE_KEY);
    tokenStorage().removeItem(OAUTH_VERIFIER_KEY);
    return true;
  } catch (error) {
    clearStoredTokens();
    throw error;
  }
}

export async function getIdentityToken(): Promise<string | null> {
  const currentToken = getStoredIdToken();
  if (currentToken) return currentToken;
  if (!refreshPromise) {
    refreshPromise = refreshIdToken().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

// Called after the API rejects a token (for example, it expired while the tab
// was idle): ignore the cached token and ask Cognito for a fresh one.
export async function forceRefreshIdentityToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = refreshIdToken().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export async function getAccessToken(): Promise<string | null> {
  const currentToken = getStoredAccessToken();
  if (currentToken) return currentToken;
  if (!refreshPromise) {
    refreshPromise = refreshIdToken().finally(() => {
      refreshPromise = null;
    });
  }
  await refreshPromise;
  return getStoredAccessToken();
}

type CognitoUserApiResponse = {
  CodeDeliveryDetailsList?: Array<{ AttributeName?: string; DeliveryMedium?: string; Destination?: string }>;
};

export async function callCognitoUserApi<T extends object = CognitoUserApiResponse>(
  target: string,
  body: Record<string, unknown>
): Promise<T> {
  const accessToken = await getAccessToken();
  if (!accessToken) throw new Error("Your session has expired. Sign in again and retry.");

  const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": `AWSCognitoIdentityProviderService.${target}`
    },
    body: JSON.stringify({ ...body, AccessToken: accessToken })
  });
  if (response.ok) {
    if (response.status === 204) return {} as T;
    return (await response.json()) as T;
  }

  let message = "Cognito could not complete that account request.";
  try {
    const error = (await response.json()) as { message?: string; __type?: string };
    if (error.message) message = error.message;
    if (error.__type?.includes("AliasExistsException")) message = "That email is already used by another account.";
    if (error.__type?.includes("CodeMismatchException")) message = "That verification code is incorrect.";
    if (error.__type?.includes("ExpiredCodeException")) message = "That verification code has expired. Request a new email change.";
    if (error.__type?.includes("InvalidPasswordException")) message = "The new password does not meet the password policy.";
    if (error.__type?.includes("NotAuthorizedException")) message = "The current password or session is not valid.";
  } catch {
    // Keep the safe generic message when Cognito does not return JSON.
  }
  throw new Error(message);
}

export async function changeCognitoPassword(currentPassword: string, newPassword: string): Promise<void> {
  await callCognitoUserApi("ChangePassword", {
    PreviousPassword: currentPassword,
    ProposedPassword: newPassword
  });
}

export async function updateCognitoEmail(email: string): Promise<string | null> {
  const result = await callCognitoUserApi("UpdateUserAttributes", {
    UserAttributes: [{ Name: "email", Value: email }]
  });
  const delivery = result.CodeDeliveryDetailsList?.find((item) => item.AttributeName === "email");
  return delivery?.Destination ?? null;
}

export async function verifyCognitoEmail(code: string): Promise<void> {
  await callCognitoUserApi("VerifyUserAttribute", {
    AttributeName: "email",
    Code: code
  });
}

export async function deleteCognitoUser(): Promise<void> {
  await callCognitoUserApi("DeleteUser", {});
  clearStoredTokens();
}

/** Best-effort email from the Cognito ID token `email` claim. */
export function getSignedInEmail(): string | null {
  const token = getStoredIdToken();
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as {
      email?: unknown;
    };
    return typeof payload.email === "string" && payload.email.includes("@") ? payload.email : null;
  } catch {
    return null;
  }
}

/** Stable Cognito subject used to namespace user-owned browser data. */
export function getSignedInUserId(): string | null {
  const token = getStoredIdToken();
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as {
      sub?: unknown;
    };
    return typeof payload.sub === "string" && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}

/** Identifies one sign-in (user + Cognito auth_time); token refreshes keep the same value. */
export function getSignInSessionKey(): string | null {
  const token = getStoredIdToken();
  if (!token) return null;
  const subject = decodeJwtClaim(token, "sub");
  const authTime = decodeJwtNumberClaim(token, "auth_time");
  return subject ? `${subject}:${authTime ?? ""}` : null;
}
