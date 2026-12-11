import { useEffect, useMemo, useRef, useState } from "react";
import { fetchFireAssumptions, saveFireAssumptions } from "../lib/api";
import { NumberInput } from "./NumberInput";
import { dollarStepper, unitStepper, type Stepper } from "../lib/numberSteps";

type Inputs = { age: number; assets: number; savings: number; spending: number; income: number; returnRate: number; inflation: number; withdrawal: number; horizon: number };
const defaults: Inputs = { age: 35, assets: 0, savings: 1000, spending: 50000, income: 0, returnRate: 7, inflation: 3, withdrawal: 4, horizon: 60 };
// stepper: how far the arrows move it (dollars by 1,000 / 100 / 10 / 1; percentages and years by 1).
const fields: { key: keyof Inputs; label: string; hint: string; min: number; max: number; step: number; stepper: Stepper }[] = [
  { key: "age", label: "Current age", hint: "Your age today", min: 0, max: 100, step: 1, stepper: unitStepper },
  { key: "assets", label: "Invested assets ($)", hint: "Assets available to fund retirement", min: 0, max: 1000000000, step: 1000, stepper: dollarStepper },
  { key: "savings", label: "Monthly investments ($)", hint: "Amount added each month until FIRE", min: 0, max: 10000000, step: 100, stepper: dollarStepper },
  { key: "spending", label: "Annual retirement spending ($)", hint: "Include taxes, healthcare and housing", min: 0, max: 100000000, step: 1000, stepper: dollarStepper },
  { key: "income", label: "Other annual retirement income ($)", hint: "Reliable income available from the start of retirement", min: 0, max: 100000000, step: 1000, stepper: dollarStepper },
  { key: "returnRate", label: "Annual investment return (%)", hint: "Before inflation; returns are not guaranteed", min: -10, max: 30, step: 0.1, stepper: unitStepper },
  { key: "inflation", label: "Annual inflation (%)", hint: "Used to express results in today's dollars", min: 0, max: 20, step: 0.1, stepper: unitStepper },
  { key: "withdrawal", label: "Withdrawal rate (%)", hint: "Annual portfolio withdrawal as a share of assets", min: 0.1, max: 10, step: 0.1, stepper: unitStepper },
  { key: "horizon", label: "Years to look ahead", hint: "Projection limit", min: 1, max: 100, step: 1, stepper: unitStepper }
];
/** Copy valid saved values onto `base`, rounded to cents (older saves held float artifacts). */
function applySaved(base: Inputs, saved: Record<string, unknown>): Inputs {
  for (const field of fields) {
    const value = saved[field.key];
    if (typeof value === "number" && Number.isFinite(value) && value >= field.min && value <= field.max) {
      base[field.key] = Math.round(value * 100) / 100;
    }
  }
  return base;
}

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

export function calculateFire(i: Inputs) {
  const target = Math.max(0, i.spending - i.income) / (i.withdrawal / 100);
  const realMonthly = Math.pow((1 + i.returnRate / 100) / (1 + i.inflation / 100), 1 / 12) - 1;
  let balance = i.assets;
  let months: number | null = balance >= target ? 0 : null;
  for (let m = 1; m <= Math.floor(i.horizon * 12); m++) {
    balance = balance * (1 + realMonthly) + i.savings;
    if (months === null && balance >= target) months = m;
  }
  return { target, months, balance, progress: target > 0 ? Math.min(100, i.assets / target * 100) : 100 };
}

