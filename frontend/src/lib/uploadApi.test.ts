import { beforeEach, expect, it, vi } from "vitest";

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return { default: { ...actual.default, create: () => ({ post, interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) } };
});
import { getErrorMessage, importCsvFiles } from "./api";

beforeEach(() => post.mockReset());

it("splits a selection larger than the Nginx limit into individual multipart requests", async () => {
  const files = Array.from({ length: 10 }, (_, index) => new File([new Uint8Array(180_000)], `statement-${index}.pdf`));
  post.mockResolvedValue({ data: { files_processed: 1, accounts: 1, securities: 0, holdings: 0, transactions: 5, files: [] } });
  const summary = await importCsvFiles(files);
  expect(summary.files_processed).toBe(10);
  expect(summary.transactions).toBe(50);
  expect(post).toHaveBeenCalledTimes(10);
  for (const [url, form, config] of post.mock.calls) {
    expect(url).toBe("/api/import/csv");
    expect(form.getAll("files")).toHaveLength(1);
    expect(form.get("files").size).toBe(180_000);
    expect(config.headers).toBeUndefined();
  }
});

it("explains a genuinely oversized individual file rather than displaying only status 413", () => {
  const message = getErrorMessage({ isAxiosError: true, response: { status: 413, data: "nginx error page" } });
  expect(message).toContain("upload-size limit");
  expect(message).toContain("Earlier completed uploads have been kept");
  expect(message).not.toContain("Request failed with status");
});
