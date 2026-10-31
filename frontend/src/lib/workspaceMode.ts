import { authRequired } from "./auth";

export function supportsFolderImports() {
  if (authRequired() || typeof window === "undefined") return false;
  return window.location.protocol === "file:" ||
    ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}

export function validateApiTransport(apiBaseUrl: string, pageProtocol: string) {
  if (pageProtocol === "https:" && /^http:\/\//i.test(apiBaseUrl)) {
    throw new Error("The website cannot connect because its API is configured without HTTPS. This is a server configuration issue, not missing portfolio data.");
  }
}
