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
  return [min - pad, max + pad];
}

export function formatChartMoneyAxis(value: number) {
  const amount = Number(value);
  if (Math.abs(amount) >= 1000) {
    return `$${(amount / 1000).toFixed(amount >= 10000 ? 0 : 1)}k`;
  }
  return `$${Math.round(amount)}`;
}
