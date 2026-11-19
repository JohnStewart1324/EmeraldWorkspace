import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { ImportPanel, SelectedImportFiles } from "./ImportPanel";

afterEach(() => vi.unstubAllGlobals());

it("keeps every selected file in a bounded, keyboard-scrollable list", () => {
  const files = Array.from({ length: 40 }, (_, i) => ({
    name: `statement-${i}.pdf`, size: 1024, lastModified: i
  }));
  const html = renderToStaticMarkup(<SelectedImportFiles files={files} />);
  expect(html.match(/<li /g)).toHaveLength(40);
  expect(html).toContain("statement-39.pdf");
  expect(html).toContain("max-h-48");
  expect(html).toContain("overflow-y-auto");
  expect(html).toContain('aria-label="Selected files"');
  expect(html).toContain('tabindex="0"');
});

it("does not display an empty selected-file list", () => {
  expect(renderToStaticMarkup(<SelectedImportFiles files={[]} />)).toBe("");
});

it("constrains the dialog and keeps its actions outside the scrolling body", () => {
  vi.stubGlobal("window", {});
  const html = renderToStaticMarkup(<ImportPanel open onClose={() => {}} onImported={async () => {}} />);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('aria-modal="true"');
  expect(html).toContain("import-dialog surface flex");
  expect(html).toContain("import-dialog-body min-h-0 flex-1");
  // Footer: a two-column grid on phones (Import full width first), a wrapping row from sm up.
  expect(html).toContain("import-dialog-footer grid shrink-0 grid-cols-2");
  expect(html).toContain("sm:flex sm:flex-wrap");
  expect(html).toContain("Import Selected Files");
  expect(html).toContain('title="Close import"');
});
