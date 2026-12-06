import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { BarChart3, Check, ChevronDown, LockKeyhole, Megaphone, ShieldCheck, X, type LucideIcon } from "lucide-react";
import {
  activeAdPlatforms,
  CONSENT_EVENT,
  gpcEnabled,
  needsConsentChoice,
  PRIVACY_CHOICES_EVENT,
  saveConsent,
  sendConversion,
  startAdTracking,
  storedConsent,
  takePendingConversion,
  type ConsentChoices,
} from "../lib/adTracking";
import { trackPageView } from "../lib/analytics";
import { EmeraldMark } from "./EmeraldMark";

type CategoryId = "necessary" | "analytics" | "advertising";
type Category = { id: CategoryId; name: string; icon: LucideIcon; summary: string; details: string[] };

function categories(): Category[] {
  const platforms = activeAdPlatforms();
  return [
    {
      id: "necessary",
      name: "Necessary",
      icon: LockKeyhole,
      summary: "Keep you signed in, protect your account, and remember the choices you make here. Emerald can't work without them.",
      details: [
        "Sign-in session and security values (cleared when you close the tab)",
        "This cookie choice, kept for one year",
        "Theme, on-device budgeting data, and other preferences you set",
        "The installed app's copy of Emerald's own files (never financial data)",
      ],
    },
    {
      id: "analytics",
      name: "Analytics",
      icon: BarChart3,
      summary: "Emerald's own visit counts: which pages are opened and how many people sign up. Kept by Emerald and never shared.",
      details: [
        "A random session identifier, cleared when you close the tab",
        "Pages visited and events such as sign-ups and report exports",
        "The name of the site or tagged link that brought you here, remembered for 30 days",
        "No third-party analytics. Your IP address is stored only as a one-way hash",
      ],
    },
    {
      id: "advertising",
      name: "Advertising",
      icon: Megaphone,
      summary: "Tell ad platforms which public Emerald pages you visited after clicking an ad, and whether you signed up or bought a plan. Never used inside your workspace.",
      details: [
        platforms.length ? `In use: ${platforms.join(", ")}` : "No advertising platforms are in use right now. Your choice will apply if that changes",
        "Ad-click identifiers, device and browser details, and the platforms' own cookies",
        "Never your email, name, balances, holdings, or transactions",
        "Under California law this counts as “sharing” personal information for advertising",
      ],
    },
  ];
}

const focusableSelector = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Site-wide cookie consent. Until a visitor chooses, a small card at the bottom of the
 * page asks them to Accept or Reject non-essential cookies (equal buttons), or Customize
 * by category. The page stays usable meanwhile; nothing optional runs before a choice.
 * Customize opens a full preferences dialog. The footer's
 * "Do Not Sell or Share" link reopens the preferences later, and then they can be closed.
 * Also starts Analytics and ad tracking once (and whenever) they're allowed.
 */