export function FirePanel({ investmentValue, userScopeId }: { investmentValue: number; userScopeId: string | null }) {
  const storageKey = `emerald-fire-assumptions:${userScopeId ?? "local-user"}`;
  // Whether this device had saved assumptions before the account copy loaded.
  const hadLocalCopy = useRef(false);
  const [inputs, setInputs] = useState<Inputs>(() => {
    const initial = { ...defaults, assets: investmentValue };
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "null");
      if (!saved || typeof saved !== "object") return initial;
      hadLocalCopy.current = true;
      return applySaved(initial, saved);
    } catch { /* Use the initial assumptions if saved data is unavailable. */ }
    return initial;
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [syncState, setSyncState] = useState<"loading" | "saving" | "saved" | "device">("loading");
  const accountLoaded = useRef(false);
  const skipNextSave = useRef(true);
  const latestInputs = useRef(inputs);
  latestInputs.current = inputs;

  // This device keeps a copy so the panel opens instantly and works offline.
  useEffect(() => { try { window.localStorage.setItem(storageKey, JSON.stringify(inputs)); } catch { /* Storage may be unavailable. */ } }, [inputs, storageKey]);

  // The account copy wins; an account without one adopts this device's values.
  useEffect(() => {
    let cancelled = false;
    fetchFireAssumptions()
      .then((saved) => {
        if (cancelled) return;
        accountLoaded.current = true;
        if (saved) {
          skipNextSave.current = true;
          setInputs((current) => applySaved({ ...current }, saved));
          setSyncState("saved");
          return;
        }
        skipNextSave.current = false;
        if (hadLocalCopy.current) {
          setSyncState("saving");
          saveFireAssumptions(latestInputs.current).then(() => setSyncState("saved")).catch(() => setSyncState("device"));
        } else {
          setSyncState("saved");
        }
      })
      .catch(() => {
        if (cancelled) return;
        accountLoaded.current = true;
        skipNextSave.current = false;
        setSyncState("device");
      });
    return () => { cancelled = true; };
  }, []);

  // Save changes to the account shortly after the user stops typing.
  useEffect(() => {
    if (!accountLoaded.current) return;
    if (skipNextSave.current) { skipNextSave.current = false; return; }
    setSyncState("saving");
    const timer = window.setTimeout(() => {
      saveFireAssumptions(inputs).then(() => setSyncState("saved")).catch(() => setSyncState("device"));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [inputs]);

  // One steady line while loading and saving (no "Saving…" flicker); it changes only if
  // the account can't be reached and changes are being kept on this device instead.
  const syncMessage = syncState === "device"
    ? "Amounts are in today's dollars. Your account couldn't be reached, so changes are saved on this device for now."
    : "Amounts are in today's dollars. Your assumptions are saved to your account and follow you on every device.";
  const result = useMemo(() => calculateFire(inputs), [inputs]);
  return <div className="flex flex-col gap-5">
    <section className="surface p-6">
      <h2 className="text-xl font-semibold text-ink-900">Your path to financial independence</h2>
      <p className="mt-2 text-sm text-ink-500">Explore when your investments could support your retirement spending. Adjust the assumptions to see how your plan changes.</p>
      <div className="mt-5 grid gap-4 md:grid-cols-3">
        <div><p className="text-sm text-ink-500">Your FIRE target</p><p className="text-2xl font-semibold text-ink-900">{money(result.target)}</p></div>
        <div><p className="text-sm text-ink-500">Estimated time to FIRE</p><p className="text-2xl font-semibold text-ink-900">{result.months === null ? `Beyond ${inputs.horizon} years` : result.months === 0 ? "Already at target" : `${Math.floor(result.months / 12)} years, ${result.months % 12} months`}</p><p className="text-sm text-ink-500">{result.months !== null && result.months > 0 ? `About age ${(inputs.age + result.months / 12).toFixed(1)}` : ""}</p></div>
        <div><p className="text-sm text-ink-500">Current progress</p><p className="text-2xl font-semibold text-ink-900">{result.progress.toFixed(1)}%</p><p className="text-sm text-ink-500">Projected after {inputs.horizon} years: {money(result.balance)}</p></div>
      </div>
    </section>
    <section className="surface p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-semibold text-ink-900">Your assumptions</h3><p className="text-sm text-ink-500" aria-live="polite">{syncMessage}</p></div><button type="button" className="secondary-button" onClick={() => { setInputs({ ...defaults, assets: investmentValue }); setDrafts({}); }}>Reset assumptions</button></div>
      <div className="mt-5 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{fields.map(f => <label key={f.key} className="flex flex-col gap-1 text-sm text-ink-900"><span className="font-semibold">{f.label}</span><NumberInput className="w-full rounded border border-emerald-200 bg-transparent px-3 py-2 text-ink-900" min={f.min} max={f.max} step={f.step} stepper={f.stepper} aria-label={f.label} value={drafts[f.key] ?? inputs[f.key]} onChange={e => { const value = e.target.value; setDrafts(d => ({ ...d, [f.key]: value })); const n = Number(value); if (value !== "" && Number.isFinite(n) && n >= f.min && n <= f.max) setInputs(old => ({ ...old, [f.key]: n })); }} onBlur={() => setDrafts(d => { const next = { ...d }; delete next[f.key]; return next; })} /><span className="text-xs text-ink-500">{f.hint}</span></label>)}</div>
      <p className="mt-5 text-sm text-ink-500">The target is annual spending minus other income, divided by the withdrawal rate. The projection assumes steady returns, monthly contributions that keep pace with inflation, and income available throughout retirement. It does not model market swings, changing expenses, or taxes separately. This is an estimate, not a guarantee.</p>
    </section>
  </div>;
}
