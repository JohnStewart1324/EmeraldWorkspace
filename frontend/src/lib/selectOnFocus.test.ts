import { describe, expect, it } from "vitest";
import { shouldSelectOnFocus } from "./selectOnFocus";

function field(tagName: string, type?: string, extra: { readOnly?: boolean; disabled?: boolean; attrs?: string[] } = {}) {
  return { tagName, type, readOnly: extra.readOnly, disabled: extra.disabled, hasAttribute: (name: string) => (extra.attrs ?? []).includes(name) };
}

describe("shouldSelectOnFocus", () => {
  it("selects text and number inputs", () => {
    expect(shouldSelectOnFocus(field("INPUT", "number"))).toBe(true);
    expect(shouldSelectOnFocus(field("INPUT", "text"))).toBe(true);
    expect(shouldSelectOnFocus(field("INPUT"))).toBe(true);
  });

  it("leaves checkboxes, buttons, selects and text areas alone", () => {
    expect(shouldSelectOnFocus(field("INPUT", "checkbox"))).toBe(false);
    expect(shouldSelectOnFocus(field("INPUT", "range"))).toBe(false);
    expect(shouldSelectOnFocus(field("INPUT", "file"))).toBe(false);
    expect(shouldSelectOnFocus(field("SELECT"))).toBe(false);
    expect(shouldSelectOnFocus(field("TEXTAREA"))).toBe(false);
    expect(shouldSelectOnFocus(null)).toBe(false);
  });

  it("respects read-only, disabled and opted-out fields", () => {
    expect(shouldSelectOnFocus(field("INPUT", "number", { readOnly: true }))).toBe(false);
    expect(shouldSelectOnFocus(field("INPUT", "number", { disabled: true }))).toBe(false);
    expect(shouldSelectOnFocus(field("INPUT", "text", { attrs: ["data-keep-caret"] }))).toBe(false);
  });
});
