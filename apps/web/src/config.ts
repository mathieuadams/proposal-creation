export interface AppConfig {
  stage: string;
  region: string;
  userPoolClientId: string;
  cognitoDomain: string;
  appUrl: string;
  basePath: string;
  apiBase: string;
  entraEnabled: boolean;
  /** Product name shown in the header and sign-in page (white-label). */
  brandName: string;
  /** Customer company name, printed on generated cover pages. Optional. */
  companyName?: string;
}

let config: AppConfig | undefined;

/** config.json is written at deploy time (scripts/write-config.ts), so one build serves every stage. */
export async function loadConfig(): Promise<AppConfig> {
  if (config) return config;
  const res = await fetch(`${import.meta.env.BASE_URL}config.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error('config.json is missing. For local dev, copy public/config.example.json to public/config.json.');
  config = { brandName: 'Proposal Builder', ...((await res.json()) as Partial<AppConfig>) } as AppConfig;
  return config;
}

export function getConfig(): AppConfig {
  if (!config) throw new Error('Config not loaded');
  return config;
}
