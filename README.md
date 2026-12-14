# Proposal Builder

Serverless system that turns a Project Intake checklist into an assembled proposal PDF built from a library of approved section templates.

- **Intake** — the 62-field SCADA Project Intake checklist, rendered from `packages/shared/src/intake-schema.json`, with autosave.
- **Proposal templates** — named rule sets that map intake answers to template pages (whole templates or page subsets such as `SDD-07-ARCH:1-3`), edited in the app.
- **Page layout** — drag and drop individual pages, add single pages from the library, remove pages; re-applying the form keeps hand-added pages and the appendix.
- **Appendix** — one-off PDFs and free-form text pages (headings, bullets, bold, tables) that belong to one proposal.
- **Uploads** — update an existing template (new version) or create a new one, optionally linked to the intake form by a rule.
- **Preview** — any template or the combined proposal, rendered in the browser with pdf.js; each page is badged with its template and version.
- **Combine** — instant browser merge with pdf-lib for preview; official compile on the server (SQS + Lambda) using the same merge code.
- **Versions** — every compile freezes intake, sections and template versions into an immutable version; optimistic locking stops two people overwriting each other (HTTP 409).
- **Extract** — download the full PDF, one section, any page range, or the intake as JSON.
- **Auth** — Cognito hosted UI with PKCE, optionally federated to Microsoft Entra ID; roles Viewer / Editor / Admin from Cognito groups.

Test data: pages 8–83 of the Walker Solar proposal, split into 18 section templates in `seed/templates` (manifest in `seed/templates/manifest.json`).

## Layout

```
apps/web/                 React + Vite SPA
services/api/             HTTP API Lambda (one router, /api/v1/*)
services/compile-worker/  SQS-triggered merge Lambda
packages/shared/          types, intake schema, rules engine, pdf-lib merge/extract, DynamoDB keys
infra/                    AWS CDK: ProposalSystem-<stage> and the one-time ProposalGithubOidc stack
scripts/                  cloudfront-attach, write-config, seed-templates, smoke-test
seed/templates/           Walker test templates (18 PDFs, 76 pages)
.github/workflows/        ci.yml (PRs), deploy.yml (main -> dev, tag v* -> prod)
```

## Architecture

Browser → existing CloudFront distribution → `/<base>*` S3 web bucket (OAC) and `/<base>api/*` API Gateway HTTP API (Cognito JWT authorizer) → API Lambda → DynamoDB (single table) + S3 documents bucket + SQS → compile worker Lambda.

File bytes never go through API Gateway: the API returns 15-minute presigned S3 URLs.

## First-time setup (once per AWS account)

1. **Bootstrap CDK** in the target account/region (us-east-1):
   `pnpm install && pnpm --filter infra exec cdk bootstrap aws://<ACCOUNT_ID>/us-east-1`
2. **Create the GitHub deploy role** (an admin, from a laptop with AWS credentials):
   `pnpm --filter infra exec cdk deploy ProposalGithubOidc -c repo=mathieuadams/proposal-creation`
   Add `-c createProvider=false` if the account already has the GitHub OIDC provider. Copy the `DeployRoleArn` output.
3. **Pick the CloudFront distribution** to reuse (any except the trade journal one ending `7zqe`).
   - Shared with another site → `WEB_BASE_PATH=/proposals/` (default). Only `/proposals/*` and `/proposals/api/*` behaviors are added.
   - Dedicated to this app → `WEB_BASE_PATH=/` and `CF_ALLOW_DEFAULT_OVERRIDE=true` (replaces the default behavior).
