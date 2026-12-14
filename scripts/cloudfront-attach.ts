/**
 * Attach the proposal app to an EXISTING CloudFront distribution (not owned by CDK).
 * Idempotent: it only adds/updates origins and behaviors it owns (ids prefixed "proposal-").
 *
 *   STACK_NAME=ProposalSystem-dev tsx scripts/cloudfront-attach.ts
 *
 * Modes (from the stack's BasePath output):
 *   "/"           the distribution is dedicated to this app: default behavior -> web, /api/* -> API.
 *                 Requires CF_ALLOW_DEFAULT_OVERRIDE=true because it replaces the default behavior.
 *   "/proposals/" shared distribution: /proposals/api/* -> API, /proposals/* -> web. Nothing else changes.
 */
import {
  CloudFrontClient,
  CreateFunctionCommand,
  DescribeFunctionCommand,
  GetDistributionConfigCommand,
  PublishFunctionCommand,
  UpdateDistributionCommand,
  UpdateFunctionCommand,
  type CacheBehavior,
  type DefaultCacheBehavior,
  type Origin,
} from '@aws-sdk/client-cloudfront';
import { log, stackOutputs } from './lib';

const CACHING_OPTIMIZED = '658327ea-f89d-4fab-a63d-7e88639e58f6';
const CACHING_DISABLED = '4135ea2d-6df8-44a3-9df3-4b5a84be39ad';
const ALL_VIEWER_EXCEPT_HOST = 'b689b0a8-53d0-40ab-baf2-68738e2966ac';
const WEB_ORIGIN_ID = 'proposal-web';
const API_ORIGIN_ID = 'proposal-api';

const cf = new CloudFrontClient({ region: 'us-east-1' });

function rewriteFunctionCode(base: string): string {
  // Deep links (no file extension) under the base path are served index.html.
  return `function handler(event) {
  var r = event.request; var u = r.uri; var base = '${base}';
  if (base !== '/' && u === base.slice(0, -1)) {
    return { statusCode: 301, statusDescription: 'Moved Permanently', headers: { location: { value: base } } };
  }
  if (u.indexOf(base) === 0 && u.lastIndexOf('.') <= u.lastIndexOf('/')) { r.uri = base + 'index.html'; }
  return r;
}`;
}

async function ensureFunction(name: string, code: string): Promise<string> {
  const FunctionCode = new TextEncoder().encode(code);
  const FunctionConfig = { Comment: 'Proposal SPA deep-link rewrite', Runtime: 'cloudfront-js-2.0' as const };
  let etag: string | undefined;
  try {
    const d = await cf.send(new DescribeFunctionCommand({ Name: name, Stage: 'DEVELOPMENT' }));
    const u = await cf.send(new UpdateFunctionCommand({ Name: name, IfMatch: d.ETag, FunctionCode, FunctionConfig }));
    etag = u.ETag;
  } catch (e) {
    if ((e as { name?: string }).name !== 'NoSuchFunctionExists') throw e;
    const c = await cf.send(new CreateFunctionCommand({ Name: name, FunctionCode, FunctionConfig }));
    etag = c.ETag;
  }
  const p = await cf.send(new PublishFunctionCommand({ Name: name, IfMatch: etag }));
  const arn = p.FunctionSummary?.FunctionMetadata?.FunctionARN;
  if (!arn) throw new Error('Could not publish CloudFront function');
  return arn;
}

function behavior(pathPattern: string | undefined, origin: string, api: boolean, fnArn?: string): CacheBehavior {
  const all = ['GET', 'HEAD', 'OPTIONS', 'PUT', 'POST', 'PATCH', 'DELETE'];
  return {
    PathPattern: pathPattern,
    TargetOriginId: origin,
    ViewerProtocolPolicy: 'redirect-to-https',
    AllowedMethods: {
      Quantity: api ? all.length : 2,
      Items: api ? all : ['GET', 'HEAD'],
      CachedMethods: { Quantity: 2, Items: ['GET', 'HEAD'] },
    },
    SmoothStreaming: false,
    Compress: true,
    LambdaFunctionAssociations: { Quantity: 0 },
    FunctionAssociations: fnArn ? { Quantity: 1, Items: [{ FunctionARN: fnArn, EventType: 'viewer-request' }] } : { Quantity: 0 },
    FieldLevelEncryptionId: '',
    CachePolicyId: api ? CACHING_DISABLED : CACHING_OPTIMIZED,
    ...(api ? { OriginRequestPolicyId: ALL_VIEWER_EXCEPT_HOST } : {}),
    TrustedSigners: { Enabled: false, Quantity: 0 },
    TrustedKeyGroups: { Enabled: false, Quantity: 0 },
  } as CacheBehavior;
}

