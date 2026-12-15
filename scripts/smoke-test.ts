/**
 * End-to-end smoke test against a deployed DEV stack, through CloudFront:
 * sign in a test Editor, create the Walker proposal, select sections, compile,
 * and assert the compiled PDF has 76 pages with the Ignition section on pages 23–42.
 *
 *   STACK_NAME=ProposalSystem-dev tsx scripts/smoke-test.ts
 */
import { randomBytes } from 'node:crypto';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { PDFDocument } from 'pdf-lib';
import { walkerIntake } from '../packages/shared/src/fixtures';
import { log, stackOutputs } from './lib';

const o = await stackOutputs();
if (o.Stage !== 'dev') throw new Error('Smoke test only runs against dev');
const userPoolId = o.UserPoolId!;
const clientId = o.UserPoolClientId!;
const idp = new CognitoIdentityProviderClient({});
const email = process.env.SMOKE_USER_EMAIL ?? 'smoke-test@proposal.invalid';
const password = `Sm0ke!${randomBytes(12).toString('base64url')}`;

try {
  await idp.send(
    new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      MessageAction: 'SUPPRESS',
      UserAttributes: [
        { Name: 'email', Value: email },
        { Name: 'email_verified', Value: 'true' },
      ],
    }),
  );
} catch (e) {
  if ((e as { name?: string }).name !== 'UsernameExistsException') throw e;
}
await idp.send(new AdminSetUserPasswordCommand({ UserPoolId: userPoolId, Username: email, Password: password, Permanent: true }));
await idp.send(new AdminAddUserToGroupCommand({ UserPoolId: userPoolId, Username: email, GroupName: 'Editor' }));
const auth = await idp.send(
  new AdminInitiateAuthCommand({
    UserPoolId: userPoolId,
    ClientId: clientId,
    AuthFlow: 'ADMIN_USER_PASSWORD_AUTH',
    AuthParameters: { USERNAME: email, PASSWORD: password },
  }),
);
const token = auth.AuthenticationResult?.IdToken;
if (!token) throw new Error('No access token for smoke user');

const apiBase = `${o.AppUrl!.replace(/\/$/, '')}/api/v1`;
async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${apiBase}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`);
  return (text ? JSON.parse(text) : {}) as T;
}

type P = { proposal: { proposalId: string; lockVersion: number; number: string } };
const created = await call<P>('POST', '/proposals', { answers: walkerIntake });
const id = created.proposal.proposalId;
log(`created ${created.proposal.number} ${id}`);

const sel = await call<{ sections: unknown[]; pages: unknown[]; missing: unknown[] }>('POST', `/proposals/${id}/selection`);
// 18 Walker sections + the MET station section (Walker has MET stations).
if (sel.sections.length !== 19) throw new Error(`Expected 19 sections, got ${sel.sections.length} (missing: ${JSON.stringify(sel.missing)})`);
const templatePages = sel.pages.length;
if (templatePages < 77) throw new Error(`Expected at least 77 layout pages, got ${templatePages}`);

// Appendix: a free-form text page appended after the template pages.
const appx = await call<{ doc: { docId: string; version: number; pageCount: number } }>('POST', `/proposals/${id}/appendix`, {
  kind: 'text',
  title: 'Clarifications',
  text: '# Clarifications\n\n- Smoke test appendix page\n\n| Item | Response |\n| --- | --- |\n| NERC CIP | Excluded |',
});
const layout = [...sel.pages, { src: `APPX:${appx.doc.docId}`, v: appx.doc.version, p: 1, r: 'manual' }];

const saved = await call<P>('PUT', `/proposals/${id}/pages`, { pages: layout, includeGeneratedCover: false, includeToc: false, combinedBom: 'appendix' }, { 'if-match': String(created.proposal.lockVersion) });

// Stale write must be rejected.
const stale = await fetch(`${apiBase}/proposals/${id}/pages`, {
  method: 'PUT',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'if-match': String(created.proposal.lockVersion) },
  body: JSON.stringify({ pages: layout }),
});
if (stale.status !== 409) throw new Error(`Expected 409 on stale write, got ${stale.status}: ${(await stale.text()).slice(0, 500)} (headers: ${JSON.stringify(Object.fromEntries(stale.headers))})`);

const job = await call<{ jobId: string; version: number }>('POST', `/proposals/${id}/compile`, {}, { 'if-match': String(saved.proposal.lockVersion) });
const deadline = Date.now() + 120_000;
let status = 'queued';
while (Date.now() < deadline) {
  const j = await call<{ status: string; error?: string }>('GET', `/jobs/${job.jobId}`);
  status = j.status;
  if (status === 'done') break;
  if (status === 'failed') throw new Error(`Compile failed: ${j.error}`);
  await new Promise((r) => setTimeout(r, 3000));
}
if (status !== 'done') throw new Error('Compile did not finish in 120 s');

const dl = await call<{ url: string; pageCount: number; sectionPages: { templateId: string; from: number; to: number }[] }>(
  'GET',
  `/proposals/${id}/versions/${job.version}/download`,
);
const pdf = await PDFDocument.load(await (await fetch(dl.url)).arrayBuffer(), { ignoreEncryption: true });
const bomBlock = dl.sectionPages.find((s) => s.templateId === 'COMBINED-BOM');
if (!bomBlock) throw new Error('Combined BOM missing (DWG-01 and DWG-02 carry sample BOMs)');
const bomPages = bomBlock.to - bomBlock.from + 1;
if (pdf.getPageCount() !== templatePages + 1 + bomPages) throw new Error(`Expected ${templatePages + 1 + bomPages} pages (sections + appendix + BOM), got ${pdf.getPageCount()}`);
if (bomBlock.to !== pdf.getPageCount()) throw new Error('Combined BOM should be the last pages (appendix placement)');
const ign = dl.sectionPages.find((s) => s.templateId === 'SDD-08-IGNITION');
if (ign?.from !== 23 || ign?.to !== 42) throw new Error(`Ignition section at ${JSON.stringify(ign)}, expected 23–42`);

await call('PUT', `/proposals/${id}/status`, { status: 'Archived' }, { 'if-match': String(saved.proposal.lockVersion + 1) });
log(`Smoke test passed: ${templatePages} section pages + appendix + combined BOM, Ignition on 23–42, stale write rejected`);
