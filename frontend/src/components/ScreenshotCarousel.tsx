import { useEffect, useState, type KeyboardEvent } from "react";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import "./ScreenshotCarousel.css";

/** Real screens from the public demo at /demo (made-up sample data). */
export const screenshots = [
  { src: "/landing/overview.webp", title: "Overview", alt: "Overview screen with total balance, investment, checking and savings totals and a historical value chart" },
  { src: "/landing/holdings.webp", title: "Holdings", alt: "Holdings table listing each position with quantity, price, daily change, market value and share of the account" },
  { src: "/landing/dividends.webp", title: "Dividends", alt: "Dividend income by month bar chart with last 12 months and year to date totals, above today's gain by account" },
  { src: "/landing/spending.webp", title: "Spending by category", alt: "Checking account spending by category table beside a donut chart of selected spending" },
  { src: "/landing/budgeting.webp", title: "Budgeting", alt: "Budgeting tab with monthly income, category allocations and savings goals" },
  { src: "/landing/subscriptions.webp", title: "Subscriptions", alt: "Subscriptions list with monthly total, yearly cost and upcoming recurring charges" },
  { src: "/landing/savings.webp", title: "Savings", alt: "Savings account with amount saved this month, interest earned, estimated APY and a balance chart" },
  { src: "/landing/fire.webp", title: "FIRE planner", alt: "FIRE planner showing a target number, estimated time to financial independence and editable assumptions" },
  { src: "/landing/activity.webp", title: "Activity", alt: "Activity list of trades, dividends, interest and transfers across accounts" }
] as const;

/** Product screenshots with previous and next arrows that wrap around. */
export function ScreenshotCarousel() {
  const [index, setIndex] = useState(0);
  const count = screenshots.length;
  const go = (step: number) => setIndex((current) => (current + step + count) % count);
  const slide = screenshots[index];

  // Fetch the neighbours so the next click is instant; on first load wait until
  // the page has settled so they never compete with the hero image.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const step of [1, -1]) new Image().src = screenshots[(index + step + count) % count].src;
    }, index === 0 ? 2500 : 0);
    return () => window.clearTimeout(timer);
  }, [index, count]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") { event.preventDefault(); go(-1); }
    if (event.key === "ArrowRight") { event.preventDefault(); go(1); }
  };

  return (
    <figure className="public-product-preview screenshot-carousel" aria-roledescription="carousel" aria-label="Emerald Product Screenshots" onKeyDown={onKeyDown}>
      <div className="preview-window-bar"><strong>Emerald Workspace</strong><a href="/demo">Open The Live Demo <ArrowRight size={13} aria-hidden="true" /></a></div>
      <div className="screenshot-carousel-stage">
        <img key={slide.src} src={slide.src} alt={slide.alt} width={1200} height={720} decoding="async" />
        <button type="button" className="screenshot-carousel-arrow prev" aria-label="Previous screenshot" onClick={() => go(-1)}>
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <button type="button" className="screenshot-carousel-arrow next" aria-label="Next screenshot" onClick={() => go(1)}>
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      </div>
      <figcaption aria-live="polite">
        <strong>{slide.title}</strong>
        <span>{index + 1} of {count} · Sample data</span>
      </figcaption>
    </figure>
  );
}
