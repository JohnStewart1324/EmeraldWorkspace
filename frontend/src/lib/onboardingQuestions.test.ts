/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ONBOARDING_QUESTIONS, onboardingLabel } from "./onboardingQuestions";

// The API rejects any question or answer id it doesn't know, so both lists must match.
const backend = readFileSync(resolve(__dirname, "../../../app/interfaces/api/routes/onboarding.py"), "utf-8");

describe("welcome questions", () => {
  it("match the ids and answer types the API accepts", () => {
    for (const question of ONBOARDING_QUESTIONS) {
      const line = backend.split("\n").find((row) => row.trim().startsWith(`"${question.id}":`));
      expect(line, question.id).toBeTruthy();
      expect(line).toContain(question.multiple ? "(True," : "(False,");
      const ids = [...line!.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]).slice(1);
      expect(ids).toEqual(question.options.map((option) => option.id));
    }
  });

  it("labels answers for the admin page", () => {
    expect(onboardingLabel("heard_from", "reddit")).toBe("Reddit");
    expect(onboardingLabel("goals", "unknown")).toBe("unknown");
  });
});
