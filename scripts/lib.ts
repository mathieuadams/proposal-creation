import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';

export type Outputs = Record<string, string>;

export async function stackOutputs(stackName = process.env.STACK_NAME ?? 'ProposalSystem-dev'): Promise<Outputs> {
  const cfn = new CloudFormationClient({});
  const res = await cfn.send(new DescribeStacksCommand({ StackName: stackName }));
  const outputs: Outputs = {};
  for (const o of res.Stacks?.[0]?.Outputs ?? []) if (o.OutputKey && o.OutputValue) outputs[o.OutputKey] = o.OutputValue;
  if (!outputs.TableName) throw new Error(`Stack ${stackName} has no outputs — has it been deployed?`);
  return outputs;
}

export function log(msg: string, extra?: unknown): void {
  console.log(extra === undefined ? msg : `${msg} ${JSON.stringify(extra)}`);
}