4. **GitHub → Settings → Environments**: create `dev` and `prod` (add yourself as required reviewer on `prod`) with these variables:

   | Variable | Example |
   | --- | --- |
   | `AWS_DEPLOY_ROLE_ARN` | output of step 2 |
   | `CF_DISTRIBUTION_ID` | `E1ABCDEF234567` |
   | `WEB_ORIGIN` | `https://d1abcdef.cloudfront.net` (no trailing slash) |
   | `WEB_BASE_PATH` | `/proposals/` |
   | `COGNITO_DOMAIN_PREFIX` | `proposal-builder-dev-<account>` (globally unique) |
   | `ENTRA_METADATA_URL` | optional — Entra ID enterprise app SAML metadata URL |
   | `BRAND_NAME` | optional — product name shown in the app (default `Proposal Builder`) |
   | `COMPANY_NAME` | optional — customer name printed on generated cover pages |
   | `CF_ALLOW_DEFAULT_OVERRIDE` | `true` only with `WEB_BASE_PATH=/` |

5. **Entra ID (optional, when IT approves)**: create an Enterprise Application (SAML), Identifier `urn:amazon:cognito:sp:<UserPoolId>`, Reply URL `<CognitoDomain>/saml2/idpresponse`, then set `ENTRA_METADATA_URL` and redeploy. Until then, create users in the Cognito console and add them to `Admin`, `Editor` or `Viewer`.
6. **Lockfile**: the first CI run generates `pnpm-lock.yaml` (downloadable as the `pnpm-lock` artifact). Commit it so later installs are frozen.

## Pipeline

- **Pull request** (`ci.yml`): install, type-check, unit tests, web build, `cdk synth`; posts `cdk diff` on the PR once AWS is configured.
- **Merge to `main`** (`deploy.yml`, env `dev`): deploy stack → attach CloudFront → publish web + `config.json` → invalidate → seed Walker templates → smoke test (creates the Walker proposal, compiles, asserts 76 pages and Ignition on pages 23–42, checks a stale write gets 409).
- **Tag `v*`** (env `prod`, approval required): same without seeding and smoke test. Prod data stores are retained on stack deletion.

## Local development

```bash
pnpm install
pnpm test                       # rules engine, intake validation, 76-page Walker merge
cp apps/web/public/config.example.json apps/web/public/config.json   # point at the dev stack outputs
pnpm --filter @proposal/web dev # http://localhost:5173 (dev stack allows this origin)
```

For local dev set `apiBase` to the API Gateway URL (`https://<ApiDomain>/api/v1`); the dev stack enables CORS for `http://localhost:5173`.

## API (all under `/api/v1`, Cognito JWT required)

| Method | Path | Role |
| --- | --- | --- |
| GET | `/me`, `/intake/schema`, `/rules` | Any |
| GET / POST | `/proposals` | Any / Editor |
| GET | `/proposals/{id}` | Any |
| PUT | `/proposals/{id}/intake`, `/pages`, `/status`, `/proposal-template` (header `If-Match: <lockVersion>`) | Editor |
| GET / POST | `/proposals/{id}/appendix` (one-off PDFs and free-form text pages) | Any / Editor |
| PUT | `/proposals/{id}/appendix/{docId}` (new version) | Editor |
| GET / POST / PUT | `/proposal-templates`, `/proposal-templates/{id}` (mapping rules) | Any / Admin |
| POST | `/proposals/{id}/selection` | Any |
| POST | `/proposals/{id}/compile` (`If-Match`) → `jobId` | Editor |
| GET | `/jobs/{jobId}` | Any |
| GET | `/proposals/{id}/versions`, `/audit` | Any |
| GET | `/proposals/{id}/versions/{v}/download`, `/intake` | Any |
| POST | `/proposals/{id}/versions/{v}/extract` `{templateIds}` or `{ranges}` | Any |
| GET | `/templates`, `/templates/{id}`, `/templates/{id}/versions/{v}/url` | Any |
| POST | `/templates/upload-url`, `/templates`; PATCH `/templates/{id}`; PUT `/rules` | Admin |

## Later phases (see the implementation plan)

Rule editor UI, in-app template authoring with co-editing, Design + BOM component pairs with BOM aggregation, SCADA block diagram generation, RFP extraction with recommendations and a variance matrix. The data model already carries template `kind`/`category`/`owningTeam` and versioned rule sets for these.
