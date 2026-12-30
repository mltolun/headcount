interface AiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface Env {
  /** `block` refuses text that looks like a prompt injection. Otherwise it is flagged and held for review. */
  INJECTION_FILTER?: string;
  DB: D1Database;
  ASSETS: Fetcher;
  RUN_QUEUE?: Queue<QueueMessage>;
  AI?: AiBinding;
  /** Optional: fixes the passcode. Otherwise the owner creates one in the browser. */
  APP_PASSWORD?: string;
  /** One-time code that allows creating the passcode. */
  SETUP_CODE?: string;
  SESSION_SECRET?: string;
  /** Optional search providers for read-only web research. Falls back to DuckDuckGo HTML search. */
  TAVILY_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
}

interface RunQueueMessage {
  type: 'run';
  runId: string;
}

interface FeedbackQueueMessage {
  type: 'feedback';
  reviewId: string;
}

export type QueueMessage = RunQueueMessage | FeedbackQueueMessage;

export interface AppEnv {
  Bindings: Env;
  /** `owner` is set for a signed-in session, `source` when a connected tool's own token signed the request. */
  Variables: {
    owner?: boolean;
    source?: { id: string; name: string; mask: boolean };
    requestId?: string;
  };
}
