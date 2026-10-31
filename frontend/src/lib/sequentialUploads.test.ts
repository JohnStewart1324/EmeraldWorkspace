import { expect, it, vi } from "vitest";
import { StatementUploadError, uploadStatementsSequentially } from "./sequentialUploads";
import type { CsvImportSummary } from "../types/import";

function result(name: string): CsvImportSummary {
  return {
    files_processed: 1, accounts: 1, securities: 0, holdings: 0, transactions: 10,
    files: [{ file_name: name, kind: "chase_checking_pdf", accounts: 1, securities: 0, holdings: 0, transactions: 10 }]
  };
}

it("uploads one file at a time in the selected order", async () => {
  let active = 0;
  let maximumActive = 0;
  const order: string[] = [];
  const files = [{ name: "january.pdf" }, { name: "february.pdf" }, { name: "march.pdf" }];
  const summary = await uploadStatementsSequentially(files, async (file) => {
    active++;
    maximumActive = Math.max(maximumActive, active);
    order.push(file.name);
    await Promise.resolve();
    active--;
    return result(file.name);
  });
  expect(maximumActive).toBe(1);
  expect(order).toEqual(files.map(file => file.name));
  expect(summary.files_processed).toBe(3);
  expect(summary.transactions).toBe(30);
  expect(summary.accounts).toBe(1);
});

it("reports the current file and total", async () => {
  const progress = vi.fn();
  await uploadStatementsSequentially([{ name: "a.pdf" }, { name: "b.pdf" }], async file => result(file.name), progress);
  expect(progress.mock.calls).toEqual([
    [{ current: 1, total: 2, fileName: "a.pdf" }],
    [{ current: 2, total: 2, fileName: "b.pdf" }]
  ]);
});

it("retains completed imports and leaves only failed/unattempted files to retry", async () => {
  const files = [{ name: "a.pdf" }, { name: "b.pdf" }, { name: "c.pdf" }];
  const failure = new Error("413");
  const upload = vi.fn(async (file: {name: string}) => {
    if (file.name === "b.pdf") throw failure;
    return result(file.name);
  });
  const error = await uploadStatementsSequentially(files, upload).catch(error => error);
  expect(error).toBeInstanceOf(StatementUploadError);
  expect(error.completedCount).toBe(1);
  expect(error.summary.files_processed).toBe(1);
  expect(error.remainingFiles).toEqual(files.slice(1));
  expect(error.failedFile).toBe(files[1]);
  expect(error.cause).toBe(failure);
  expect(upload).toHaveBeenCalledTimes(2);
});

it("keeps the full selection when the first request fails", async () => {
  const files = [{ name: "a.pdf" }, { name: "b.pdf" }];
  const error = await uploadStatementsSequentially(files, async () => { throw new Error("offline"); }).catch(error => error);
  expect(error.remainingFiles).toEqual(files);
  expect(error.summary.files_processed).toBe(0);
});

it("does not count skipped duplicate files as newly imported", async () => {
  const duplicate = { ...result("duplicate.pdf"), files_processed: 0, accounts: 0, transactions: 0, files: [] };
  const summary = await uploadStatementsSequentially([{ name: "a.pdf" }, { name: "duplicate.pdf" }], async file =>
    file.name === "duplicate.pdf" ? duplicate : result(file.name));
  expect(summary.files_processed).toBe(1);
  expect(summary.files).toHaveLength(1);
});

it("makes no request for an empty selection", async () => {
  const upload = vi.fn();
  expect((await uploadStatementsSequentially([], upload)).files_processed).toBe(0);
  expect(upload).not.toHaveBeenCalled();
});
