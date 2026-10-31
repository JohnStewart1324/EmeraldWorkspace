import { expect, it, vi } from "vitest";
import { resolveImportFeedback, runLaunchCsvImport } from "./launchImport";
import { supportsFolderImports } from "./workspaceMode";

vi.mock("./workspaceMode", () => ({ supportsFolderImports: vi.fn(() => false) }));

it("does not display an error when the import folder has no new files", async () => {
  expect(await resolveImportFeedback({ status: "skipped", reason: "no_files" }, "Auto-imported"))
    .toEqual({ error: null, notice: null });
});

it("does not treat a missing optional watch folder as an error", async () => {
  expect(await resolveImportFeedback({ status: "skipped", reason: "no_directory" }, "Auto-imported"))
    .toEqual({ error: null, notice: null });
});

it("skips desktop folder endpoints on hosted websites", async () => {
  vi.mocked(supportsFolderImports).mockReturnValue(false);
  expect(await runLaunchCsvImport()).toEqual({ status: "skipped", reason: "hosted" });
  expect(await resolveImportFeedback({ status: "skipped", reason: "hosted" }, "Auto-imported"))
    .toEqual({ error: null, notice: null });
});

it("preserves genuine import failures", async () => {
  expect(await resolveImportFeedback({ status: "failed", message: "Invalid statement" }, "Auto-imported"))
    .toEqual({ error: "Invalid statement", notice: null });
});
