import { describe, expect, it } from "vitest";
import { cleanSource, sourceFromLanding } from "./analytics";

describe("traffic source", () => {
  it("prefers a ?ref= or utm_source tag", () => {
    expect(sourceFromLanding("?ref=reddit-sideproject", "https://www.google.com/")).toBe("reddit-sideproject");
    expect(sourceFromLanding("?utm_source=HackerNews", "")).toBe("hackernews");
    // Ads without a ?ref= tag are still credited from the platform's click ID.
    expect(sourceFromLanding("?rdt_cid=5466859569718326263", "")).toBe("reddit-ads");
    expect(sourceFromLanding("?gclid=abc", "https://www.google.com/")).toBe("google-ads");
    expect(sourceFromLanding("?ref=reddit-ads-investors&rdt_cid=1", "")).toBe("reddit-ads-investors");
  });

  it("names well-known referring sites", () => {
    expect(sourceFromLanding("", "https://old.reddit.com/r/SideProject/comments/abc")).toBe("reddit");
    expect(sourceFromLanding("", "https://news.ycombinator.com/item?id=1")).toBe("hackernews");
    expect(sourceFromLanding("", "https://www.google.co.uk/")).toBe("google");
    expect(sourceFromLanding("", "https://t.co/xyz")).toBe("x");
    expect(sourceFromLanding("", "https://www.producthunt.com/posts/emerald-workspace")).toBe("producthunt");
  });

  it("keeps only the host for other sites and ignores Emerald's own sign-in and payment hops", () => {
    expect(sourceFromLanding("", "https://blog.example.com/post?id=7")).toBe("blog.example.com");
    expect(sourceFromLanding("", "https://auth.emeraldworkspace.com/oauth2/idpresponse")).toBeNull();
    expect(sourceFromLanding("", "https://checkout.stripe.com/c/pay")).toBeNull();
    expect(sourceFromLanding("", "")).toBeNull();
  });

  it("cleans tags to what the server accepts", () => {
    expect(cleanSource("  Reddit Side/Project! ")).toBe("reddit-side-project-");
    expect(cleanSource("<script>")).toBe("script-");
    expect(cleanSource("---")).toBeNull();
    expect(cleanSource("a".repeat(100))).toHaveLength(80);
  });
});