export function CookieConsent() {
  const [open, setOpen] = useState(needsConsentChoice);
  const [required, setRequired] = useState(needsConsentChoice);
  const [view, setView] = useState<"prompt" | "customize">("prompt");
  const [choices, setChoices] = useState<ConsentChoices>(() => storedConsent() ?? { analytics: false, advertising: false });
  const [expanded, setExpanded] = useState<CategoryId | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const gpc = gpcEnabled();
  // The first prompt is a non-blocking bottom card; Customize is a modal dialog.
  const modal = view === "customize";

  // Start whatever the saved choice allows, now and after every change.
  useEffect(() => {
    trackPageView();
    void startAdTracking();
    const onChoice = () => {
      trackPageView();
      void startAdTracking();
    };
    window.addEventListener(CONSENT_EVENT, onChoice);
    return () => window.removeEventListener(CONSENT_EVENT, onChoice);
  }, []);

  // Footer link: reopen the preferences.
  useEffect(() => {
    const onOpen = () => {
      setChoices(storedConsent() ?? { analytics: false, advertising: false });
      setRequired(needsConsentChoice());
      setView("customize");
      setExpanded(null);
      setOpen(true);
    };
    window.addEventListener(PRIVACY_CHOICES_EVENT, onOpen);
    return () => window.removeEventListener(PRIVACY_CHOICES_EVENT, onOpen);
  }, []);

  // While the preferences dialog is open: the page behind can't be scrolled, clicked, or tabbed into.
  useEffect(() => {
    if (!open || !modal) return;
    const root = document.getElementById("root");
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    root?.setAttribute("inert", "");
    root?.setAttribute("aria-hidden", "true");
    // Focus the dialog itself, not a button, so no choice is nudged.
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      root?.removeAttribute("inert");
      root?.removeAttribute("aria-hidden");
    };
  }, [open, modal]);

  useEffect(() => {
    dialogRef.current?.scrollTo({ top: 0 });
  }, [view]);

  if (!open) return null;

  const finish = (next: ConsentChoices) => {
    saveConsent(next);
    setChoices(next);
    setRequired(false);
    setOpen(false);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (!required) setOpen(false);
      return;
    }
    if (!modal || event.key !== "Tab" || !dialogRef.current) return;
    // Keep keyboard focus inside the dialog.
    const items = [...dialogRef.current.querySelectorAll<HTMLElement>(focusableSelector)];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const links = (
    <span className="cc-links">
      <a href="/cookies" target="_blank" rel="noopener">Cookie Notice</a>
      <span aria-hidden="true">·</span>
      <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
    </span>
  );

  const reject = () => finish({ analytics: false, advertising: false });
  const accept = () => finish({ analytics: true, advertising: !gpc });

  if (!modal) {
    return createPortal(
      <div
        className="cc-bar"
        role="dialog"
        aria-modal="false"
        aria-label="Cookie choices"
        aria-describedby="cc-description"
        ref={dialogRef}
        onKeyDown={onKeyDown}
      >
        <p id="cc-description" className="cc-bar-text">
          Emerald uses essential cookies to keep you signed in and secure. With your OK, we'd also count visits and
          see which ads bring people here. Cookies never touch your financial data. {links}
        </p>
        <div className="cc-bar-actions">
          <button type="button" className="cc-bar-button" onClick={accept}><Check size={17} aria-hidden="true" />Accept</button>
          <button type="button" className="cc-bar-button" onClick={reject}><X size={17} aria-hidden="true" />Reject non-essential</button>
        </div>
        <button type="button" className="cc-bar-customize" onClick={() => setView("customize")}>Customize</button>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div className="cc-backdrop">
      <div
        className="cc-dialog cc-customize"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cc-title"
        aria-describedby="cc-description"
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onKeyDown}
      >
        <div className="cc-customize-head">
          <div>
            <p className="cc-eyebrow"><ShieldCheck size={13} aria-hidden="true" />Privacy at Emerald</p>
            <h2 id="cc-title" className="cc-title">Cookie preferences</h2>
          </div>
          <button
            type="button"
            className="cc-close"
            aria-label={required ? "Back" : "Close without changes"}
            onClick={() => (required ? setView("prompt") : setOpen(false))}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p id="cc-description" className="cc-lede">
          Choose what Emerald may use. Necessary cookies are always on. Everything else stays off unless you switch it on.
        </p>
        <div className="cc-categories">
          {categories().map((category) => {
            const Icon = category.icon;
            const locked = category.id === "necessary" || (category.id === "advertising" && gpc);
            const on = category.id === "necessary" ? true : category.id === "analytics" ? choices.analytics : choices.advertising && !gpc;
            const isOpen = expanded === category.id;
            return (
              <section key={category.id} className={`cc-category${on ? " is-on" : ""}`}>
                <div className="cc-category-row">
                  <button
                    type="button"
                    className="cc-category-toggle"
                    aria-expanded={isOpen}
                    aria-controls={`cc-details-${category.id}`}
                    onClick={() => setExpanded(isOpen ? null : category.id)}
                  >
                    <span className="cc-category-icon"><Icon size={16} aria-hidden="true" /></span>
                    <span className="cc-category-name">{category.name}</span>
                    <ChevronDown size={15} aria-hidden="true" className={`cc-chevron${isOpen ? " is-open" : ""}`} />
                  </button>
                  {category.id === "necessary" ? (
                    <span className="cc-always">Always on</span>
                  ) : (
                    <button
                      type="button"
                      role="switch"
                      className="cc-switch"
                      aria-checked={on}
                      aria-label={`${category.name} cookies`}
                      disabled={locked}
                      onClick={() => setChoices((current) => ({ ...current, [category.id]: !on }))}
                    >
                      <span className="cc-switch-thumb" />
                    </button>
                  )}
                </div>
                <p className="cc-category-summary">{category.summary}</p>
                {category.id === "advertising" && gpc ? (
                  <p className="cc-gpc">Your browser sends a Global Privacy Control signal, so advertising stays off.</p>
                ) : null}
                {isOpen ? (
                  <ul id={`cc-details-${category.id}`} className="cc-details">
                    {category.details.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
        <div className="cc-actions">
          <button type="button" className="cc-button cc-button-quiet" onClick={() => finish(choices)}>Save my choices</button>
          <button type="button" className="cc-button cc-button-outline" onClick={reject}>Reject all</button>
          <button type="button" className="cc-button cc-button-primary" onClick={accept}>Accept all</button>
        </div>
        <p className="cc-links cc-links-center">
          <a href="/cookies" target="_blank" rel="noopener">Cookie Notice</a>
          <span aria-hidden="true">·</span>
          <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
        </p>
      </div>
    </div>,
    document.body
  );
}

let handoffStarted = false;

/**
 * /welcome: fires a queued conversion (account created or plan bought) on a page
 * that shows no account data, then opens the app. Without a queued conversion,
 * consent or configured ads, it goes straight to the app.
 */
export function ConversionHandoff() {
  useEffect(() => {
    // Run once per page load, even when React mounts effects twice in development.
    if (handoffStarted) return;
    handoffStarted = true;
    let done = false;
    const openApp = () => {
      if (done) return;
      done = true;
      window.location.replace("/");
    };
    const conversion = takePendingConversion();
    window.setTimeout(openApp, 6000);
    void (async () => {
      if (conversion && (await startAdTracking())) {
        sendConversion(conversion);
        // Give the platforms' beacons a moment to leave before navigating.
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
      }
      openApp();
    })();
  }, []);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 conversion-handoff">
      <EmeraldMark />
      <p>Opening your workspace…</p>
    </div>
  );
}
