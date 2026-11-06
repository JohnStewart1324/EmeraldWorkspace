import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { EmptyPortfolioState } from "../components/EmptyPortfolioState";
import { BackendErrorState } from "../components/BackendErrorState";
import { portfolioLoadState } from "./portfolioLoadState";
import { validateApiTransport } from "./workspaceMode";

it("prompts new accounts to upload instead of showing an error", () => {
  expect(portfolioLoadState(false, 0, null)).toBe("empty");
  const markup = renderToStaticMarkup(<EmptyPortfolioState onImport={() => {}} onConnect={() => {}} />);
  expect(markup).toContain("Upload a statement");
  expect(markup).toContain("Connect an account");
  expect(markup).not.toContain("Could not load");
});

it("never masks a connection failure as an empty portfolio", () => {
  expect(portfolioLoadState(false, 0, "Network unavailable")).toBe("error");
  expect(portfolioLoadState(false, 2, "Refresh failed")).toBe("ready");
  expect(portfolioLoadState(true, 0, null)).toBe("loading");
});

it("does not tell website users to start a local Python server", () => {
  const markup = renderToStaticMarkup(<BackendErrorState message="Connection unavailable" onRetry={() => {}} />);
  expect(markup).toContain("Connection unavailable");
  expect(markup).not.toContain("uvicorn");
  expect(markup).toContain("does not mean your portfolio is empty");
});

it("detects mixed-content configuration before sending credentials", () => {
  expect(() => validateApiTransport("http://api.example.com", "https:")).toThrow("without HTTPS");
  expect(() => validateApiTransport("https://api.example.com", "https:")).not.toThrow();
  expect(() => validateApiTransport("http://127.0.0.1:8000", "http:")).not.toThrow();
  expect(() => validateApiTransport("/", "https:")).not.toThrow();
});
