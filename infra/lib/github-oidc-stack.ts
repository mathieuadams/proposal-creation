import { CfnOutput, Stack, StackProps, aws_iam as iam } from 'aws-cdk-lib';
import type { Construct } from 'constructs';

export interface GithubOidcStackProps extends StackProps {
  repo: string; // owner/name
  /** Set false if the account already has the token.actions.githubusercontent.com provider. */
  createProvider: boolean;
}

/**
 * One-time stack, deployed by an account admin from a laptop:
 *   pnpm --filter infra exec cdk deploy ProposalGithubOidc -c repo=mathieuadams/proposal-creation
 * Creates the role GitHub Actions assumes. No long-lived keys are stored in GitHub.
 */
export class GithubOidcStack extends Stack {
  constructor(scope: Construct, id: string, props: GithubOidcStackProps) {
    super(scope, id, props);
    const providerArn = props.createProvider
      ? new iam.OpenIdConnectProvider(this, 'GithubProvider', {
          url: 'https://token.actions.githubusercontent.com',
          clientIds: ['sts.amazonaws.com'],
        }).openIdConnectProviderArn
      : `arn:aws:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`;

    const role = new iam.Role(this, 'DeployRole', {
      roleName: 'proposal-creation-deploy',
      assumedBy: new iam.WebIdentityPrincipal(providerArn, {
        StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
        StringLike: {
          'token.actions.githubusercontent.com:sub': [
            `repo:${props.repo}:environment:dev`,
            `repo:${props.repo}:environment:prod`,
            `repo:${props.repo}:pull_request`,
          ],
        },
      }),
      description: 'GitHub Actions deploy role for the proposal system',
    });
    // CDK deploys through the bootstrap roles; the deploy role only needs to assume them,
    // plus the CloudFront and S3 calls made by the post-deploy scripts.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['sts:AssumeRole'],
        resources: [`arn:aws:iam::${this.account}:role/cdk-*`],
      }),
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'cloudformation:DescribeStacks',
          'cloudfront:GetDistributionConfig',
          'cloudfront:UpdateDistribution',
          'cloudfront:CreateInvalidation',
          'cloudfront:GetInvalidation',
          'cloudfront:CreateFunction',
          'cloudfront:DescribeFunction',
          'cloudfront:UpdateFunction',
          'cloudfront:PublishFunction',
          'cloudfront:ListCachePolicies',
          'cloudfront:ListOriginRequestPolicies',
        ],
        resources: ['*'],
      }),
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['s3:ListBucket', 's3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        resources: ['arn:aws:s3:::*proposal*', 'arn:aws:s3:::*proposal*/*'],
      }),
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:PutItem', 'dynamodb:GetItem', 'dynamodb:UpdateItem'],
        resources: [`arn:aws:dynamodb:*:${this.account}:table/Proposal*`],
      }),
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminAddUserToGroup', 'cognito-idp:AdminGetUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminInitiateAuth'],
        resources: [`arn:aws:cognito-idp:*:${this.account}:userpool/*`],
      }),
    );
    new CfnOutput(this, 'DeployRoleArn', { value: role.roleArn });
  }
}
