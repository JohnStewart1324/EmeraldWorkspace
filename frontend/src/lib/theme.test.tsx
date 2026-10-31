import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmeraldMark } from "../components/EmeraldMark";
import { SignInScreen } from "../components/SignInScreen";
import { chartTheme } from "./theme";

describe("Emerald visual identity", () => {
  it("uses the shared crystal mark on the sign-in page", () => {
    const page = renderToStaticMarkup(<SignInScreen />);
    expect(page).toContain("emerald-mark");
    expect(page).toContain("Welcome to Emerald");
    expect(page).toContain("Sign in to your account");
    expect(page).toContain("Create an account");
  });

  it("preserves the disabled authentication state", () => {
    const page = renderToStaticMarkup(<SignInScreen busy />);
    expect(page.match(/disabled=""/g)).toHaveLength(2);
    expect(page).toContain("Opening secure sign-in…");
  });

  it("keeps authentication errors visible and announced", () => {
    const page = renderToStaticMarkup(<SignInScreen error="Please try signing in again." />);
    expect(page).toContain('role="alert"');
    expect(page).toContain("Please try signing in again.");
  });

  it("keeps decorative crests out of the accessibility tree", () => {
    const crest = renderToStaticMarkup(<EmeraldMark compact />);
    expect(crest).toContain('aria-hidden="true"');
    expect(crest).toContain("emerald-mark-compact");
  });

  it("keeps interface accents separate from distinct chart data colors", () => {
    expect(chartTheme.gainStroke).toBe(chartTheme.performanceStroke);
    expect(chartTheme.allocation[0]).not.toBe(chartTheme.performanceStroke);
    expect(chartTheme.categories[0]).not.toBe(chartTheme.performanceStroke);
    expect(chartTheme.lossStroke).not.toBe(chartTheme.gainStroke);
    expect(new Set(chartTheme.allocation).size).toBe(chartTheme.allocation.length);
    expect(new Set(chartTheme.categories).size).toBe(chartTheme.categories.length);
  });
});
