interface AiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  RUN_QUEUE?: Queue<RunQueueMessage>;
  AI?: AiBinding;
  /** Optional: fixes the passcode. Otherwise the owner creates one in the browser. */
  APP_PASSWORD?: string;
  /** One-time code that allows creating the passcode. */
  SETUP_CODE?: string;
  SESSION_SECRET?: string;
  LLM_API_KEY?: string;
  /** Optional: comma-separated hosts the API key may be sent to. Defaults to api.openai.com. */
  LLM_ALLOWED_HOSTS?: string;
  SIGNALS_TOKEN?: string;
  /** Optional pair: approved gates are sent to this https URL, signed with the secret. */
  ACTION_WEBHOOK_URL?: string;
  ACTION_WEBHOOK_SECRET?: string;
  /** Optional: a Slack-style or Discord webhook that hears about new approvals and failures. */
  ALERT_WEBHOOK_URL?: string;
}

export interface RunQueueMessage {
  type: 'run';
  runId: string;
  /** Server-set. The consumer reads the tenant from the stored run and refuses a message that disagrees. */
  tenantId: string;
}

export interface AppEnv {
  Bindings: Env;
  /** Set by auth middleware from a verified session or connected-tool token, never from client input. */
  Variables: {
    source?: { id: string; name: string; mask: boolean; tenantId: string };
    tenantId: string;
    actor: 'owner' | 'source' | 'signal';
  };
}
