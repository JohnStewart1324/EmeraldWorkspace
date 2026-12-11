/**
 * Input validation for Emerald's own sign-in screens.
 *
 * Everything here runs before a request is sent to Cognito. Cognito validates
 * again on its side, and no sign-in input ever reaches Emerald's database, so
 * these checks are about clear feedback and refusing malformed input early:
 * - emails are trimmed, lower-cased, length-limited and free of control characters
 * - passwords follow the user pool policy (8+ chars, upper, lower, number)
 * - verification codes are exactly six digits
 * Error messages shown to people come from a fixed list keyed by Cognito's
 * error name, never from raw server text, and React escapes all output.
 */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 256; // Cognito's limit
const EMAIL_MAX_LENGTH = 254; // RFC 5321 path limit
// Practical address shape: one @, no spaces, a dot in the domain.
const EMAIL_PATTERN = /^[^\s@"'<>()[\]\\,;:]+@[^\s@"'<>()[\]\\,;:]+\.[^\s@"'<>()[\]\\,;:]{2,}$/;
// C0 controls, DEL, C1 controls, and invisible line/paragraph separators.
const CONTROL_CHARACTERS = new RegExp("[\u0000-\u001f\u007f-\u009f\u2028\u2029]");

export type FieldResult = { value: string; error: string | null };

/** Trim and lower-case an email; returns the cleaned value and any problem with it. */
export function validateEmail(raw: string): FieldResult {
  const value = raw.normalize("NFKC").trim().toLowerCase();
  if (!value) return { value, error: "Enter your email address." };
  if (value.length > EMAIL_MAX_LENGTH || CONTROL_CHARACTERS.test(value) || !EMAIL_PATTERN.test(value)) {
    return { value, error: "Enter a valid email address, like name@example.com." };
  }
  return { value, error: null };
}

/** A password being used to sign in: only presence and hard limits are checked. */
export function validateSignInPassword(password: string): string | null {
  if (!password) return "Enter your password.";
  if (password.length > PASSWORD_MAX_LENGTH || CONTROL_CHARACTERS.test(password)) {
    return "That password can't be used. Check it and try again.";
  }
  return null;
}

export type PasswordRule = { id: string; label: string; met: boolean };

/** The user pool's password policy, as a checklist people can see while typing. */
export function passwordRules(password: string): PasswordRule[] {
  return [
    { id: "length", label: `At least ${PASSWORD_MIN_LENGTH} characters`, met: password.length >= PASSWORD_MIN_LENGTH },
    { id: "upper", label: "An uppercase letter", met: /[A-Z]/.test(password) },
    { id: "lower", label: "A lowercase letter", met: /[a-z]/.test(password) },
    { id: "number", label: "A number", met: /[0-9]/.test(password) }
  ];
}

/** A new password (sign-up, reset, required change). */
export function validateNewPassword(password: string, confirmation?: string): string | null {
  if (!password) return "Choose a password.";
  if (password.length > PASSWORD_MAX_LENGTH) return `Use ${PASSWORD_MAX_LENGTH} characters or fewer.`;
  if (CONTROL_CHARACTERS.test(password)) return "Passwords can't contain line breaks or hidden characters.";
  if (password !== password.trim()) return "Passwords can't start or end with a space.";
  const missing = passwordRules(password).filter((rule) => !rule.met);
  if (missing.length) return `Your password needs: ${missing.map((rule) => rule.label.toLowerCase()).join(", ")}.`;
  if (confirmation !== undefined && confirmation !== password) return "The passwords don't match.";
  return null;
}

/** Six-digit emailed codes. Spaces and dashes people paste are removed. */
export function validateCode(raw: string): FieldResult {
  const value = raw.replace(/[\s-]/g, "");
  if (!value) return { value, error: "Enter the 6-digit code." };
  if (!/^\d{6}$/.test(value)) return { value, error: "The code is 6 digits." };
  return { value, error: null };
}

const COGNITO_MESSAGES: Record<string, string> = {
  NotAuthorizedException: "Incorrect email or password.",
  UserNotFoundException: "Incorrect email or password.",
  UsernameExistsException: "An account with this email already exists. Sign in instead.",
  UserAlreadyAuthenticatedException: "You're already signed in.",
  CodeMismatchException: "That code isn't right. Check it and try again.",
  ExpiredCodeException: "That code has expired. Request a new one.",
  InvalidPasswordException: "That password doesn't meet the requirements.",
  PasswordHistoryPolicyViolationException: "Choose a password you haven't used before.",
  LimitExceededException: "Too many attempts. Wait a few minutes and try again.",
  TooManyRequestsException: "Too many attempts. Wait a few minutes and try again.",
  TooManyFailedAttemptsException: "Too many attempts. Wait a few minutes and try again.",
  CodeDeliveryFailureException: "We couldn't send the code. Check the email address and try again.",
  UserNotConfirmedException: "Confirm your email address to continue.",
  PasswordResetRequiredException: "You need to reset your password before signing in.",
  InvalidParameterException: "Some details weren't accepted. Check them and try again.",
  NetworkError: "We couldn't reach the sign-in service. Check your connection and try again."
};

/**
 * Messages for the account rules enforced by Emerald's Cognito sign-up check
 * (infra/cognito/google-link). Only the code is matched; the text shown is fixed.
 */
const ACCOUNT_RULE_MESSAGES: Array<[RegExp, string]> = [
  [/EMAIL_IN_USE/, "An account with this email already exists. Sign in instead, or use Continue with Google."],
  [/GOOGLE_ACCOUNT_EXISTS/, "This email already signs in with Google. Use Continue with Google."],
  [/DUPLICATE_ACCOUNTS/, "This email belongs to more than one Emerald account, so Google can't tell which to open. Sign in with your email and password, or contact support to merge them."]
];

/** The fixed message for an account-rule code in Cognito's text, if there is one. */
export function accountRuleMessage(text: string): string | null {
  for (const [pattern, message] of ACCOUNT_RULE_MESSAGES) if (pattern.test(text)) return message;
  return null;
}

/** A fixed, user-safe message for any error thrown during sign-in. */
export function friendlyAuthError(error: unknown): string {
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  if (name === "UserLambdaValidationException") {
    const message = typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : "";
    return accountRuleMessage(message) ?? "Sign-up couldn't be completed. Try again or contact support.";
  }
  const message = typeof (error as { message?: unknown } | null)?.message === "string" ? (error as { message: string }).message : "";
  // An emailed sign-in code is valid for 3 minutes; Cognito reports the lapse as NotAuthorized.
  if (name === "NotAuthorizedException" && /session.*expired|invalid session/i.test(message)) {
    return "This code has expired. Send a new code to try again.";
  }
  if (name && COGNITO_MESSAGES[name]) return COGNITO_MESSAGES[name];
  if (name === "Error" && typeof (error as { message?: unknown }).message === "string") {
    const message = (error as { message: string }).message;
    // Session-expiry and attempt-limit wording from the auth library is safe to map.
    if (/session.*expired|invalid session/i.test(message)) return "This step timed out. Start again.";
    if (/attempt limit/i.test(message)) return COGNITO_MESSAGES.LimitExceededException;
  }
  return "Something went wrong. Try again.";
}
