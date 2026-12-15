import { useMemo, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';

interface Topic {
  id: string;
  title: string;
  /** Plain text used by the search box. */
  keywords: string;
  body: ReactNode;
}

const TOPICS: Topic[] = [
  {
    id: 'overview',
    title: 'Overview and roles',
    keywords: 'start how it works roles admin user viewer sign in password',
    body: (
      <>
        <p>
          The Proposal Builder assembles customer proposals from an approved library of sections. You answer the intake form, the rules pick the right sections, you
          adjust the page layout, and the tool compiles one PDF with a generated cover, a table of contents and a combined bill of materials.
        </p>
        <h4>The flow</h4>
        <ol>
          <li>
            <b>Proposals</b> — create a proposal for a client and project.
          </li>
          <li>
            <b>1. Intake</b> — answer the questions about the site and the scope.
          </li>
          <li>
            <b>2. Pages, appendix and preview</b> — apply the rules, add or remove sections and pages, add appendix documents, preview the result.
          </li>
          <li>
            <b>3. Compile, versions and export</b> — compile a frozen version, download the PDF, the BOM Excel or individual sections.
          </li>
        </ol>
        <h4>Roles</h4>
        <table className="grid">
          <tbody>
            <tr>
              <td>
                <b>Viewer</b>
              </td>
              <td>Reads proposals, the library and the rules. Cannot change anything.</td>
            </tr>
            <tr>
              <td>
                <b>User</b>
              </td>
              <td>Creates and edits proposals: intake, pages, appendix, compile, export.</td>
            </tr>
            <tr>
              <td>
                <b>Admin</b>
              </td>
              <td>Everything a user can do, plus the section library, templates, rule creation, intake fields, categories and user accounts.</td>
            </tr>
          </tbody>
        </table>
        <h4>Signing in</h4>
        <p>
          Accounts are created by an admin (see <a href="#users">Users</a>). The first sign-in uses the temporary password from the admin or from the invitation
          email; you then choose your own password. If you forget it, ask an admin to reset it.
        </p>
      </>
    ),
  },
  {
    id: 'proposals',
    title: 'Proposals',
    keywords: 'list new proposal client project search status activity feed',
    body: (
      <>
        <p>The Proposals page lists every proposal with its number, name, client · project, owner, status and last update.</p>
        <ul>
          <li>
            <b>Search</b> by number, name, client, project or owner, and filter by client.
          </li>
          <li>
            <b>New proposal</b> — give it a name, choose or create the client and project, and pick a <a href="#templates">template</a> (the product tier).
            The template sets the starting sections and the rule set. Each proposal gets a number such as P-2026-0014.
          </li>
          <li>
            <b>Activity</b> — the live feed on the right shows what people are doing across all proposals.
          </li>
          <li>
            <b>Status</b> — Draft, In review, Issued or Archived. Change it from the proposal header.
          </li>
        </ul>
        <p>Several people can work on the same proposal. If someone saved a change after you opened it, you are asked to reload before your change is saved, so nothing is overwritten silently.</p>
      </>
    ),
  },
  {
    id: 'intake',
    title: '1. Intake form',
    keywords: 'intake questions answers autosave pv bess met fne meter scada required',
    body: (
      <>
        <p>The intake form collects the facts that drive the proposal. It is split into sections: Proposal, General, Utility and interconnection, PV, BESS, Field network enclosures, MET stations, Metering, SCADA system, SCADA functionality and Other project details.</p>
        <ul>
          <li>
            <b>Saving</b> — answers save automatically a moment after you type or click. There is no save button.
          </li>
          <li>
            <b>PV and BESS sections</b> appear only when the site type includes PV or BESS.
          </li>
          <li>
            <b>Counts matter</b> — numbers such as Number of MET stations or Total number of PV/BESS FNEs multiply the bills of materials of the matching sections.
          </li>
          <li>
            <b>Required answers</b> are checked when you compile; the compile tells you which ones are missing.
          </li>
          <li>
            <b>Export intake JSON</b> downloads the answers, for example to share or archive them.
          </li>
        </ul>
        <p>
          Admins change the questions in <a href="#rules">Rule creation › Intake fields</a>.
        </p>
      </>
    ),
  },
  {
    id: 'pages',
    title: '2. Pages, appendix and preview',
    keywords: 'layout pages apply rules drag reorder add section appendix text page upload cover table of contents bom project number excel preview save layout update version',
    body: (
      <>
        <p>This tab is the page layout of the proposal: every page, in order, from the library and the appendix.</p>
        <h4>Building the layout</h4>
        <ul>
          <li>
            <b>Apply intake form rules</b> — the rule set picks the sections that match the intake answers. You see what will be added and removed before it is applied.
          </li>
          <li>
            <b>Template</b> — switching the template (product tier) loads its starting sections.
          </li>
          <li>
            <b>Add sections</b> from the library panel: add a whole section or only some pages (e.g. 1-5, 23-42), or drag pages into the layout.
          </li>
          <li>
            <b>Reorder</b> by dragging a section or a page, or with the up/down arrows. Remove pages with the trash icon.
          </li>
          <li>Each section and page can be added only once.</li>
          <li>
            <b>Newer versions</b> — when a section in the library has a newer version, a banner offers to update one section or all of them.
          </li>
          <li>
            <b>Save layout</b> stores the changes. Unsaved changes are flagged under the layout.
          </li>
        </ul>
        <h4>Appendix</h4>
        <p>Upload PDFs (drawings, datasheets, clarifications) or write a text page directly. Appendix documents belong to this proposal only and are versioned when you edit them.</p>
        <h4>Generated pages</h4>
        <ul>
          <li>
            <b>Generated cover page</b> — title, customer, project name, project number, location, proposal number and version, and key dates from the intake form.
          </li>
          <li>
            <b>Generated table of contents</b> — every section and appendix document with its page number. Page numbers count the cover and the contents pages.
          </li>
          <li>
            <b>Combined BOM</b> — Not included, At the top, or In the appendix. See <a href="#bom">Bills of materials</a>.
          </li>
        </ul>
        <p>New proposals start with the cover and table of contents switched on. If a template also includes the library cover or contents pages, remove those so they do not appear twice.</p>
        <h4>Project number and BOM Excel</h4>
        <p>
          Type the <b>Project #</b> next to the BOM controls. It is saved when you leave the box and appears on the cover. The <b>Excel</b> button downloads the BOM
          as <i>BOM - project name - project number.xlsx</i>; it asks for the project number first.
        </p>
        <h4>Preview</h4>
        <p>
          <b>Combine preview</b> builds the whole PDF in your browser, with the cover, contents and BOM, so you can check it before compiling. Very large proposals
          are compiled on the next tab instead.
        </p>
      </>
    ),
  },
  {
    id: 'versions',
    title: '3. Compile, versions and export',
    keywords: 'compile version download pdf extract section export bom excel frozen',
    body: (
      <>
        <ul>
          <li>
            <b>Compile</b> freezes the intake answers and the layout into a new version and builds the final PDF on the server. Earlier versions never change.
          </li>
          <li>
            <b>Download</b> any version's PDF. Each version lists which pages hold which section.
          </li>
          <li>
            <b>Extract a section…</b> downloads only the pages of chosen sections or page ranges from a version.
          </li>
          <li>
            <b>BOM (Excel)</b> downloads the bill of materials of that version (roll-up plus one tab per section).
          </li>
          <li>The intake answers of each version can be viewed later, so you always know what a version was based on.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'templates',
    title: 'Templates (product tiers)',
    keywords: 'templates tier product starting sections rule set combined bom placement',
    body: (
      <>
        <p>A template is a product tier, for example Tier 1, Tier 2 or Tier 3. It defines what a new proposal starts with:</p>
        <ul>
          <li>the starting sections and their order (whole sections or chosen pages);</li>
          <li>the rule set used for Apply intake form rules;</li>
          <li>where the combined bill of materials goes.</li>
        </ul>
        <p>Admins create, duplicate and edit templates. Sections can be opened and edited inline from a template. Changing a template does not change proposals already created from it.</p>
      </>
    ),
  },
  {
    id: 'library',
    title: 'Section library',
    keywords: 'library category section subsection nested version publish page editor retire categories rename',
    body: (
      <>
        <p>The library is organised in levels:</p>
        <ol>
          <li>
            <b>Categories</b> — e.g. Engineering and Design, HMI, Control, FAT, Networking, ISO. Admins add, rename, reorder and remove them with <b>Categories</b>.
            Renaming moves everything in it; a category can be removed only when it is empty.
          </li>
          <li>
            <b>Sections</b> — folders inside a category, e.g. Design. Sections can hold more sections: Design › MET station.
          </li>
          <li>
            <b>Subsections</b> — the actual documents, e.g. Full MET station and Remote albedometer inside MET station. Each subsection keeps all its versions.
          </li>
        </ol>
        <h4>Organising</h4>
        <ul>
          <li>
            <b>New section</b> (top) or <b>+ Section</b> (inside a category or section) creates a folder. The pencil renames it or moves it elsewhere; moving it
            to another category moves everything inside.
          </li>
          <li>
            <b>+ Subsection</b> creates a document already filed in that place.
          </li>
          <li>A section can be deleted only when it is empty.</li>
          <li>Use the category tabs and the search box to find subsections; collapsed sections stay collapsed while you work.</li>
        </ul>
        <h4>Editing a subsection</h4>
        <ul>
          <li>
            <b>Pages</b> — upload PDFs, insert or replace pages, drag to reorder, remove pages. Then <b>Publish</b> a new version. Proposals keep the version they
            use until someone updates them.
          </li>
          <li>
            <b>Details</b> — title, document type, category, section and position. These save automatically.
          </li>
          <li>
            <b>Document type</b> — Text only, or Engineering (can carry a bill of materials).
          </li>
          <li>
            <b>Link to the intake form</b> — when publishing, optionally add a rule so the subsection is selected by intake answers.
          </li>
          <li>
            <b>Retire</b> hides a subsection from new selections without deleting its history; <b>Restore</b> brings it back.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'bom',
    title: 'Bills of materials',
    keywords: 'bom excel import part number qty category major material multiply quantity combined roll-up naming',
    body: (
      <>
        <p>Engineering subsections carry a bill of materials imported from Excel (no manual entry).</p>
        <h4>Importing</h4>
        <ul>
          <li>
            The first sheet with a <b>Part Number</b> and a <b>Qty</b> column is read; the header row can be anywhere in the first 20 rows. Manufacturer,
            Description and Unit are used when present.
          </li>
          <li>
            An optional <b>Category</b> column marks each part as <i>Major</i> (equipment) or <i>Material</i> (materials and accessories). Without it, parts are
            classified by their description (switches, controllers, RTAC, firewalls, UPS, servers, dataloggers, meters, instruments are major).
          </li>
          <li>
            Download the <b>blank template</b> or the current BOM from the subsection to start from the right columns. The source file name, sheet and who imported
            it are recorded.
          </li>
        </ul>
        <h4>Quantities</h4>
        <p>
          In <b>BOM quantity</b>, tick the intake numbers that multiply the BOM, e.g. Number of MET stations for the MET station, or PV FNEs + BESS FNEs for the
          FNE. Ticked numbers are added together. With nothing ticked, the BOM counts once per proposal. These settings save automatically.
        </p>
        <h4>Combined BOM</h4>
        <ul>
          <li>
            In the PDF: a summary, the unit counts, then a <b>Major components</b> table and a <b>Materials and accessories</b> table. Identical parts from
            different sections are added together and list where they are used.
          </li>
          <li>
            In Excel: a Roll-up tab (totals, one column per section) and one tab per section with quantity per unit, units and extended quantity. The file is
            named <i>BOM - project name - project number.xlsx</i>.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'rules',
    title: 'Rule creation',
    keywords: 'rules rule set conditions always all any category select library create section intake fields questions',
    body: (
      <>
        <p>Rules decide which subsections go into a proposal from the intake answers. A rule set is a list of rules; each template uses one rule set.</p>
        <h4>Rules tab</h4>
        <ul>
          <li>
            Pick the <b>Rule set</b> at the top, or create a new one (empty or copied from another).
          </li>
          <li>
            Rules are filed by <b>category</b> on the left, with counts. A rule's category is chosen on the rule, or taken from the first subsection it adds.
          </li>
          <li>
            Rules are shown as one line each; click to open. Use search, Expand all and Collapse all to move around.
          </li>
          <li>
            <b>When</b> — Always, When ALL conditions match, or When ANY condition matches. A condition is an intake question, an operator (equals, is one of,
            greater than, is filled in…) and a value.
          </li>
          <li>
            <b>Adds these sections</b> — each entry shows its library path and version. Limit it to some pages with the pages box (e.g. 1-3,6).
          </li>
          <li>
            <b>Select from library</b> — choose Category, Section (all levels), then Subsection, and Add.
          </li>
          <li>
            <b>Create new section</b> — give an ID and title and choose where it goes. The rule is saved and the new subsection opens so you can upload its pages;
            you come back to Rule creation afterwards.
          </li>
          <li>
            <b>Save rules</b> publishes a new version of the rule set. New selections use it straight away; existing proposals change only when someone applies the
            rules again.
          </li>
        </ul>
        <h4>Intake fields tab</h4>
        <p>
          Add, edit, hide or reorder the questions of the intake form: the question text, the answer type (drop-down, checkboxes, short or long text, number, date),
          the drop-down choices, which form section it belongs to, and whether it is required. Rules can use any field.
        </p>
      </>
    ),
  },
  {
    id: 'users',
    title: 'Users (admins)',
    keywords: 'users accounts create reset password role admin disable enable activity last active',
    body: (
      <>
        <ul>
          <li>
            <b>New user</b> — enter the email (used to sign in), an optional name and the role. A temporary password is shown once and, unless you untick the
            option, emailed to the person. They choose their own password at the first sign-in.
          </li>
          <li>
            <b>Role</b> — change it in the list: Admin, User or Viewer. You cannot remove your own admin role.
          </li>
          <li>
            <b>Reset password</b> — sets a new temporary password, shown once. Copy it and send it to the person.
          </li>
          <li>
            <b>Disable</b> stops a person from signing in without deleting anything; <b>Enable</b> lets them back in.
          </li>
          <li>
            <b>Last active</b> shows when the person last used the tool. <b>Activity</b> lists their recent actions — proposals created, pages saved, compiles,
            sections published, rules saved, user changes — with links. History is kept for one year.
          </li>
        </ul>
        <p>Status: Must set password (has not signed in yet), Active, Disabled, or Single sign-on for company accounts.</p>
      </>
    ),
  },
  {
    id: 'saving',
    title: 'What saves automatically',
    keywords: 'save autosave publish button unsaved',
    body: (
      <table className="grid">
        <thead>
          <tr>
            <th>Where</th>
            <th>How it saves</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Intake answers</td>
            <td>Automatically</td>
          </tr>
          <tr>
            <td>Subsection details and BOM quantity settings</td>
            <td>Automatically</td>
          </tr>
          <tr>
            <td>BOM import</td>
            <td>As soon as the Excel file is read</td>
          </tr>
          <tr>
            <td>Project number</td>
            <td>When you leave the box or press Enter</td>
          </tr>
          <tr>
            <td>Subsection pages</td>
            <td>
              <b>Publish</b> (creates a new version)
            </td>
          </tr>
          <tr>
            <td>Proposal layout, cover, contents and BOM placement</td>
            <td>
              <b>Save layout</b>
            </td>
          </tr>
          <tr>
            <td>Rules</td>
            <td>
              <b>Save rules</b>
            </td>
          </tr>
          <tr>
            <td>Library sections, categories, users</td>
            <td>When you confirm the dialog</td>
          </tr>
        </tbody>
      </table>
    ),
  },
  {
    id: 'faq',
    title: 'Questions',
    keywords: 'faq problem why missing count wrong page numbers',
    body: (
      <>
        <h4>The MET (or FNE) quantity in the BOM is 1</h4>
        <p>Open the subsection that carries that BOM and tick the matching number in BOM quantity, then check the count on the intake form.</p>
        <h4>A section I expected is not in the proposal</h4>
        <p>Check the rule that adds it in Rule creation: its conditions must match the intake answers. Then use Apply intake form rules again on the proposal.</p>
        <h4>A proposal still shows an old version of a section</h4>
        <p>Proposals keep the version they were built with. Use the update banner on the Pages tab to move to the newest version.</p>
        <h4>The cover or contents appears twice</h4>
        <p>Remove the library cover and contents subsections from the layout (or from the template) — the generated ones replace them.</p>
        <h4>I cannot delete a section or category</h4>
        <p>Move or delete what is inside first, including retired subsections.</p>
      </>
    ),
  },
];

/** Help: how each part of the tool works. */
export function HelpPage() {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? TOPICS.filter((x) => `${x.title} ${x.keywords}`.toLowerCase().includes(t)) : TOPICS;
  }, [q]);
  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Help</h1>
          <p className="muted">How each part of the Proposal Builder works.</p>
        </div>
      </header>
      <div className="help-layout">
        <nav className="help-nav card">
          <div className="search">
            <Search size={16} />
            <input placeholder="Search help" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {shown.map((t) => (
            <a key={t.id} href={`#${t.id}`} onClick={(e) => (e.preventDefault(), document.getElementById(t.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))}>
              {t.title}
            </a>
          ))}
        </nav>
        <div className="help-body">
          {shown.map((t) => (
            <article key={t.id} id={t.id} className="card help-topic">
              <h2>{t.title}</h2>
              {t.body}
            </article>
          ))}
          {!shown.length && <div className="empty">Nothing matches “{q}”.</div>}
        </div>
      </div>
    </section>
  );
}
