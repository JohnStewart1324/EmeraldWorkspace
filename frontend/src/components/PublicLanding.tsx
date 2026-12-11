import { useState } from "react";
import { ArrowRight, BarChart3, Check, FileText, Flame, Landmark, Link2, LockKeyhole, MessageSquareText, PiggyBank, Repeat, Target, Upload, WalletCards } from "lucide-react";
import { EmeraldMark } from "./EmeraldMark";
import { GoogleLogo } from "./GoogleLogo";
import { InstallAppButton } from "./InstallAppButton";
import { ScreenshotCarousel } from "./ScreenshotCarousel";
import "./PublicLanding.css";
import { SiteFooter } from "./SiteFooter";
import { annualMonthlyEquivalent, annualSavings, bestAnnualDiscountPercent, subscriptionPlans } from "../lib/plans";

/** The landing page for signed-in users; "/" opens their workspace. */
export const LANDING_PATH = "/home";

type PublicLandingProps = {
  onSignIn: () => void;
  onSignUp: () => void;
  /** Present only when Google sign-in is enabled in Cognito. */
  onGoogle?: () => void;
  /** Present when the visitor is already signed in: the page offers the workspace instead of sign-in. */
  onOpenApp?: () => void;
};

export function PublicLanding({ onSignIn, onSignUp, onGoogle, onOpenApp }: PublicLandingProps) {
  const [billing, setBilling] = useState<"month" | "year">("month");
  return (
    <div className="public-site">
      <header className="public-nav">
        <a className="public-brand" href={onOpenApp ? LANDING_PATH : "/"} aria-label="Emerald Home">
          <EmeraldMark compact />
          <span>Emerald</span>
        </a>
        <nav className="public-nav-links" aria-label="Main Navigation">
          <span className="public-nav-center">
            <a href="#features">Features</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#plans">Plans</a>
            <a className="public-nav-demo" href="/demo">Live Demo</a>
            <a href="#get-the-app">Get The App</a>
          </span>
          {onOpenApp ? (
            <button type="button" className="public-nav-signin" onClick={onOpenApp}>Open Workspace</button>
          ) : (
            <button type="button" className="public-nav-signin" onClick={onSignIn}>Sign In</button>
          )}
        </nav>
      </header>

      <main>
        <section className="public-hero">
          <div className="public-hero-copy">
            <h1>Manage Your Finances For Free With Emerald</h1>
            <p className="public-hero-description">
              Emerald Brings Investment Holdings Account Activity And Imported Statements Into One Calm Private Workspace
            </p>
            <div className="public-hero-actions">
              {onOpenApp ? (
                <button type="button" className="public-primary-button" onClick={onOpenApp}>
                  Open Your Workspace <ArrowRight size={17} aria-hidden="true" />
                </button>
              ) : (
                <button type="button" className="public-primary-button" onClick={onSignUp}>
                  Create A Free Account <ArrowRight size={17} aria-hidden="true" />
                </button>
              )}
              {onGoogle && !onOpenApp ? (
                <button type="button" className="public-google-button" onClick={onGoogle}>
                  <GoogleLogo /> Continue With Google
                </button>
              ) : null}
            </div>
          </div>

          <ScreenshotCarousel />
        </section>

        <section className="public-demo-callout" aria-labelledby="demo-callout-title">
          <div>
            <p className="public-eyebrow">No Sign Up Needed</p>
            <h2 id="demo-callout-title">Explore A Sample Workspace</h2>
            <p>Click Through A Working Example With A Brokerage Checking And Savings Account Holdings Budgets Goals And FIRE Planning All On Sample Data</p>
          </div>
          <a className="public-primary-button" href="/demo">Open The Live Demo <ArrowRight size={17} aria-hidden="true" /></a>
        </section>


        <section id="features" className="public-section public-features-section">
          <div className="public-section-heading"><p className="public-eyebrow">A Better Financial View</p><h2>Everything Important In One Place</h2><p>Emerald Turns Scattered Statements And Account Activity Into A Clear Structured View</p></div>
          <div className="public-feature-grid">
            <article><BarChart3 size={23} /><h3>Portfolio Overview</h3><p>See Investments Checking And Savings Together With Total Balance Allocation Performance And Gains Over Time</p></article>
            <article><Upload size={23} /><h3>Statement Imports</h3><p>Upload CSV PDF OFX And QFX Exports From Your Bank Or Brokerage With No Bank Login Required</p></article>
            <article><Link2 size={23} /><h3>Secure Account Linking</h3><p>Plus And Pro Can Connect Eligible Accounts Through Plaid So Balances And Activity Stay Up To Date</p></article>
            <article><WalletCards size={23} /><h3>Spending And Budgeting</h3><p>Income Spending And Transfers By Month With Categories You Can Correct And A Budget That Fits Your Pay</p></article>
            <article><Repeat size={23} /><h3>Subscription Tracking</h3><p>Recurring Charges Are Found Automatically With Price Changes Flagged And Monthly Totals At A Glance</p></article>
            <article><PiggyBank size={23} /><h3>Savings Accounts</h3><p>Track Interest Earned Your Estimated APY And How Much You Save Each Month Without Spending Clutter</p></article>
            <article><Target size={23} /><h3>Savings Goals</h3><p>Set A Target And A Date Or Monthly Amount Then Follow Your Progress As You Contribute</p></article>
            <article><Landmark size={23} /><h3>Dividend Tracking</h3><p>Review Dividend Income By Month And See How Your Investments Contribute To Your Income</p></article>
            <article><Flame size={23} /><h3>FIRE Planning</h3><p>Explore Your Path To Financial Independence With Assumptions That Are Saved To Your Account</p></article>
            <article><MessageSquareText size={23} /><h3>Emerald AI</h3><p>Ask Questions About Your Imported Data And Get General Educational Explanations With Clear Limitations</p></article>
            <article><FileText size={23} /><h3>Reports And Exports</h3><p>Email A Portfolio Report Or Export Your Data To Excel CSV Or PDF Whenever You Want</p></article>
            <article><LockKeyhole size={23} /><h3>Private And Secure</h3><p>Multi Factor Sign In Encrypted Storage And Records Visible Only To Your Account</p></article>
          </div>
        </section>

        <section id="how-it-works" className="public-section public-how-section"><div className="public-section-heading"><p className="public-eyebrow">How It Works</p><h2>From Scattered Files To A Clearer Picture</h2></div><div className="public-steps"><div><span>01</span><h3>Import Financial Data</h3><p>Statements From Selected Accounts Can Be Imported Into The Workspace</p></div><div><span>02</span><h3>Emerald Organizes The Data</h3><p>Holdings Transactions Activity And Categories Come Together In One View</p></div><div><span>03</span><h3>Review The Essentials</h3><p>Trends General Explanations And Exportable Information Remain Readily Available</p></div></div></section>

        <section id="get-the-app" className="public-section public-app-section">
          <div className="public-app-card">
            <img src="/emerald-favicon-192.png?v=4" alt="" width={88} height={88} />
            <div>
              <p className="public-eyebrow">Emerald On Your Phone</p>
              <h2>Your Workspace One Tap Away</h2>
              <p>Install Emerald on your iPhone, Android phone or computer. It opens full screen from your home screen, and you can sign in with Face ID.</p>
              <ul>
                <li><Check size={15} aria-hidden="true" />Sign in with Face ID or your fingerprint</li>
                <li><Check size={15} aria-hidden="true" />No app store download or extra account</li>
                <li><Check size={15} aria-hidden="true" />The same security and private data as the website</li>
              </ul>
              <InstallAppButton />
            </div>
          </div>
        </section>

        <section id="plans" className="public-section public-plans-section">
          <div className="public-section-heading"><p className="public-eyebrow">Simple Plans</p><h2>Start For Free, Invest Later</h2><p>Basic Keeps The Essentials Free Plus And Pro Add Room For More Accounts Imports And Insight</p></div>
          <div className="billing-interval-toggle public-billing-toggle" role="group" aria-label="Billing interval">
            <button type="button" className={billing === "month" ? "active" : ""} aria-pressed={billing === "month"} onClick={() => setBilling("month")}>Monthly</button>
            <button type="button" className={billing === "year" ? "active" : ""} aria-pressed={billing === "year"} onClick={() => setBilling("year")}>Annual <span>Save {bestAnnualDiscountPercent()}%</span></button>
          </div>
          <div className="public-plan-grid">
            {subscriptionPlans.map((plan) => {
              const annual = billing === "year" && plan.annualAmount > 0;
              return (
                <article key={plan.id} className={`public-plan-card${plan.featured ? " featured" : ""}`}>
                  <div>
                    <p className="public-plan-label">{plan.name}</p>
                    <strong>{annual ? plan.annualPrice : plan.price}</strong>
                    <small>{annual ? "Per Year" : "Per Month"}</small>
                    {annual ? (
                      <p className="public-plan-annual">
                        <span>{annualMonthlyEquivalent(plan)} / month, billed annually</span>
                        <b>Save {annualSavings(plan)} a year</b>
                      </p>
                    ) : null}
                    <p>{plan.description}</p>
                  </div>
                  <ul>{plan.features.map((feature) => <li key={feature}><Check size={15} aria-hidden="true" />{feature}</li>)}</ul>
                </article>
              );
            })}
          </div>
          <p className="public-plan-footnote">Basic is free with no card required. Plus and Pro start with a 14-day free trial: a card is required, and you can cancel anytime before the trial ends without being charged. Annual savings compare one annual payment with 12 monthly payments.</p>
          <div className="public-plans-cta">
            <button type="button" className="public-primary-button" onClick={onOpenApp ?? onSignUp}>
              {onOpenApp ? "Open Your Workspace" : "Sign Up"} <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </section>

        <section className="public-disclaimer"><p><strong>Emerald Is A Tracking And Educational Tool</strong> It Is Not A Registered Investment Adviser Broker Dealer Financial Planner Tax Adviser Or Fiduciary Emerald AI Does Not Provide Personalized Recommendations To Buy Sell Or Hold Securities</p></section>
      </main>

      <SiteFooter />
    </div>
  );
}
