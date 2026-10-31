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
        <a className="public-brand" href="/" aria-label="Emerald home">
          <EmeraldMark compact />
          <span>Emerald</span>
        </a>
        <nav className="public-nav-links" aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#how-it-works">How it works</a>
          <a href="#plans">Plans</a>
          <button type="button" className="public-nav-signin" onClick={onSignIn}>Sign in</button>
        </nav>
      </header>

      <main>
        <section className="public-hero">
          <div className="public-hero-copy">
            <p className="public-eyebrow"><Sparkles size={14} aria-hidden="true" /> Portfolio clarity, without the noise</p>
            <h1>See your whole financial picture clearly.</h1>
            <p className="public-hero-description">
              Emerald brings your investment holdings, account activity, and imported statements into one calm, private workspace.
            </p>
            <div className="public-hero-actions">
              <button type="button" className="public-primary-button" onClick={onSignUp}>
                Create your account <ArrowRight size={17} aria-hidden="true" />
              </button>
              <a className="public-secondary-link" href="#how-it-works">See how it works</a>
            </div>
            <p className="public-hero-note"><LockKeyhole size={14} aria-hidden="true" /> Your data stays separated by account.</p>
          </div>

          <div className="public-product-preview" aria-label="Emerald product preview">
            <div className="preview-window-bar"><span /><span /><span /><strong>Emerald overview</strong></div>
            <div className="preview-window-body">
              <div className="preview-sidebar">
                <div className="preview-logo"><EmeraldMark compact /></div>
                <span className="preview-sidebar-active">Overview</span>
                <span>Activity</span>
                <span>Accounts</span>
                <span>Reports</span>
              </div>
              <div className="preview-dashboard">
                <div className="preview-dashboard-heading"><div><small>PORTFOLIO OVERVIEW</small><h2>Your financial picture</h2></div><span>Oct 2026</span></div>
                <div className="preview-metrics"><div><small>Total balance</small><strong>$128,430</strong><em>+8.4%</em></div><div><small>Investments</small><strong>$104,210</strong><em>+6.1%</em></div><div><small>Cash accounts</small><strong>$24,220</strong><em>+2.8%</em></div></div>
                <div className="preview-chart"><div className="preview-chart-line" /><span className="preview-chart-label label-one">$128k</span><span className="preview-chart-label label-two">$112k</span><span className="preview-chart-label label-three">$96k</span></div>
                <div className="preview-lower-grid"><div><small>ALLOCATION</small><div className="preview-bars"><i /><i /><i /><i /></div></div><div><small>RECENT ACTIVITY</small><p>Monthly statement imported <b>Today</b></p><p>Portfolio refreshed <b>2d ago</b></p></div></div>
              </div>
            </div>
          </div>
        </section>

        <section className="public-trust-strip"><span>Built for a clearer view of what you own, what you spend, and where you stand.</span><span>Manual imports · Private by account · Export anytime</span></section>

        <section id="features" className="public-section public-features-section">
          <div className="public-section-heading"><p className="public-eyebrow">A better financial view</p><h2>Everything important, in one place.</h2><p>Emerald turns scattered statements and account activity into a view you can actually understand.</p></div>
          <div className="public-feature-grid">
            <article><BarChart3 size={23} /><h3>Portfolio overview</h3><p>See holdings, balances, allocation, performance, and gains without jumping between accounts.</p></article>
            <article><Upload size={23} /><h3>Statement imports</h3><p>Bring in supported CSV, PDF, OFX, and QFX files. Emerald organizes the details for you.</p></article>
            <article><WalletCards size={23} /><h3>Account activity</h3><p>Understand spending, transfers, income, and transactions across your imported accounts.</p></article>
            <article><Sparkles size={23} /><h3>Educational AI</h3><p>Ask questions about your imported portfolio and receive general explanations with clear limitations.</p></article>
            <article><FileText size={23} /><h3>Useful reports</h3><p>Export your data and create a portable record of the financial information you imported.</p></article>
            <article><LockKeyhole size={23} /><h3>Privacy by account</h3><p>Your portfolio records are scoped to your account, with secure sign-in for hosted users.</p></article>
          </div>
        </section>

        <section id="how-it-works" className="public-section public-how-section"><div className="public-section-heading"><p className="public-eyebrow">How it works</p><h2>From scattered files to a clearer picture.</h2></div><div className="public-steps"><div><span>01</span><h3>Bring your data</h3><p>Import statements from the accounts you want to understand.</p></div><div><span>02</span><h3>Let Emerald organize it</h3><p>Holdings, transactions, activity, and categories come together in one view.</p></div><div><span>03</span><h3>See what matters</h3><p>Review your trends, ask questions, and export your information whenever you need it.</p></div></div></section>

        <section id="plans" className="public-section public-plans-section"><div className="public-section-heading"><p className="public-eyebrow">Simple plans</p><h2>Start small. Go deeper when you need to.</h2><p>Basic keeps the essentials free. Plus and Pro add room for more accounts, history, imports, and insight.</p></div><div className="public-plan-grid">{subscriptionPlans.map((plan) => <article key={plan.id} className={`public-plan-card${plan.featured ? " featured" : ""}`}><div><p className="public-plan-label">{plan.name}</p><strong>{plan.price}</strong><small>/ month</small><p>{plan.description}</p></div><ul>{plan.features.slice(0, 5).map((feature) => <li key={feature}><Check size={15} aria-hidden="true" />{feature}</li>)}</ul></article>)}</div></section>

        <section className="public-disclaimer"><p><strong>Emerald is a tracking and educational tool.</strong> It is not a registered investment adviser, broker-dealer, financial planner, tax adviser, or fiduciary. Emerald AI does not provide personalized recommendations to buy, sell, or hold securities.</p></section>
      </main>

      <footer className="public-footer"><div><a className="public-brand" href="/"><EmeraldMark compact /><span>Emerald</span></a><p>See the whole picture.</p></div><nav aria-label="Legal"><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/cookies">Cookies</a><a href="mailto:support@emeraldworkspace.com">Support</a></nav><small>© 2026 Emerald. Draft policies require legal review before launch.</small></footer>
    </div>
  );
}
