export type ActivityPeriod = "daily" | "weekly" | "monthly" | "quarterly" | "yearly" | "ytd" | "custom";
export type PerformancePeriod = "1m" | "ytd" | "1y" | "3y" | "5y";

export type ActivityPeriodOption = {
  id: ActivityPeriod;
  label: string;
};

export type PerformancePeriodOption = {
  id: PerformancePeriod;
  label: string;
};

export const activityPeriodOptions: ActivityPeriodOption[] = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "quarterly", label: "Quarterly" },
  { id: "yearly", label: "Yearly" },
  { id: "ytd", label: "YTD" }
];

export const performancePeriodOptions: PerformancePeriodOption[] = [
  { id: "1m", label: "1M" },
  { id: "ytd", label: "YTD" },
  { id: "1y", label: "1Y" },
  { id: "3y", label: "3Y" },
  { id: "5y", label: "5Y" }
];

export type ActivityDateRange = {
  startDate: string;
  endDate: string;
};

export type ActivityMonthOption = {
  id: string;
  label: string;
  start_date: string;
  end_date: string;
};

export function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function todayDateKey(referenceDate = new Date()) {
  return formatLocalDate(referenceDate);
}

export function currentQuarterKey(referenceDate = new Date()) {
  return `${referenceDate.getFullYear()}-Q${Math.floor(referenceDate.getMonth() / 3) + 1}`;
}

export function currentYearKey(referenceDate = new Date()) {
  return String(referenceDate.getFullYear());
}

export function quarterKeyForMonth(monthKey: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return null;
  return `${match[1]}-Q${Math.floor((Number(match[2]) - 1) / 3) + 1}`;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function getCalendarMonthRange(monthKey: string): ActivityDateRange {
  const [year, month] = monthKey.split("-").map(Number);
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0);
  return {
    startDate: formatLocalDate(start),
    endDate: formatLocalDate(end)
  };
}

export function getActivityPeriodRange(
  period: ActivityPeriod,
  referenceDate = new Date(),
  selectedMonth: string | null = null,
  selectedDate: string | null = null,
  selectedQuarter: string | null = null,
  selectedYear: string | null = null,
  selectedCustomRange: ActivityDateRange | null = null
): ActivityDateRange | null {
  if (period === "custom") {
    if (!selectedCustomRange || selectedCustomRange.startDate > selectedCustomRange.endDate) {
      return null;
    }
    return selectedCustomRange;
  }
  if (period === "monthly") {
    if (!selectedMonth) {
      return null;
    }
    return getCalendarMonthRange(selectedMonth);
  }

  if (period === "daily" && selectedDate) {
    return { startDate: selectedDate, endDate: selectedDate };
  }

  if (period === "weekly" && selectedDate) {
    const selected = new Date(`${selectedDate}T00:00:00`);
    const mondayOffset = (selected.getDay() + 6) % 7;
    const start = new Date(selected);
    start.setDate(selected.getDate() - mondayOffset);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { startDate: formatLocalDate(start), endDate: formatLocalDate(end) };
  }

  if (period === "quarterly" && selectedQuarter) {
    const match = /^(\d{4})-Q([1-4])$/.exec(selectedQuarter);
    if (match) {
      const year = Number(match[1]);
      const quarter = Number(match[2]);
      return {
        startDate: formatLocalDate(new Date(year, (quarter - 1) * 3, 1)),
        endDate: formatLocalDate(new Date(year, quarter * 3, 0))
      };
    }
  }

  if (period === "yearly" && selectedYear && /^\d{4}$/.test(selectedYear)) {
    const year = Number(selectedYear);
    return {
      startDate: formatLocalDate(new Date(year, 0, 1)),
      endDate: formatLocalDate(new Date(year, 11, 31))
    };
  }

  const end = startOfDay(referenceDate);
  const start = new Date(end);

  switch (period) {
    case "daily":
      break;
    case "weekly":
      start.setDate(start.getDate() - 6);
      break;
    case "quarterly":
      start.setDate(start.getDate() - 89);
      break;
    case "yearly":
      start.setDate(start.getDate() - 364);
      break;
    case "ytd":
      start.setMonth(0, 1);
      break;
  }

  return {
    startDate: formatLocalDate(start),
    endDate: formatLocalDate(end)
  };
}

export function formatMonthLabel(monthKey: string) {
  const date = new Date(`${monthKey}-02T00:00:00`);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(date);
}

export function formatActivityPeriodRange(range: ActivityDateRange) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
  const start = formatter.format(new Date(`${range.startDate}T00:00:00`));
  const end = formatter.format(new Date(`${range.endDate}T00:00:00`));
  return `${start} – ${end}`;
}
