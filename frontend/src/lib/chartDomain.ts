export function chartValueDomain(values: number[], paddingPercent = 0.3): [number, number] {
  if (!values.length) {
    return [0, 1];
  }

  const min = Math.min(...values);
  const max = Math.max(...values);

  if (min === max) {
    const pad = Math.max(Math.abs(min) * paddingPercent, 1);
    return [min - pad, max + pad];
  }

  const span = max - min;
  const pad = span * paddingPercent;
  // Never pad an all-positive series below zero (a "$-7.5k" axis looks broken).
  const lower = min >= 0 ? Math.max(0, min - pad) : min - pad;
  return [lower, max + pad];
}

export function formatChartMoneyAxis(value: number) {
  const amount = Number(value);
  if (Math.abs(amount) >= 1000) {
    return `$${(amount / 1000).toFixed(amount >= 10000 ? 0 : 1)}k`;
  }
  return `$${Math.round(amount)}`;
}

/**
 * Axis labels with enough precision for the visible range, so a narrow range
 * (e.g. $33.8k to $35.2k) does not repeat the same rounded label on every tick.
 */
export function chartMoneyAxisFormatter([min, max]: [number, number]) {
  const span = Math.abs(max - min);
  return (value: number) => {
    const amount = Number(value);
    if (Math.abs(amount) < 1000) return `$${Math.round(amount)}`;
    if (span < 300) return `$${Math.round(amount).toLocaleString("en-US")}`;
    const decimals = span >= 5000 ? 0 : span >= 500 ? 1 : 2;
    return `$${(amount / 1000).toFixed(Math.abs(amount) >= 10000 ? decimals : Math.max(decimals, 1))}k`;
  };
}
