import { ArrowRight, BarChart3, Check, FileText, LockKeyhole, Sparkles, Upload, WalletCards } from "lucide-react";
import { EmeraldMark } from "./EmeraldMark";
import { subscriptionPlans } from "../lib/plans";

type PublicLandingProps = {
  onSignIn: () => void;
  onSignUp: () => void;
};

export function PublicLanding({ onSignIn, onSignUp }: PublicLandingProps) {
  return (
    <div className="public-site">
      <header className="public-nav">
        <a className="public-brand" href="/" aria-label="Emerald Home">
          <EmeraldMark compact />
          <span>Emerald</span>
        </a>
        <nav className="public-nav-links" aria-label="Main Navigation">
          <a href="#features">Features</a>
          <a href="#how-it-works">How It Works</a>
          <a href="#plans">Plans</a>
          <button type="button" className="public-nav-signin" onClick={onSignIn}>Sign In</button>
        </nav>
      </header>

      <main>
        <section className="public-hero">
          <div className="public-hero-copy">
            <p className="public-eyebrow"><Sparkles size={14} aria-hidden="true" /> Portfolio Clarity Without The Noise</p>
            <h1>See The Complete Financial Picture Clearly</h1>
            <p className="public-hero-description">
              Emerald Brings Investment Holdings Account Activity And Imported Statements Into One Calm Private Workspace
            </p>
            <div className="public-hero-actions">
              <button type="button" className="public-primary-button" onClick={onSignUp}>
                Create An Account <ArrowRight size={17} aria-hidden="true" />
              </button>
              <a className="public-secondary-link" href="#how-it-works">See How It Works</a>
            </div>
          </div>

          <div className="public-product-preview" aria-label="Emerald Product Preview">
            <div className="preview-window-bar"><strong>Emerald Workspace</strong><small>Illustrative Preview</small></div>
            <div className="preview-layout">
              <aside className="preview-accounts" aria-label="Example accounts">
                <div className="preview-account-overview">▦ &nbsp; Overview</div>
                <div className="preview-account-heading"><span>Accounts</span><span>＋</span></div>
                <div className="preview-account-item"><strong>Investments</strong></div>
                <div className="preview-account-item"><strong>Checking</strong></div>
                <div className="preview-account-item"><strong>Savings</strong></div>
              </aside>
            <div className="preview-dashboard preview-modern">
              <div className="preview-dashboard-heading"><div><small>YOUR WORKSPACE</small><h2>Portfolio Overview</h2></div><span>Example data</span></div>
              <div className="preview-tabs" aria-hidden="true"><span className="active">Overview</span><span>Budgeting</span><span>Holdings</span><span>Activity</span><span>FIRE</span></div>
              <div className="preview-metrics"><div><small>Total Balance</small><strong>$128,430</strong><em>Investments and cash</em></div><div><small>Investments</small><strong>$104,210</strong><em>Across accounts</em></div><div><small>Cash Accounts</small><strong>$24,220</strong><em>Available balances</em></div></div>
              <div className="preview-chart-title"><strong>Portfolio performance</strong><span>1M &nbsp; 3M &nbsp; 1Y</span></div>
              <div className="preview-chart"><div className="preview-chart-line" /><span className="preview-chart-label label-one">$128k</span><span className="preview-chart-label label-two">$112k</span><span className="preview-chart-label label-three">$96k</span></div>
              <div className="preview-lower-grid"><div><small>ALLOCATION</small><div className="preview-bars"><i /><i /><i /><i /></div></div><div><small>RECENT ACTIVITY</small><p>Dividend received <b>+$42.50</b></p><p>Monthly contribution <b>+$500.00</b></p></div></div>
            </div>
            </div>
          </div>
        </section>

        <section className="public-trust-strip"><span>Built For A Clearer View Of Holdings Spending And Overall Financial Position</span><span>Manual Imports Private By Account Export Anytime</span></section>

        <section id="features" className="public-section public-features-section">
          <div className="public-section-heading"><p className="public-eyebrow">A Better Financial View</p><h2>Everything Important In One Place</h2><p>Emerald Turns Scattered Statements And Account Activity Into A Clear Structured View</p></div>
          <div className="public-feature-grid">
            <article><BarChart3 size={23} /><h3>Portfolio Overview</h3><p>See Holdings Balances Allocation Performance And Gains Without Jumping Between Accounts</p></article>
            <article><Upload size={23} /><h3>Statement Imports</h3><p>Supported CSV PDF OFX And QFX Files Can Be Organized In One Workspace</p></article>
            <article><WalletCards size={23} /><h3>Account Activity</h3><p>Spending Transfers Income And Transactions Are Presented Across Imported Accounts</p></article>
            <article><BarChart3 size={23} /><h3>Dividend Tracking</h3><p>Review Dividend Income Over Time And See How Your Investments Contribute To Your Income</p></article>
            <article><Sparkles size={23} /><h3>FIRE Planning</h3><p>Explore Your Path To Financial Independence With Adjustable Savings Spending And Investment Assumptions</p></article>
            <article><Sparkles size={23} /><h3>Educational AI</h3><p>Imported Portfolios Receive General Explanations With Clear Limitations</p></article>
            <article><FileText size={23} /><h3>Useful Reports</h3><p>Exportable Reports Provide A Portable Record Of Imported Financial Information</p></article>
            <article><LockKeyhole size={23} /><h3>Privacy By Account</h3><p>Portfolio Records Are Scoped To Each Account With Secure Sign In For Hosted Users</p></article>
          </div>
        </section>

        <section id="how-it-works" className="public-section public-how-section"><div className="public-section-heading"><p className="public-eyebrow">How It Works</p><h2>From Scattered Files To A Clearer Picture</h2></div><div className="public-steps"><div><span>01</span><h3>Import Financial Data</h3><p>Statements From Selected Accounts Can Be Imported Into The Workspace</p></div><div><span>02</span><h3>Emerald Organizes The Data</h3><p>Holdings Transactions Activity And Categories Come Together In One View</p></div><div><span>03</span><h3>Review The Essentials</h3><p>Trends General Explanations And Exportable Information Remain Readily Available</p></div></div></section>

        <section id="plans" className="public-section public-plans-section"><div className="public-section-heading"><p className="public-eyebrow">Simple Plans</p><h2>Start Small Go Deeper When Needed</h2><p>Basic Keeps The Essentials Free Plus And Pro Add Room For More Accounts History Imports And Insight</p></div><div className="public-plan-grid">{subscriptionPlans.map((plan) => <article key={plan.id} className={`public-plan-card${plan.featured ? " featured" : ""}`}><div><p className="public-plan-label">{plan.name}</p><strong>{plan.price}</strong><small>Per Month</small><p>{plan.description}</p></div><ul>{plan.features.slice(0, 5).map((feature) => <li key={feature}><Check size={15} aria-hidden="true" />{feature}</li>)}</ul></article>)}</div></section>

        <section className="public-disclaimer"><p><strong>Emerald Is A Tracking And Educational Tool</strong> It Is Not A Registered Investment Adviser Broker Dealer Financial Planner Tax Adviser Or Fiduciary Emerald AI Does Not Provide Personalized Recommendations To Buy Sell Or Hold Securities</p></section>
      </main>

      <footer className="public-footer"><div><a className="public-brand" href="/"><EmeraldMark compact /><span>Emerald</span></a><p>See The Whole Picture</p></div><nav aria-label="Legal"><a href="/security">Information Security</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/cookies">Cookies</a><a href="/legal/emerald-workspace-data-retention-and-disposal-policy.pdf">Data Retention</a><a href="mailto:emeraldworkspacehelp@gmail.com">Support</a></nav><small>2026 Emerald Workspace Legal Pages Are Identified As Drafts Where Applicable</small></footer>
    </div>
  );
}
