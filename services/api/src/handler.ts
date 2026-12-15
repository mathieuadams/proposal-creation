import { getUser, type User } from './lib/auth';
import { logActivity, touchSeen } from './lib/repo';
import { HttpError, json, type Event, type Result } from './lib/http';
import * as P from './routes/proposals';
import * as T from './routes/templates';
import * as A from './routes/appendix';
import * as S from './routes/proposalTemplates';
import * as C from './routes/clients';
import * as F from './routes/schema';
import * as PT from './routes/products';
import * as L from './routes/library';
import * as U from './routes/users';

type Handler = (event: Event, user: User, params: string[]) => Promise<Result>;

const UUID = '([0-9a-f-]{36})';
const TPL = '([A-Z0-9][A-Z0-9-]{1,62})';
const NUM = '(\\d{1,6})';
const DOC = '([a-f0-9-]{8})';
const SET = '([A-Z0-9][A-Z0-9-]{1,40})';
const USER = '([^/]{1,200})';
const dec = (s: string | undefined) => decodeURIComponent(s ?? '');

const routes: [string, RegExp, Handler][] = [
  ['GET', /^\/me$/, async (_e, u) => json(200, u)],
  ['GET', /^\/intake\/schema$/, () => F.get()],
  ['PUT', /^\/intake\/schema$/, (e, u) => F.put(e, u)],
  ['GET', /^\/feed$/, (e) => P.feed(e)],
  ['GET', /^\/product-templates$/, () => PT.list()],
  ['POST', /^\/product-templates$/, (e, u) => PT.create(e, u)],
  ['GET', re(`/product-templates/${SET}`), (_e, _u, [id]) => PT.get(id!)],
  ['PUT', re(`/product-templates/${SET}`), (e, u, [id]) => PT.update(id!, e, u)],
  ['GET', /^\/clients$/, () => C.list()],
  ['POST', /^\/clients$/, (e, u) => C.create(e, u)],
  ['GET', re(`/clients/${DOC}/projects`), (_e, _u, [cid]) => C.projects(cid!)],
  ['POST', re(`/clients/${DOC}/projects`), (e, u, [cid]) => C.createProject(cid!, e, u)],

  ['GET', /^\/proposals$/, (e, u) => P.listProposals(e, u)],
  ['POST', /^\/proposals$/, (e, u) => P.createProposal(e, u)],
  ['GET', re(`/proposals/${UUID}`), (_e, u, [id]) => P.getProposalDetail(id!, u)],
  ['POST', re(`/proposals/${UUID}/presence`), (_e, u, [id]) => P.heartbeat(id!, u)],
  ['PUT', re(`/proposals/${UUID}/intake`), (e, u, [id]) => P.saveIntake(id!, e, u)],
  ['POST', re(`/proposals/${UUID}/selection`), (_e, u, [id]) => P.runSelection(id!, u)],
  ['PUT', re(`/proposals/${UUID}/pages`), (e, u, [id]) => P.savePages(id!, e, u)],
  ['PUT', re(`/proposals/${UUID}/project`), (e, u, [id]) => P.setProject(id!, e, u)],
  ['PUT', re(`/proposals/${UUID}/proposal-template`), (e, u, [id]) => P.setTemplateSet(id!, e, u)],
  ['GET', re(`/proposals/${UUID}/appendix`), (_e, _u, [id]) => A.list(id!)],
  ['POST', re(`/proposals/${UUID}/appendix`), (e, u, [id]) => A.create(id!, e, u)],
  ['POST', re(`/proposals/${UUID}/appendix/upload-url`), (_e, u, [id]) => A.uploadUrl(id!, u)],
  ['PUT', re(`/proposals/${UUID}/appendix/${DOC}`), (e, u, [id, d]) => A.update(id!, d!, e, u)],
  ['GET', re(`/proposals/${UUID}/appendix/${DOC}/versions/${NUM}/url`), (_e, _u, [id, d, v]) => A.versionUrl(id!, d!, Number(v))],
  ['PUT', re(`/proposals/${UUID}/status`), (e, u, [id]) => P.setStatus(id!, e, u)],
  ['PUT', re(`/proposals/${UUID}/project-number`), (e, u, [id]) => P.setProjectNumber(id!, e, u)],
  ['POST', re(`/proposals/${UUID}/compile`), (e, u, [id]) => P.compile(id!, e, u)],
  ['GET', re(`/proposals/${UUID}/versions`), (_e, _u, [id]) => P.listVersions(id!)],
  ['GET', re(`/proposals/${UUID}/audit`), (_e, _u, [id]) => P.listAudit(id!)],
  ['GET', re(`/proposals/${UUID}/versions/${NUM}/download`), (_e, _u, [id, v]) => P.download(id!, Number(v))],
  ['GET', re(`/proposals/${UUID}/versions/${NUM}/intake`), (_e, _u, [id, v]) => P.intakeSnapshot(id!, Number(v))],
  ['POST', re(`/proposals/${UUID}/versions/${NUM}/extract`), (e, u, [id, v]) => P.extract(id!, Number(v), e, u)],
  ['GET', re(`/jobs/${UUID}`), (_e, _u, [id]) => P.getJob(id!)],

  ['GET', /^\/templates$/, (e, u) => T.list(e, u)],
  ['POST', /^\/templates$/, (e, u) => T.register(e, u)],
  ['POST', /^\/templates\/upload-url$/, (_e, u) => T.uploadUrl(u)],
  ['GET', re(`/templates/${TPL}`), (_e, _u, [id]) => T.detail(id!)],
  ['PATCH', re(`/templates/${TPL}`), (e, u, [id]) => T.update(id!, e, u)],
  ['PUT', re(`/templates/${TPL}/bom`), (e, u, [id]) => T.setBom(id!, e, u)],
  ['GET', re(`/templates/${TPL}/versions/${NUM}/url`), (_e, _u, [id, v]) => T.versionUrl(id!, Number(v))],

  ['GET', /^\/proposal-templates$/, () => S.list()],
  ['POST', /^\/proposal-templates$/, (e, u) => S.create(e, u)],
  ['GET', re(`/proposal-templates/${SET}`), (_e, _u, [id]) => S.get(id!)],
  ['PUT', re(`/proposal-templates/${SET}`), (e, u, [id]) => S.update(id!, e, u)],

  ['GET', /^\/library\/groups$/, () => L.list()],
  ['POST', /^\/library\/groups$/, (e, u) => L.create(e, u)],
  ['PUT', /^\/library\/categories$/, (e, u) => L.saveCategories(e, u)],
  ['PUT', re(`/library/groups/${UUID}`), (e, u, [id]) => L.update(id!, e, u)],
  ['DELETE', re(`/library/groups/${UUID}`), (_e, u, [id]) => L.remove(id!, u)],

  ['GET', /^\/users$/, (_e, u) => U.list(u)],
  ['POST', /^\/users$/, (e, u) => U.create(e, u)],
  ['PUT', re(`/users/${USER}/role`), (e, u, [n]) => U.updateRole(dec(n), e, u)],
  ['PUT', re(`/users/${USER}/enabled`), (e, u, [n]) => U.setEnabled(dec(n), e, u)],
  ['POST', re(`/users/${USER}/reset-password`), (_e, u, [n]) => U.resetPassword(dec(n), u)],
  ['GET', re(`/users/${USER}/activity`), (_e, u, [n]) => U.activity(dec(n), u)],

  ['GET', /^\/rules$/, () => T.getRules()],
  ['PUT', /^\/rules$/, (e, u) => T.publishRules(e, u)],
];

