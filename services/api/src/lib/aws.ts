import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const env = {
  table: process.env.TABLE_NAME ?? '',
  bucket: process.env.DOCS_BUCKET ?? '',
  queueUrl: process.env.COMPILE_QUEUE_URL ?? '',
};

export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
export const s3 = new S3Client({});
export const sqs = new SQSClient({});

const URL_TTL_SECONDS = 15 * 60;

export function presignGet(key: string, downloadName?: string): Promise<string> {
  return getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: env.bucket,
      Key: key,
      ...(downloadName ? { ResponseContentDisposition: `attachment; filename="${downloadName.replace(/[^\w.\- ]/g, '_')}"` } : {}),
    }),
    { expiresIn: URL_TTL_SECONDS },
  );
}

export function presignPut(key: string, contentType = 'application/pdf'): Promise<string> {
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: env.bucket, Key: key, ContentType: contentType }), {
    expiresIn: URL_TTL_SECONDS,
  });
}

export async function getObjectBytes(key: string): Promise<Uint8Array> {
  const res = await s3.send(new GetObjectCommand({ Bucket: env.bucket, Key: key }));
  if (!res.Body) throw new Error(`Empty object ${key}`);
  return res.Body.transformToByteArray();
}

export const nowIso = () => new Date().toISOString();
