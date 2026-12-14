import { NavLink, Route, Routes } from 'react-router-dom';
import { ProposalTemplatesPage } from './ProposalTemplatesPage';
import { FieldsEditor } from './FieldsEditor';

export function RuleCreationPage() {
  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Rule creation</h1>
          <p className="muted">Rules decide which template pages go into a proposal from the intake answers. Fields are the questions on the intake form.</p>
        </div>
      </header>
      <nav className="tabs">
        <NavLink to="/rules" end>
          Rules
        </NavLink>
        <NavLink to="/rules/fields">Intake fields</NavLink>
      </nav>
      <Routes>
        <Route index element={<ProposalTemplatesPage />} />
        <Route path="fields" element={<FieldsEditor />} />
      </Routes>
    </section>
  );
}
