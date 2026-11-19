/**
 * Face ID / Touch ID / Windows Hello sign-in via passkeys (WebAuthn), stored by
 * Cognito. The biometric check happens on the device: Face ID unlocks a private
 * key that never leaves the phone, and Cognito verifies a signature from it.
 * Emerald never receives face data.
 *
 * Cognito is configured with relying party "emeraldworkspace.com", user
 * verification "required" (so a passkey always needs Face ID or the device
 * passcode), and passkeys count as multi-factor sign-in.
 */
import { callCognitoUserApi } from "./auth";

const REMEMBERED_EMAIL_KEY = "emerald.passkey-email";

type CreationOptionsJSON = {
  challenge: string;
  user: { id: string; name: string; displayName: string };
  rp: { id?: string; name: string };
  pubKeyCredParams: PublicKeyCredentialParameters[];
  timeout?: number;
  excludeCredentials?: Array<{ id: string; type: "public-key"; transports?: AuthenticatorTransport[] }>;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
};

export type Passkey = {
  id: string;
  name: string;
  createdAt: Date | null;
  attachment: string | null;
};

function toBuffer(base64url: string): ArrayBuffer {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0)).buffer;
}

function toBase64url(buffer: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Converts Cognito's JSON options into what navigator.credentials.create expects. */
export function creationOptionsFromJson(options: CreationOptionsJSON): PublicKeyCredentialCreationOptions {
  return {
    ...options,
    challenge: toBuffer(options.challenge),
    user: { ...options.user, id: toBuffer(options.user.id) },
    excludeCredentials: (options.excludeCredentials ?? []).map((credential) => ({ ...credential, id: toBuffer(credential.id) })),
    // Always require Face ID / passcode, matching the user pool setting.
    authenticatorSelection: { ...options.authenticatorSelection, userVerification: "required" }
  };
}

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && "PublicKeyCredential" in window && Boolean(navigator.credentials);
}

/** True when this device has a built-in authenticator (Face ID, Touch ID, Windows Hello, Android biometrics). */
export async function deviceAuthenticatorAvailable(): Promise<boolean> {
  if (!passkeysSupported()) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** What to call the device check in buttons, e.g. "Face ID" on iPhone. */
export function biometricLabel(): string {
  const agent = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(agent)) return "Face ID";
  if (/Macintosh/.test(agent)) return navigator.maxTouchPoints > 1 ? "Face ID" : "Touch ID";
  if (/Windows/.test(agent)) return "Windows Hello";
  return "a passkey";
}

function friendlyPasskeyError(error: unknown): Error {
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "AbortError") return new Error("Face ID was cancelled or timed out.");
  if (name === "InvalidStateError") return new Error("This device already has a passkey for your account.");
  if (name === "SecurityError") return new Error("Passkeys only work on emeraldworkspace.com.");
  if (error instanceof Error && /limit/i.test(error.message)) return new Error("You've reached the passkey limit. Remove one first.");
  return new Error("The passkey couldn't be saved. Try again.");
}

/** Adds a passkey for the signed-in user on this device (prompts for Face ID). */
export async function registerPasskey(email: string | null): Promise<void> {
  let credential: PublicKeyCredential;
  try {
    const start = await callCognitoUserApi<{ CredentialCreationOptions?: CreationOptionsJSON }>("StartWebAuthnRegistration", {});
    if (!start.CredentialCreationOptions) throw new Error("Missing passkey options.");
    const created = await navigator.credentials.create({ publicKey: creationOptionsFromJson(start.CredentialCreationOptions) });
    if (!created) throw new Error("No passkey was created.");
    credential = created as PublicKeyCredential;
  } catch (error) {
    throw friendlyPasskeyError(error);
  }
  const response = credential.response as AuthenticatorAttestationResponse;
  try {
    await callCognitoUserApi("CompleteWebAuthnRegistration", {
      Credential: {
        id: credential.id,
        rawId: toBase64url(credential.rawId),
        type: credential.type,
        response: {
          clientDataJSON: toBase64url(response.clientDataJSON),
          attestationObject: toBase64url(response.attestationObject),
          transports: typeof response.getTransports === "function" ? response.getTransports() : []
        },
        clientExtensionResults: credential.getClientExtensionResults(),
        authenticatorAttachment: credential.authenticatorAttachment ?? undefined
      }
    });
  } catch (error) {
    throw friendlyPasskeyError(error);
  }
  if (email) rememberPasskeyEmail(email);
}

export async function listPasskeys(): Promise<Passkey[]> {
  const result = await callCognitoUserApi<{
    Credentials?: Array<{ CredentialId: string; FriendlyCredentialName?: string; CreatedAt?: number; AuthenticatorAttachment?: string }>;
  }>("ListWebAuthnCredentials", { MaxResults: 20 });
  return (result.Credentials ?? []).map((item) => ({
    id: item.CredentialId,
    name: item.FriendlyCredentialName || "Passkey",
    createdAt: typeof item.CreatedAt === "number" ? new Date(item.CreatedAt * 1000) : null,
    attachment: item.AuthenticatorAttachment ?? null
  }));
}

export async function deletePasskey(credentialId: string): Promise<void> {
  await callCognitoUserApi("DeleteWebAuthnCredential", { CredentialId: credentialId });
}

/**
 * Remember which email set up a passkey on this device, so "Sign in with Face ID"
 * works without typing it. An email is not a secret; no tokens are stored here.
 */
export function rememberPasskeyEmail(email: string): void {
  try {
    localStorage.setItem(REMEMBERED_EMAIL_KEY, email);
  } catch {
    // Private browsing or blocked storage: people just type their email.
  }
}

export function rememberedPasskeyEmail(): string | null {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY);
  } catch {
    return null;
  }
}

export function forgetPasskeyEmail(): void {
  try {
    localStorage.removeItem(REMEMBERED_EMAIL_KEY);
  } catch {
    // Nothing stored.
  }
}
