/**
 * Select a field's whole value when it gains focus (click, tap or Tab), so
 * typing a new number replaces the old one. Clicking a field that is already
 * focused still places the caret normally, for partial edits.
 *
 * Opt a field out with `data-keep-caret` (e.g. a chat box with a draft).
 */
const SELECTABLE_TYPES = new Set(["text", "number", "search", "tel", "url", "email", "password", "date"]);

type FieldLike = {
  tagName: string;
  type?: string;
  readOnly?: boolean;
  disabled?: boolean;
  hasAttribute(name: string): boolean;
};

export function shouldSelectOnFocus(element: FieldLike | null): boolean {
  if (!element || element.tagName !== "INPUT") return false;
  if (element.readOnly || element.disabled || element.hasAttribute("data-keep-caret")) return false;
  return SELECTABLE_TYPES.has((element.type ?? "text").toLowerCase());
}

function selectAll(input: HTMLInputElement) {
  try {
    input.select();
  } catch {
    // Some input types (e.g. date in older browsers) don't support selection.
  }
}

export function installSelectOnFocus(doc: Document = document) {
  // The click that focused the field would otherwise collapse the selection
  // to a caret on mouseup, so swallow that one mouseup.
  let suppressMouseUpFor: HTMLInputElement | null = null;

  const onFocusIn = (event: FocusEvent) => {
    const target = event.target as HTMLInputElement | null;
    if (!shouldSelectOnFocus(target)) return;
    const input = target as HTMLInputElement;
    selectAll(input);
    suppressMouseUpFor = input;
    // iOS Safari applies its own caret after a tap; select again once it settles.
    window.setTimeout(() => {
      if (doc.activeElement === input) selectAll(input);
    }, 0);
  };

  const onMouseUp = (event: MouseEvent) => {
    if (suppressMouseUpFor && event.target === suppressMouseUpFor) event.preventDefault();
    suppressMouseUpFor = null;
  };

  const onFocusOut = () => {
    suppressMouseUpFor = null;
  };

  doc.addEventListener("focusin", onFocusIn);
  doc.addEventListener("mouseup", onMouseUp, true);
  doc.addEventListener("focusout", onFocusOut);
  return () => {
    doc.removeEventListener("focusin", onFocusIn);
    doc.removeEventListener("mouseup", onMouseUp, true);
    doc.removeEventListener("focusout", onFocusOut);
  };
}
