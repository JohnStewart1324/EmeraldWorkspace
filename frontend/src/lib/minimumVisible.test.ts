import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMinimumVisibility } from "./minimumVisible";

describe("createMinimumVisibility", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const changes: boolean[] = [];
    const control = createMinimumVisibility(1000, (visible) => changes.push(visible), () => Date.now());
    return { changes, control };
  };

  it("keeps a quickly finished task visible for the full minimum time", () => {
    const { changes, control } = setup();
    control.set(true);
    vi.advanceTimersByTime(150);
    control.set(false);
    expect(changes).toEqual([true]);
    vi.advanceTimersByTime(849);
    expect(changes).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([true, false]);
  });

  it("hides immediately when the task outlasted the minimum", () => {
    const { changes, control } = setup();
    control.set(true);
    vi.advanceTimersByTime(2500);
    control.set(false);
    expect(changes).toEqual([true, false]);
  });

  it("stays shown without flicker when the task restarts during the hold", () => {
    const { changes, control } = setup();
    control.set(true);
    vi.advanceTimersByTime(200);
    control.set(false);
    vi.advanceTimersByTime(300);
    control.set(true);
    vi.advanceTimersByTime(5000);
    expect(changes).toEqual([true]);
    control.set(false);
    expect(changes).toEqual([true, false]);
  });

  it("does nothing when hidden and asked to hide", () => {
    const { changes, control } = setup();
    control.set(false);
    vi.advanceTimersByTime(2000);
    expect(changes).toEqual([]);
  });
});
