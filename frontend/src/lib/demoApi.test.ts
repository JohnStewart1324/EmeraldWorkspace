import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InternalAxiosRequestConfig } from "axios";

const sample = {
  batch: { data_source: "demo", accounts: [{ id: "chk" }], dashboards: { all: { last_updated_at: "2026-11-17T20:26:00" } } },
  transactions: [
    { id: "t1", account_id: "chk", trade_date: "2026-11-17", description: "PANERA", category: "eating_out" },
    { id: "t2", account_id: "chk", trade_date: "2026-10-30", description: "PANERA", category: "eating_out" },
    { id: "t3", account_id: "brk", trade_date: "2026-10-02", description: "BUY VTI", category: null }
  ],
  checking_statements: {},
  recurring: {},
  fire: { assumptions: { age: 35 }, updated_at: null },
  goals: []
};

function request(method: string, url: string, params?: Record<string, unknown>, data?: unknown) {
  return { method, url, params, data: data === undefined ? undefined : JSON.stringify(data), headers: {} } as unknown as InternalAxiosRequestConfig;
}

async function loadAdapter() {
  vi.resetModules();
  return (await import("./demoApi")).demoAdapter;
}

describe("demo API", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(sample))));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("serves the sample data unchanged on the day it was recorded", async () => {
    vi.setSystemTime(new Date(2026, 10, 18, 12));
    const demoAdapter = await loadAdapter();
    const response = await demoAdapter(request("get", "/api/portfolio/transactions", { account_id: "chk" }));
    expect(response.data.map((item: { trade_date: string }) => item.trade_date)).toEqual(["2026-11-17", "2026-10-30"]);
  });

  it("moves dates forward so the demo stays current", async () => {
    vi.setSystemTime(new Date(2027, 2, 5, 12)); // 107 days later
    const demoAdapter = await loadAdapter();
    const rows = (await demoAdapter(request("get", "/api/portfolio/transactions", { start_date: "2027-03-01" }))).data;
    expect(rows).toEqual([expect.objectContaining({ id: "t1", trade_date: "2027-03-04" })]);
    const months = (await demoAdapter(request("get", "/api/portfolio/activity-months", { account_id: "chk" }))).data;
    expect(months[0]).toEqual({ id: "2027-03", label: "March 2027", start_date: "2027-03-01", end_date: "2027-03-31" });
    const batch = (await demoAdapter(request("get", "/api/portfolio/dashboard/batch"))).data;
    expect(batch.dashboards.all.last_updated_at).toBe("2027-03-04T20:26:00");
  });

  it("keeps Emerald AI and account actions switched off", async () => {
    vi.setSystemTime(new Date(2026, 10, 18, 12));
    const demoAdapter = await loadAdapter();
    await expect(demoAdapter(request("post", "/api/portfolio/chat", undefined, { message: "hi" })))
      .rejects.toMatchObject({ response: { status: 403, data: { detail: expect.stringContaining("Emerald AI is turned off") } } });
    await expect(demoAdapter(request("post", "/api/integrations/fidelity/sync")))
      .rejects.toMatchObject({ response: { status: 403 } });
    await expect(demoAdapter(request("delete", "/api/portfolio/data")))
      .rejects.toMatchObject({ response: { status: 403 } });
  });

  it("lets visitors recategorize merchants in memory", async () => {
    vi.setSystemTime(new Date(2026, 10, 18, 12));
    const demoAdapter = await loadAdapter();
    const result = await demoAdapter(request("post", "/api/portfolio/transactions/t1/category", undefined, { category: "groceries" }));
    expect(result.data).toEqual({ merchant: "PANERA", category: "groceries", updated_transactions: 2 });
    const rows = (await demoAdapter(request("get", "/api/portfolio/transactions"))).data;
    expect(rows.filter((item: { category: string }) => item.category === "groceries")).toHaveLength(2);
  });
});
