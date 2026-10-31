export const chartTheme = {
  grid: "rgba(94, 211, 157, 0.16)",
  axis: "#9bb9ad",
  text: "#e7f7ef",
  tooltipBorder: "rgba(94, 211, 157, 0.34)",
  tooltipBg: "#10251f",
  tooltipShadow: "0 8px 28px rgba(0, 0, 0, 0.35)",
  performanceStroke: "#62d6a0",
  performanceFill: "#62d6a0",
  gainStroke: "#62d6a0",
  lossStroke: "#ff8b80",
  mutedBar: "#4c806c",
  // Data colors intentionally stay independent from the Emerald interface accent.
  allocation: ["#5d91e8", "#56b987", "#a980d4", "#d4934b", "#43b7c8", "#d86676"],
  categories: [
    "#5d91e8", "#a980d4", "#d4934b", "#56b987", "#43b7c8", "#d86676",
    "#e0ad45", "#f17b62", "#9b78d3", "#d574a7", "#7779d9", "#75bc7e"
  ]
} as const;
