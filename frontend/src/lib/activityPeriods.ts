export type ActivityPeriod = "daily" | "weekly" | "monthly" | "quarterly" | "yearly" | "ytd";

export type ActivityPeriodOption = {
  id: ActivityPeriod;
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

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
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
  selectedMonth: string | null = null
): ActivityDateRange | null {
  if (period === "monthly") {
    if (!selectedMonth) {
      return null;
    }
    return getCalendarMonthRange(selectedMonth);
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
