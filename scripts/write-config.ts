/** Writes apps/web/dist/config.json from stack outputs so one web build serves any stage. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stackOutputs } from './lib';

const o = await stackOutputs();
const config = {
  stage: o.Stage,
  region: o.Region,
  userPoolClientId: o.UserPoolClientId,
  cognitoDomain: o.CognitoDomain,
  appUrl: o.AppUrl,
  basePath: o.BasePath,
  apiBase: `${o.BasePath}api/v1`,
  entraEnabled: o.EntraEnabled === 'true',
  brandName: o.BrandName ?? 'Proposal Builder',
  companyName: o.CompanyName && o.CompanyName !== '-' ? o.CompanyName : undefined,
};
const target = process.argv[2] ?? join('apps', 'web', 'dist', 'config.json');
writeFileSync(target, JSON.stringify(config, null, 2));
console.log(`Wrote ${target}`, config);