async function main(): Promise<void> {
  const o = await stackOutputs();
  const distributionId = o.DistributionId!;
  if (/7zqe$/i.test(distributionId)) throw new Error('Refusing to touch the trade journal distribution (…7zqe).');
  if (distributionId === 'E000000000000') throw new Error('CF_DISTRIBUTION_ID was not set for this deploy.');
  const base = o.BasePath ?? '/';
  const rootMode = base === '/';
  if (rootMode && process.env.CF_ALLOW_DEFAULT_OVERRIDE !== 'true') {
    throw new Error('BasePath "/" replaces the distribution default behavior. Set CF_ALLOW_DEFAULT_OVERRIDE=true to confirm, or deploy with WEB_BASE_PATH=/proposals/.');
  }

  const fnArn = await ensureFunction(`proposal-spa-rewrite-${o.Stage}`, rewriteFunctionCode(base));
  const { DistributionConfig: config, ETag } = await cf.send(new GetDistributionConfigCommand({ Id: distributionId }));
  if (!config || !ETag) throw new Error(`Distribution ${distributionId} not found`);

  const webOrigin: Origin = {
    Id: WEB_ORIGIN_ID,
    DomainName: o.WebBucketRegionalDomain!,
    OriginPath: '',
    CustomHeaders: { Quantity: 0 },
    S3OriginConfig: { OriginAccessIdentity: '' },
    OriginAccessControlId: o.OacId!,
    ConnectionAttempts: 3,
    ConnectionTimeout: 10,
    OriginShield: { Enabled: false },
  };
  const apiOrigin: Origin = {
    Id: API_ORIGIN_ID,
    DomainName: o.ApiDomain!,
    OriginPath: '',
    CustomHeaders: { Quantity: 0 },
    CustomOriginConfig: {
      HTTPPort: 80,
      HTTPSPort: 443,
      OriginProtocolPolicy: 'https-only',
      OriginSslProtocols: { Quantity: 1, Items: ['TLSv1.2'] },
      OriginReadTimeout: 30,
      OriginKeepaliveTimeout: 5,
    },
    ConnectionAttempts: 3,
    ConnectionTimeout: 10,
    OriginShield: { Enabled: false },
  };
  const origins = (config.Origins?.Items ?? []).filter((x) => x.Id !== WEB_ORIGIN_ID && x.Id !== API_ORIGIN_ID);
  origins.push(webOrigin, apiOrigin);
  config.Origins = { Quantity: origins.length, Items: origins };

  const apiPattern = `${base}api/*`;
  const bare = base.slice(0, -1); // "/proposals" without the slash, redirected by the function
  const ours = new Set([apiPattern, `${base}*`, bare]);
  const others = (config.CacheBehaviors?.Items ?? []).filter(
    (b) => b.TargetOriginId !== WEB_ORIGIN_ID && b.TargetOriginId !== API_ORIGIN_ID && !ours.has(b.PathPattern ?? ''),
  );
  const mine: CacheBehavior[] = [behavior(apiPattern, API_ORIGIN_ID, true)];
  if (rootMode) {
    const { PathPattern: _p, ...def } = behavior(undefined, WEB_ORIGIN_ID, false, fnArn);
    void _p;
    config.DefaultCacheBehavior = def as DefaultCacheBehavior;
    if (!config.DefaultRootObject) config.DefaultRootObject = 'index.html';
  } else {
    mine.push(behavior(`${base}*`, WEB_ORIGIN_ID, false, fnArn));
    mine.push(behavior(bare, WEB_ORIGIN_ID, false, fnArn));
  }
  // Our specific patterns go first so they win over broader existing ones.
  const behaviors = [...mine, ...others];
  config.CacheBehaviors = { Quantity: behaviors.length, Items: behaviors };

  await cf.send(new UpdateDistributionCommand({ Id: distributionId, IfMatch: ETag, DistributionConfig: config }));
  log('CloudFront updated', { distributionId, base, behaviors: behaviors.map((b) => b.PathPattern) });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
