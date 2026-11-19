import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.fn();
vi.mock("./auth", () => ({ storeApiSession: (session: unknown) => store(session) }));

let tokenStorage: { setItem(key: string, value: string): Promise<void> } | null = null;
vi.mock("aws-amplify", () => ({ Amplify: { configure: vi.fn() } }));
vi.mock("aws-amplify/auth/cognito", () => ({
  cognitoUserPoolsTokenProvider: { setKeyValueStorage: (storage: typeof tokenStorage) => { tokenStorage = storage; } }
}));

const auth = {
  signIn: vi.fn(),
  confirmSignIn: vi.fn(),
  fetchAuthSession: vi.fn(),
  resendSignUpCode: vi.fn(),
  signUp: vi.fn(),
  confirmSignUp: vi.fn(),
  autoSignIn: vi.fn(),
  resetPassword: vi.fn(),
  confirmResetPassword: vi.fn()
};
vi.mock("aws-amplify/auth", () => auth);

const step = (signInStep: string, extra: object = {}) => ({ nextStep: { signInStep, ...extra } });

beforeEach(() => {
  vi.clearAllMocks();
  auth.fetchAuthSession.mockResolvedValue({
    tokens: { idToken: { toString: () => "id-token" }, accessToken: { toString: () => "access-token" } }
  });
});

describe("password sign-in", () => {
  it("stores the session, including the refresh token, when sign-in completes", async () => {
    const { signInWithPassword } = await import("./passwordAuth");
    auth.signIn.mockImplementation(async () => {
      await tokenStorage?.setItem("CognitoIdentityServiceProvider.client.user.refreshToken", "refresh-token");
      return step("DONE");
    });
    await expect(signInWithPassword("person@example.com", "Secret123")).resolves.toEqual({ kind: "done" });
    expect(auth.signIn).toHaveBeenCalledWith({ username: "person@example.com", password: "Secret123", options: { authFlowType: "USER_SRP_AUTH" } });
    expect(store).toHaveBeenCalledWith({ idToken: "id-token", accessToken: "access-token", refreshToken: "refresh-token" });
  });

  it("asks for the authenticator code, then finishes", async () => {
    const { signInWithPassword, submitMfaCode } = await import("./passwordAuth");
    auth.signIn.mockResolvedValue(step("CONFIRM_SIGN_IN_WITH_TOTP_CODE"));
    await expect(signInWithPassword("person@example.com", "Secret123")).resolves.toEqual({ kind: "totp" });
    auth.confirmSignIn.mockResolvedValue(step("DONE"));
    await expect(submitMfaCode("123456")).resolves.toEqual({ kind: "done" });
    expect(auth.confirmSignIn).toHaveBeenCalledWith({ challengeResponse: "123456" });
  });

  it("chooses the authenticator app when Cognito asks which MFA to set up", async () => {
    const { signInWithPassword } = await import("./passwordAuth");
    auth.signIn.mockResolvedValue(step("CONTINUE_SIGN_IN_WITH_MFA_SETUP_SELECTION"));
    auth.confirmSignIn.mockResolvedValue(
      step("CONTINUE_SIGN_IN_WITH_TOTP_SETUP", {
        totpSetupDetails: { sharedSecret: "SECRET", getSetupUri: () => new URL("otpauth://totp/Emerald:person?secret=SECRET") }
      })
    );
    const result = await signInWithPassword("person@example.com", "Secret123");
    expect(auth.confirmSignIn).toHaveBeenCalledWith({ challengeResponse: "TOTP" });
    expect(result).toMatchObject({ kind: "totpSetup", secret: "SECRET" });
    expect(store).not.toHaveBeenCalled();
  });

  it("sends unconfirmed accounts to email confirmation with a fresh code", async () => {
    const { signInWithPassword } = await import("./passwordAuth");
    auth.signIn.mockResolvedValue(step("CONFIRM_SIGN_UP"));
    auth.resendSignUpCode.mockResolvedValue({ destination: "p***@e***" });
    await expect(signInWithPassword("person@example.com", "Secret123")).resolves.toEqual({ kind: "confirmSignUp", destination: "p***@e***" });
  });
});

describe("registration", () => {
  it("confirms the email, then continues straight into sign-in", async () => {
    const { registerAccount, confirmRegistration } = await import("./passwordAuth");
    auth.signUp.mockResolvedValue({ nextStep: { signUpStep: "CONFIRM_SIGN_UP", codeDeliveryDetails: { destination: "p***@e***" } } });
    await expect(registerAccount("person@example.com", "Secret123")).resolves.toEqual({ kind: "confirmSignUp", destination: "p***@e***" });
    expect(auth.signUp).toHaveBeenCalledWith(expect.objectContaining({ username: "person@example.com", options: expect.objectContaining({ userAttributes: { email: "person@example.com" } }) }));
    auth.confirmSignUp.mockResolvedValue({ nextStep: { signUpStep: "COMPLETE_AUTO_SIGN_IN" } });
    auth.autoSignIn.mockResolvedValue(step("CONFIRM_SIGN_IN_WITH_TOTP_CODE"));
    await expect(confirmRegistration("person@example.com", "123456")).resolves.toEqual({ kind: "totp" });
  });

  it("asks the person to sign in when automatic sign-in isn't available", async () => {
    const { confirmRegistration } = await import("./passwordAuth");
    auth.confirmSignUp.mockResolvedValue({ nextStep: { signUpStep: "COMPLETE_AUTO_SIGN_IN" } });
    auth.autoSignIn.mockRejectedValue(new Error("no auto sign-in"));
    await expect(confirmRegistration("person@example.com", "123456")).resolves.toEqual({ kind: "signInNeeded" });
    expect(store).not.toHaveBeenCalled();
  });
});

describe("Face ID (passkey) sign-in", () => {
  it("asks Cognito for a passkey challenge and stores the session when Face ID succeeds", async () => {
    const { signInWithPasskey } = await import("./passwordAuth");
    auth.signIn.mockResolvedValue(step("DONE"));
    await expect(signInWithPasskey("person@example.com")).resolves.toEqual({ kind: "done" });
    expect(auth.signIn).toHaveBeenCalledWith({ username: "person@example.com", options: { authFlowType: "USER_AUTH", preferredChallenge: "WEB_AUTHN" } });
    expect(store).toHaveBeenCalled();
  });

  it("reports that Face ID isn't set up when Cognito only offers passwords", async () => {
    const { signInWithPasskey } = await import("./passwordAuth");
    auth.signIn.mockResolvedValue(step("CONTINUE_SIGN_IN_WITH_FIRST_FACTOR_SELECTION", { availableChallenges: ["PASSWORD_SRP", "PASSWORD"] }));
    await expect(signInWithPasskey("person@example.com")).resolves.toEqual({ kind: "passkeyUnavailable" });
    expect(store).not.toHaveBeenCalled();
  });
});
