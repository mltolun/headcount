interface AiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface Env {
  /** `block` refuses text that looks like a prompt injection. Otherwise it is flagged and held for review. */
  INJECTION_FILTER?: string;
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
}

export interface AppEnv {
  Bindings: Env;
  /** `owner` is set for a signed-in session, `source` when a connected tool's own token signed the request. */
  Variables: { owner?: boolean; source?: { id: string; name: string; mask: boolean } };
}
