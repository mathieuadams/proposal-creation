import { ArrowRight, Boxes, ClipboardList, FileCheck2, FileStack, History, KeyRound, Layers, Lock, ShieldCheck, SlidersHorizontal, Users } from 'lucide-react';
import { getConfig } from '../config';
import { login } from '../auth';

const BENEFITS = [
  {
    icon: ClipboardList,
    title: 'Answer once, get the right sections',
    text: 'Fill in the intake form and the rules pick the approved sections that match the site: PV, BESS, MET stations, metering, SCADA scope.',
  },
  {
    icon: Layers,
    title: 'One approved library',
    text: 'Every section lives in one versioned library, organised by category and section, so proposals always use the current, reviewed content.',
  },
  {
    icon: Boxes,
    title: 'Bills of materials built in',
    text: 'Engineering sections carry their BOM from Excel, scaled by the counts on the intake form and rolled up into one combined BOM and Excel workbook.',
  },
  {
    icon: FileCheck2,
    title: 'A finished PDF in minutes',
    text: 'Cover page, table of contents, sections, appendix and combined BOM compiled into one document, with every version kept.',
  },
  {
    icon: Users,
    title: 'Built for teams',
    text: 'Several people work on the same proposal safely, with a live activity feed, clients and projects, and change checks that prevent overwrites.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Templates per product tier',
    text: 'Start from Tier 1, 2 or 3 and adjust: add or remove pages, drag to reorder, attach drawings and datasheets in the appendix.',
  },
];

const STEPS = [
  { n: '1', title: 'Intake', text: 'Describe the site and the scope.' },
  { n: '2', title: 'Pages', text: 'Apply the rules, then fine-tune the layout.' },
  { n: '3', title: 'Compile', text: 'Build the PDF and the BOM workbook.' },
  { n: '4', title: 'Issue', text: 'Download, share, and keep every version.' },
];

const TRUST = [
  { icon: Lock, title: 'Encrypted', text: 'At rest and in transit, HTTPS only.' },
  { icon: KeyRound, title: 'Invite-only access', text: 'Accounts created by admins, with role-based permissions.' },
  { icon: History, title: 'Full audit trail', text: 'Every action recorded with who and when.' },
  { icon: ShieldCheck, title: 'Private documents', text: 'Files never public; links expire after 15 minutes.' },
];

/** Public front page shown before sign-in. */
export function LandingPage() {
  const { entraEnabled, brandName, companyName } = getConfig();
  document.title = brandName;
  const signIn = () => void login(entraEnabled ? 'EntraID' : undefined);
  const otherSignIn = () => void login();
  const year = new Date().getFullYear();

  return (
    <div className="landing">
      <header className="lp-nav">
        <div className="lp-wrap lp-nav-inner">
          <div className="lp-brand">
            <div className="logo lp-logo">PB</div>
            <span>{brandName}</span>
          </div>
          <nav className="lp-links">
            <a href="#benefits">Benefits</a>
            <a href="#how">How it works</a>
            <a href="#security">Security</a>
          </nav>
          <button className="primary" onClick={signIn}>
            Sign in
          </button>
        </div>
      </header>

      <section className="lp-hero">
        <div className="lp-wrap lp-hero-grid">
          <div>
            <p className="lp-eyebrow">{companyName ? `${companyName} · ` : ''}Proposal automation</p>
            <h1 className="lp-title">Build accurate technical proposals in minutes, not days.</h1>
            <p className="lp-sub">
              {brandName} turns your approved engineering content into complete, consistent proposals: the right sections for each site, bills of materials
              that add up, and a finished PDF with every version kept.
            </p>
            <div className="lp-cta">
              <button className="primary lg" onClick={signIn}>
                {entraEnabled ? 'Sign in with Microsoft' : 'Sign in'} <ArrowRight size={18} />
              </button>
              {entraEnabled && (
                <button className="lg" onClick={otherSignIn}>
                  Other sign-in
                </button>
              )}
            </div>
            <p className="lp-note">Access is by invitation. Ask your administrator for an account.</p>
          </div>

          <div className="lp-mock" aria-hidden="true">
            <div className="lp-mock-bar">
              <span />
              <span />
              <span />
            </div>
            <div className="lp-mock-body">
              <div className="lp-mock-side">
                <div className="logo lp-logo-sm">PB</div>
                <i className="on" />
                <i />
                <i />
                <i />
              </div>
              <div className="lp-mock-main">
                <div className="lp-mock-head">
                  <b>P-2026-0014 · Seal Beach Solar + Storage</b>
                  <em>In review</em>
                </div>
                <div className="lp-mock-tabs">
                  <span>1. Intake</span>
                  <span className="on">2. Pages</span>
                  <span>3. Compile</span>
                </div>
                <div className="lp-mock-pages">
                  {['Cover', 'Contents', 'Overview', 'Architecture', 'Networks', 'MET station', 'FNE', 'Combined BOM'].map((t, i) => (
                    <div key={t} className={`lp-page ${i === 5 ? 'hl' : ''}`}>
                      <div className="lp-page-lines">
                        <i />
                        <i />
                        <i />
                      </div>
                      <small>{t}</small>
                    </div>
                  ))}
                </div>
                <div className="lp-mock-bom">
                  <div>
                    <b>Combined BOM</b>
                    <small>18 line items · 3 MET stations · 15 FNEs</small>
                  </div>
                  <span>Excel ↓</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-section" id="benefits">
        <div className="lp-wrap">
          <h2 className="lp-h2">Why teams use {brandName}</h2>
          <p className="lp-lead">Less copy-and-paste, fewer mistakes, and proposals that always reflect what engineering approved.</p>
          <div className="lp-grid">
            {BENEFITS.map((b) => (
              <div key={b.title} className="lp-card">
                <div className="lp-icon">
                  <b.icon size={22} />
                </div>
                <h3>{b.title}</h3>
                <p>{b.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-section lp-alt" id="how">
        <div className="lp-wrap">
          <h2 className="lp-h2">How it works</h2>
          <div className="lp-steps">
            {STEPS.map((s) => (
              <div key={s.n} className="lp-step">
                <span className="lp-num">{s.n}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-section" id="security">
        <div className="lp-wrap">
          <h2 className="lp-h2">Secure by design</h2>
          <p className="lp-lead">Runs entirely in a private AWS environment. Your proposals and engineering content stay yours.</p>
          <div className="lp-trust">
            {TRUST.map((t) => (
              <div key={t.title} className="lp-trust-item">
                <t.icon size={22} />
                <div>
                  <h3>{t.title}</h3>
                  <p>{t.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-final">
        <div className="lp-wrap lp-final-inner">
          <div>
            <h2>Ready to build your next proposal?</h2>
            <p>Sign in to open your proposals, the section library and the rules.</p>
          </div>
          <button className="primary lg" onClick={signIn}>
            <FileStack size={18} /> Sign in to {brandName}
          </button>
        </div>
      </section>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-inner">
          <span>
            © {year} {companyName || brandName}
          </span>
          <span>Authorised users only. Activity is recorded.</span>
        </div>
      </footer>
    </div>
  );
}
