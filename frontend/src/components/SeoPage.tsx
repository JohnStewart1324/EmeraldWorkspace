import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { EmeraldMark } from "./EmeraldMark";
import { SiteFooter } from "./SiteFooter";
import { usePageMeta } from "../lib/pageMeta";
import { CHECKED_DATE, seoPages, type SeoPage as SeoPageData } from "../lib/seoPages";

/** A public page written for one search (for example "Mint alternative"), with a way into the demo. */
export function SeoPage({ page }: { page: SeoPageData }) {
  usePageMeta(page.title, page.path, page.description);
  const related = seoPages.filter((other) => other.path !== page.path);
  return (
    <div className="legal-page seo-page">
      <header className="legal-header">
        <a className="public-brand" href="/" aria-label="Emerald Home"><EmeraldMark compact /><span>Emerald</span></a>
        <a href="/"><ArrowLeft size={15} aria-hidden="true" /> Back to Emerald</a>
      </header>
      <main className="legal-content">
        <p className="public-eyebrow">{page.eyebrow}</p>
        <h1>{page.heading}</h1>
        <p className="seo-intro">{page.intro}</p>
        <div className="seo-actions">
          <a className="public-primary-button" href="/demo">Try The Live Demo <ArrowRight size={17} aria-hidden="true" /></a>
          <a className="seo-secondary-link" href="/sign-up">Create A Free Account</a>
        </div>

        {page.comparison && page.competitor ? (
          <section>
            <h2>At A Glance</h2>
            <div className="legal-table-wrap">
              <table className="legal-table seo-table">
                <thead>
                  <tr><th scope="col"><span className="sr-only">Feature</span></th><th scope="col">Emerald</th><th scope="col">{page.competitor}</th></tr>
                </thead>
                <tbody>
                  {page.comparison.map((row) => (
                    <tr key={row.label}><th scope="row">{row.label}</th><td>{row.emerald}</td><td>{row.other}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="seo-note">
              {page.competitor} details were checked in {CHECKED_DATE} from public pricing and reviews and can change. Check their website for
              current terms. {page.competitor} is a trademark of its owner; Emerald is not affiliated with it.
            </p>
          </section>
        ) : null}

        {page.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs?.map((text) => <p key={text}>{text}</p>)}
            {section.bullets ? (
              <ul className="seo-bullets">
                {section.bullets.map((item) => <li key={item}><Check size={15} aria-hidden="true" />{item}</li>)}
              </ul>
            ) : null}
          </section>
        ))}

        <section className="seo-cta">
          <h2>See It With Sample Data First</h2>
          <p>The live demo is a working workspace with a brokerage, checking and savings account. No sign-up needed.</p>
          <div className="seo-actions">
            <a className="public-primary-button" href="/demo">Open The Live Demo <ArrowRight size={17} aria-hidden="true" /></a>
            <a className="seo-secondary-link" href="/">See Plans And Features</a>
          </div>
        </section>

        <nav className="seo-related" aria-label="Related pages">
          <h2>Related</h2>
          <ul>{related.map((other) => <li key={other.path}><a href={other.path}>{other.linkLabel}</a></li>)}</ul>
        </nav>

        <p className="seo-note">Emerald is a tracking and educational tool. It is not a registered investment adviser, broker-dealer, financial planner, tax adviser or fiduciary.</p>
      </main>
      <SiteFooter className="legal-footer" />
    </div>
  );
}
