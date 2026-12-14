import { App } from 'aws-cdk-lib';
import { GithubOidcStack } from '../lib/github-oidc-stack';
import { ProposalStack } from '../lib/proposal-stack';

const app = new App();
const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT ?? process.env.AWS_ACCOUNT_ID,
  region: 'us-east-1', // pinned: all proposal-system stacks live in us-east-1
};

const ctx = (key: string, fallback = ''): string => String(app.node.tryGetContext(key) ?? process.env[key] ?? fallback);

const stage = (ctx('STAGE', 'dev') === 'prod' ? 'prod' : 'dev') as 'dev' | 'prod';
const stackName = stage === 'prod' ? 'ProposalSystem-prod' : 'ProposalSystem-dev';

new ProposalStack(app, stackName, {
  env,
  stage,
  // Placeholder values keep `cdk synth` working in pull requests; deploy jobs always set them.
  cloudFrontDistributionId: ctx('CF_DISTRIBUTION_ID', 'E000000000000'),
  webOrigin: ctx('WEB_ORIGIN', 'https://example.cloudfront.net'),
  basePath: ctx('WEB_BASE_PATH', '/'),
  cognitoDomainPrefix: ctx('COGNITO_DOMAIN_PREFIX', `proposal-builder-${stage}`),
  entraMetadataUrl: ctx('ENTRA_METADATA_URL') || undefined,
  companyName: ctx('COMPANY_NAME'),
  brandName: ctx('BRAND_NAME', 'Proposal Builder'),
});

new GithubOidcStack(app, 'ProposalGithubOidc', {
  env,
  repo: ctx('repo', 'mathieuadams/proposal-creation'),
  createProvider: ctx('createProvider', 'true') !== 'false',
});
