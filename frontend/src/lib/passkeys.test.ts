import { describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ callCognitoUserApi: vi.fn() }));

import { creationOptionsFromJson } from "./passkeys";

const bytes = (buffer: BufferSource) => Array.from(new Uint8Array(buffer as ArrayBuffer));

describe("creationOptionsFromJson", () => {
  const json = {
    challenge: "AQID",
    user: { id: "BAUG", name: "person@example.com", displayName: "person@example.com" },
    rp: { id: "emeraldworkspace.com", name: "Emerald" },
    pubKeyCredParams: [{ type: "public-key" as const, alg: -7 }],
    excludeCredentials: [{ id: "Bwg", type: "public-key" as const }],
    authenticatorSelection: { userVerification: "preferred" as const, residentKey: "required" as const }
  };

  it("decodes base64url challenge, user id and existing credentials", () => {
    const options = creationOptionsFromJson(json);
    expect(bytes(options.challenge)).toEqual([1, 2, 3]);
    expect(bytes(options.user.id)).toEqual([4, 5, 6]);
    expect(bytes(options.excludeCredentials![0].id)).toEqual([7, 8]);
    expect(options.rp.id).toBe("emeraldworkspace.com");
  });

  it("always requires Face ID or the device passcode", () => {
    const options = creationOptionsFromJson(json);
    expect(options.authenticatorSelection?.userVerification).toBe("required");
    expect(options.authenticatorSelection?.residentKey).toBe("required");
  });
});
