import * as path from 'node:path';
import {
  Aws,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Size,
  Stack,
  StackProps,
  Tags,
  aws_apigatewayv2 as apigw,
  aws_apigatewayv2_authorizers as authorizers,
  aws_apigatewayv2_integrations as integrations,
  aws_cloudfront as cloudfront,
  aws_cloudwatch as cw,
  aws_cognito as cognito,
  aws_dynamodb as ddb,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_lambda_event_sources as sources,
  aws_lambda_nodejs as nodejs,
  aws_logs as logs,
  aws_s3 as s3,
  aws_sqs as sqs,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';

// infra runs as CommonJS under tsx, so __dirname is available.
const root = path.join(__dirname, '..', '..');

export interface ProposalStackProps extends StackProps {
  stage: 'dev' | 'prod';
  /** Existing CloudFront distribution the app is attached to (never the trade journal one ending 7zqe). */
  cloudFrontDistributionId: string;
  /** Public origin of the app, e.g. https://d123.cloudfront.net or https://proposals.example.com */
  webOrigin: string;
  /** "/" (distribution dedicated to this app) or "/proposals/" (shared distribution). */
  basePath: string;
  cognitoDomainPrefix: string;
  /** Optional Entra ID federation metadata URL. When empty, Cognito local users are used. */
  entraMetadataUrl?: string;
  /** White-label: customer company name for cover pages (optional). */
  companyName?: string;
  /** White-label: product name shown in the app. */
  brandName?: string;
}

export class ProposalStack extends Stack {
  constructor(scope: Construct, id: string, props: ProposalStackProps) {
    super(scope, id, props);
    const prod = props.stage === 'prod';
    const retain = prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    Tags.of(this).add('app', 'proposal-creation');
    Tags.of(this).add('stage', props.stage);

    if (/7zqe$/i.test(props.cloudFrontDistributionId)) {
      throw new Error('The trade journal distribution (…7zqe) must not be used for the proposal system.');
    }
    const distributionArn = `arn:${Aws.PARTITION}:cloudfront::${Aws.ACCOUNT_ID}:distribution/${props.cloudFrontDistributionId}`;
    const basePath = props.basePath.endsWith('/') ? props.basePath : `${props.basePath}/`;
    const appUrl = `${props.webOrigin.replace(/\/$/, '')}${basePath}`;
    const devOrigins = prod ? [] : ['http://localhost:5173'];

    // ---------- Data ----------
    const table = new ddb.TableV2(this, 'Table', {
      partitionKey: { name: 'PK', type: ddb.AttributeType.STRING },
      sortKey: { name: 'SK', type: ddb.AttributeType.STRING },
      billing: ddb.Billing.onDemand(),
      pointInTimeRecovery: true,
      timeToLiveAttribute: 'ttl',
      removalPolicy: retain,
      deletionProtection: prod,
      globalSecondaryIndexes: [
        {
          indexName: 'GSI1',
          partitionKey: { name: 'GSI1PK', type: ddb.AttributeType.STRING },
          sortKey: { name: 'GSI1SK', type: ddb.AttributeType.STRING },
        },
        {
          indexName: 'GSI2',
          partitionKey: { name: 'GSI2PK', type: ddb.AttributeType.STRING },
          sortKey: { name: 'GSI2SK', type: ddb.AttributeType.STRING },
        },
      ],
    });

    const docs = new s3.Bucket(this, 'DocsBucket', {
      versioned: true,
      encryption: s3.BucketEncryption.KMS_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: retain,
      autoDeleteObjects: !prod,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.HEAD],
          allowedOrigins: [props.webOrigin.replace(/\/$/, ''), ...devOrigins],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag', 'Content-Length'],
          maxAge: 3600,
        },
      ],
      lifecycleRules: [
        { prefix: 'uploads/', expiration: Duration.days(1) },
        { prefix: 'extracts/', expiration: Duration.days(7) },
        { noncurrentVersionExpiration: Duration.days(90) },
        { abortIncompleteMultipartUploadAfter: Duration.days(2) },
      ],
    });

    const web = new s3.Bucket(this, 'WebBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    web.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetObject'],
        resources: [web.arnForObjects('*')],
        principals: [new iam.ServicePrincipal('cloudfront.amazonaws.com')],
        conditions: { StringEquals: { 'AWS:SourceArn': distributionArn } },
      }),
    );
    const oac = new cloudfront.CfnOriginAccessControl(this, 'WebOac', {
      originAccessControlConfig: {
        name: `proposal-web-${props.stage}-${Aws.ACCOUNT_ID}`.slice(0, 64),
        originAccessControlOriginType: 's3',
        signingBehavior: 'always',
        signingProtocol: 'sigv4',
      },
    });

    // ---------- Queue ----------
    const dlq = new sqs.Queue(this, 'CompileDlq', { retentionPeriod: Duration.days(14), enforceSSL: true });
    const queue = new sqs.Queue(this, 'CompileQueue', {
      visibilityTimeout: Duration.minutes(30),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 3 },
      enforceSSL: true,
    });

    // ---------- Auth ----------
    const pool = new cognito.UserPool(this, 'UserPool', {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { sms: false, otp: true },
      passwordPolicy: { minLength: 12, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: retain,
    });
    for (const [name, precedence] of [
      ['Admin', 1],
      ['Editor', 2],
      ['Viewer', 3],
    ] as const) {
      new cognito.CfnUserPoolGroup(this, `Group${name}`, { userPoolId: pool.userPoolId, groupName: name, precedence });
    }
    const domain = pool.addDomain('Domain', { cognitoDomain: { domainPrefix: props.cognitoDomainPrefix } });

    const idps: cognito.UserPoolClientIdentityProvider[] = [cognito.UserPoolClientIdentityProvider.COGNITO];
    let entra: cognito.UserPoolIdentityProviderSaml | undefined;
    if (props.entraMetadataUrl) {
      entra = new cognito.UserPoolIdentityProviderSaml(this, 'EntraId', {
        userPool: pool,
        name: 'EntraID',
        metadata: cognito.UserPoolIdentityProviderSamlMetadata.url(props.entraMetadataUrl),
        attributeMapping: {
          email: cognito.ProviderAttribute.other('http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'),
          fullname: cognito.ProviderAttribute.other('http://schemas.microsoft.com/identity/claims/displayname'),
        },
      });
      idps.push(cognito.UserPoolClientIdentityProvider.custom(entra.providerName));
    }
    const client = pool.addClient('WebClient', {
      generateSecret: false,
      preventUserExistenceErrors: true,
      // Dev only: lets the pipeline smoke test sign in a test user without the hosted UI.
      authFlows: { userSrp: true, adminUserPassword: !prod },
      supportedIdentityProviders: idps,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: [appUrl, ...devOrigins.map((o) => `${o}/`)],
        logoutUrls: [appUrl, ...devOrigins.map((o) => `${o}/`)],
      },
    });
    if (entra) client.node.addDependency(entra);

    // ---------- Lambdas ----------
    const common: Partial<nodejs.NodejsFunctionProps> = {
      runtime: lambda.Runtime.NODEJS_20_X,
      architecture: lambda.Architecture.ARM_64,
      tracing: lambda.Tracing.ACTIVE,
      logRetention: prod ? logs.RetentionDays.ONE_YEAR : logs.RetentionDays.ONE_MONTH,
      depsLockFilePath: path.join(root, 'pnpm-lock.yaml'),
      projectRoot: root,
      bundling: { minify: true, sourceMap: true, target: 'node20', externalModules: ['@aws-sdk/*'] },
      environment: {
        TABLE_NAME: table.tableName,
        DOCS_BUCKET: docs.bucketName,
        COMPILE_QUEUE_URL: queue.queueUrl,
        COMPANY_NAME: props.companyName ?? '',
        NODE_OPTIONS: '--enable-source-maps',
      },
    };

    const api = new nodejs.NodejsFunction(this, 'ApiFn', {
      ...common,
      entry: path.join(root, 'services/api/src/handler.ts'),
      handler: 'handler',
      memorySize: 1024,
      timeout: Duration.seconds(29),
    });
    table.grantReadWriteData(api);
    docs.grantReadWrite(api);
    docs.grantDelete(api);
    queue.grantSendMessages(api);
    // User management (Admin page): create accounts, reset passwords, set roles.
    api.addEnvironment('USER_POOL_ID', pool.userPoolId);
    api.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:ListUsers',
          'cognito-idp:ListUsersInGroup',
          'cognito-idp:AdminGetUser',
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminSetUserPassword',
          'cognito-idp:AdminEnableUser',
          'cognito-idp:AdminDisableUser',
          'cognito-idp:AdminListGroupsForUser',
          'cognito-idp:AdminAddUserToGroup',
          'cognito-idp:AdminRemoveUserFromGroup',
        ],
        resources: [pool.userPoolArn],
      }),
    );

    const worker = new nodejs.NodejsFunction(this, 'CompileWorkerFn', {
      ...common,
      entry: path.join(root, 'services/compile-worker/src/handler.ts'),
      handler: 'handler',
      memorySize: 3008,
      ephemeralStorageSize: Size.gibibytes(2),
      timeout: Duration.minutes(5),
      reservedConcurrentExecutions: 20,
    });
    table.grantReadWriteData(worker);
    docs.grantReadWrite(worker);
    worker.addEventSource(new sources.SqsEventSource(queue, { batchSize: 1, reportBatchItemFailures: true }));

    // ---------- HTTP API ----------
    const authorizer = new authorizers.HttpJwtAuthorizer('Jwt', `https://cognito-idp.${Aws.REGION}.amazonaws.com/${pool.userPoolId}`, {
      jwtAudience: [client.userPoolClientId],
      identitySource: ['$request.header.Authorization'],
    });
    const httpApi = new apigw.HttpApi(this, 'HttpApi', {
      description: `Proposal system API (${props.stage})`,
      corsPreflight: devOrigins.length
        ? {
            allowOrigins: devOrigins,
            allowHeaders: ['authorization', 'content-type', 'if-match'],
            allowMethods: [apigw.CorsHttpMethod.ANY],
            maxAge: Duration.hours(1),
          }
        : undefined,
    });
    httpApi.addRoutes({
      path: '/{proxy+}',
      methods: [apigw.HttpMethod.GET, apigw.HttpMethod.POST, apigw.HttpMethod.PUT, apigw.HttpMethod.PATCH, apigw.HttpMethod.DELETE],
      integration: new integrations.HttpLambdaIntegration('ApiIntegration', api),
      authorizer,
    });
    const stage = httpApi.defaultStage?.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 50, throttlingBurstLimit: 100 };

    // The JWT authorizer validates access tokens, which carry client_id rather than aud.
    // HttpJwtAuthorizer checks `aud` OR `client_id` against jwtAudience, so access tokens pass.

    // ---------- Alarms ----------
    new cw.Alarm(this, 'DlqNotEmpty', {
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 0,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      alarmDescription: 'A proposal compile failed 3 times and landed in the DLQ',
    });
    for (const [name, fn] of [
      ['Api', api],
      ['Worker', worker],
    ] as const) {
      new cw.Alarm(this, `${name}Errors`, {
        metric: fn.metricErrors({ period: Duration.minutes(5) }),
        threshold: 5,
        evaluationPeriods: 1,
        alarmDescription: `${name} Lambda errors`,
      });
    }

    // ---------- Outputs (read by scripts/cloudfront-attach.ts and scripts/write-config.ts) ----------
    const out = (id: string, value: string) => new CfnOutput(this, id, { value });
    out('Stage', props.stage);
    out('Region', Aws.REGION);
    out('TableName', table.tableName);
    out('DocsBucketName', docs.bucketName);
    out('WebBucketName', web.bucketName);
    out('WebBucketRegionalDomain', web.bucketRegionalDomainName);
    out('OacId', oac.attrId);
    out('ApiDomain', `${httpApi.apiId}.execute-api.${Aws.REGION}.amazonaws.com`);
    out('UserPoolId', pool.userPoolId);
    out('UserPoolClientId', client.userPoolClientId);
    out('CognitoDomain', domain.baseUrl());
    out('AppUrl', appUrl);
    out('BasePath', basePath);
    out('DistributionId', props.cloudFrontDistributionId);
    out('EntraEnabled', props.entraMetadataUrl ? 'true' : 'false');
    out('BrandName', props.brandName || 'Proposal Builder');
    out('CompanyName', props.companyName || '-');
  }
}
