import { describe, expect, it } from "vitest";
import { friendlyAuthError, passwordRules, validateCode, validateEmail, validateNewPassword, validateSignInPassword } from "./authValidation";

describe("validateEmail", () => {
  it("trims and lower-cases", () => {
    expect(validateEmail("  Person@Example.COM ")).toEqual({ value: "person@example.com", error: null });
  });

  it.each([
    "",
    "no-at-sign",
    "two@@example.com",
    "space in@example.com",
    "name@nodot",
    "<script>@x.com",
    "name@example.com\u0000",
    "line\nbreak@example.com",
    "quote'@example.com",
    `${"a".repeat(250)}@example.com`
  ])("rejects %j", (raw) => {
    expect(validateEmail(raw).error).not.toBeNull();
  });
});

describe("passwords", () => {
  it("lists the pool policy", () => {
    expect(passwordRules("Abcdefg1").every((rule) => rule.met)).toBe(true);
    expect(passwordRules("abc").filter((rule) => !rule.met).map((rule) => rule.id)).toEqual(["length", "upper", "number"]);
  });

  it("validates new passwords and confirmation", () => {
    expect(validateNewPassword("Abcdefg1", "Abcdefg1")).toBeNull();
    expect(validateNewPassword("Abcdefg1", "Abcdefg2")).toMatch(/match/);
    expect(validateNewPassword("abcdefgh")).toMatch(/uppercase/);
    expect(validateNewPassword(" Abcdefg1")).toMatch(/space/);
    expect(validateNewPassword("Abc\ndefg1")).toMatch(/hidden/);
    expect(validateNewPassword("A1a" + "x".repeat(300))).toMatch(/fewer/);
  });

  it("only checks presence and limits when signing in", () => {
    expect(validateSignInPassword("")).toMatch(/Enter/);
    expect(validateSignInPassword("whatever")).toBeNull();
    expect(validateSignInPassword("x\u0000")).not.toBeNull();
  });
});

describe("validateCode", () => {
  it("accepts six digits, ignoring spaces and dashes", () => {
    expect(validateCode("123 456")).toEqual({ value: "123456", error: null });
    expect(validateCode("123-456").error).toBeNull();
  });

  it.each(["", "12345", "1234567", "12a456", "' OR 1=1"])("rejects %j", (raw) => {
    expect(validateCode(raw).error).not.toBeNull();
  });
});

describe("friendlyAuthError", () => {
  it("maps Cognito errors to fixed messages", () => {
    expect(friendlyAuthError({ name: "NotAuthorizedException", message: "Incorrect username or password." })).toBe("Incorrect email or password.");
    expect(friendlyAuthError({ name: "CodeMismatchException" })).toMatch(/code isn't right/);
  });

  it("never echoes unknown server text", () => {
    const message = friendlyAuthError({ name: "SomethingNew", message: "<img src=x onerror=alert(1)>" });
    expect(message).toBe("Something went wrong. Try again.");
  });
});

describe("account rule messages", () => {
  it("explains refused sign-ups and Google sign-ins with fixed text", () => {
    expect(friendlyAuthError({ name: "UserLambdaValidationException", message: "PreSignUp failed with error EMAIL_IN_USE: An account with this email already exists." })).toMatch(/already exists/);
    expect(friendlyAuthError({ name: "UserLambdaValidationException", message: "PreSignUp failed with error GOOGLE_ACCOUNT_EXISTS: ..." })).toMatch(/Continue with Google/);
    expect(friendlyAuthError({ name: "UserLambdaValidationException", message: "<b>unexpected</b>" })).toBe("Sign-up couldn't be completed. Try again or contact support.");
  });
});