function re(path: string): RegExp {
  return new RegExp(`^${path}$`);
}

/** Accepts /api/v1/..., /proposals/api/v1/... (CloudFront prefix mode) or a bare path. */
export function normalisePath(rawPath: string): string {
  const i = rawPath.indexOf('/api/v1/');
  const p = i >= 0 ? rawPath.slice(i + '/api/v1'.length) : rawPath;
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

export async function handler(event: Event): Promise<Result> {
  const method = event.requestContext.http.method.toUpperCase();
  const path = normalisePath(event.rawPath);
  try {
    const user = getUser(event);
    await touchSeen(user);
    let pathMatched = false;
    for (const [m, pattern, fn] of routes) {
      const match = pattern.exec(path);
      if (!match) continue;
      pathMatched = true;
      if (m !== method) continue;
      const res = await fn(event, user, match.slice(1));
      if (method !== 'GET' && (res.statusCode ?? 200) < 300) await logLibraryActivity(method, path, event, user, match.slice(1));
      return res;
    }
    return json(pathMatched ? 405 : 404, { message: pathMatched ? 'Method not allowed' : 'Not found' });
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { message: e.message, details: e.details });
    console.error(JSON.stringify({ level: 'error', path, method, error: (e as Error)?.stack ?? String(e) }));
    return json(500, { message: 'Internal error', requestId: event.requestContext.requestId });
  }
}

/** Library, rules and settings changes for the Users activity view (proposal and user actions log themselves). */
const LOGGED: [string, RegExp, string][] = [
  ['POST', /^\/templates$/, 'section-publish'],
  ['PATCH', /^\/templates\/[^/]+$/, 'section-settings'],
  ['PUT', /^\/templates\/[^/]+\/bom$/, 'section-bom'],
  ['POST', /^\/library\/groups$/, 'library-section-create'],
  ['PUT', /^\/library\/groups\/[^/]+$/, 'library-section-update'],
  ['DELETE', /^\/library\/groups\/[^/]+$/, 'library-section-delete'],
  ['PUT', /^\/library\/categories$/, 'categories'],
  ['POST', /^\/proposal-templates$/, 'rules-create'],
  ['PUT', /^\/proposal-templates\/[^/]+$/, 'rules-save'],
  ['POST', /^\/product-templates$/, 'template-create'],
  ['PUT', /^\/product-templates\/[^/]+$/, 'template-save'],
  ['PUT', /^\/intake\/schema$/, 'intake-fields'],
];
async function logLibraryActivity(method: string, path: string, event: Event, user: User, params: string[]) {
  const hit = LOGGED.find(([m, re]) => m === method && re.test(path));
  if (!hit) return;
  let body: Record<string, unknown> = {};
  try {
    body = event.body ? (JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) as Record<string, unknown>) : {};
  } catch {
    body = {};
  }
  const named = hit[2].startsWith('library-section') && typeof body.name === 'string' ? body.name : undefined;
  const target = named ?? params[0] ?? String(body.templateId ?? body.templateSetId ?? body.productTemplateId ?? body.name ?? '');
  await logActivity(user, hit[2], { ...(target ? { target: String(target) } : {}) });
}
