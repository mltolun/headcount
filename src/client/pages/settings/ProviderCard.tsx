import { AlertTriangle, Cloud, Save, Server, Sparkles } from 'lucide-react';
import { PROVIDER_LABEL, type Provider, type Settings } from '@shared/types';
import { Badge, Spinner, Switch } from '../../components/ui';
import { numeric, useForm, useSave, type SettingsCardProps } from './form';

const PROVIDERS: { id: Provider; title: string; desc: string }[] = [
  { id: 'simulation', title: 'Simulation', desc: 'Made-up example work. Free, and needs no account.' },
  { id: 'workers_ai', title: 'Workers AI', desc: 'Models hosted by Cloudflare. Billed to your Cloudflare account.' },
  {
    id: 'openai_compatible',
    title: 'OpenAI-compatible',
    desc: 'OpenAI, OpenRouter, Groq, and similar. Needs your API key.',
  },
];

const fromSettings = (s: Settings) => ({
  provider: s.provider,
  model: s.model,
  baseUrl: s.base_url,
  budget: String(s.monthly_budget_usd),
  dailyLimit: String(s.daily_run_limit),
  priceIn: String(s.price_in_usd),
  priceOut: String(s.price_out_usd),
  strictGates: s.strict_gates,
});

export function ProviderCard({ payload, onSaved }: SettingsCardProps) {
  const s = payload.settings;
  const meta = payload.meta;
  const [form, set] = useForm(fromSettings(s));
  const { provider, model, baseUrl, budget, dailyLimit, priceIn, priceOut, strictGates } = form;
  const { saving, save: send } = useSave(onSaved);
  const providerReady =
    provider === 'simulation' ? true : provider === 'workers_ai' ? meta.ai_binding : meta.api_key_configured;
  const dirty =
    provider !== s.provider ||
    model.trim() !== s.model ||
    baseUrl.trim() !== s.base_url ||
    numeric(budget) !== s.monthly_budget_usd ||
    numeric(dailyLimit) !== s.daily_run_limit ||
    numeric(priceIn) !== s.price_in_usd ||
    numeric(priceOut) !== s.price_out_usd ||
    strictGates !== s.strict_gates;

  const save = () =>
    send(
      {
        provider,
        model,
        base_url: baseUrl,
        monthly_budget_usd: numeric(budget),
        daily_run_limit: numeric(dailyLimit),
        price_in_usd: numeric(priceIn),
        price_out_usd: numeric(priceOut),
        strict_gates: strictGates,
      },
      provider === 'simulation'
        ? 'Saved. Agents now use simulated work.'
        : `Saved. New runs use ${PROVIDER_LABEL[provider]}.`,
    );

  return (
    <section className="card setting-card">
      <div className="setting-card-head">
        <div>
          <h2 className="card-title">Model provider</h2>
        </div>
        <Badge tone={providerReady ? 'green' : 'red'}>{providerReady ? 'Ready' : 'Needs setup'}</Badge>
      </div>

      <div className="provider-grid" role="radiogroup" aria-label="Model provider">
        {PROVIDERS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={provider === p.id}
            className={`provider-option ${provider === p.id ? 'active' : ''}`}
            onClick={() => set({ provider: p.id })}
          >
            <strong>
              {p.id === 'simulation' ? (
                <Sparkles size={14} />
              ) : p.id === 'workers_ai' ? (
                <Cloud size={14} />
              ) : (
                <Server size={14} />
              )}
              {p.title}
            </strong>
            <span>{p.desc}</span>
          </button>
        ))}
      </div>

      {provider === 'simulation' && (
        <div className="note-card" style={{ marginBottom: 13 }}>
          Agents return prepared examples, so you can try approvals, ratings, and schedules before using a real model.
          Anything not in your input is made up.
        </div>
      )}
      {provider === 'workers_ai' && !meta.ai_binding && (
        <div className="callout error" style={{ marginBottom: 13, display: 'flex', gap: 8 }}>
          <AlertTriangle size={17} style={{ flex: '0 0 17px', marginTop: 2 }} />
          <span>
            The <span className="code-chip">AI</span> binding is not present in this deployment. Add{' '}
            <span className="code-chip">{'{ "ai": { "binding": "AI" } }'}</span> to wrangler.jsonc and redeploy before
            using Workers AI.
          </span>
        </div>
      )}
      {provider === 'openai_compatible' && !meta.api_key_configured && (
        <div className="callout error" style={{ marginBottom: 13, display: 'flex', gap: 8 }}>
          <AlertTriangle size={17} style={{ flex: '0 0 17px', marginTop: 2 }} />
          <span>
            No <span className="code-chip">LLM_API_KEY</span> secret is set on this Worker. Add it with{' '}
            <span className="code-chip">npx wrangler secret put LLM_API_KEY</span> before switching, or runs will fail.
          </span>
        </div>
      )}

      <div className="form-row">
        <div className="field">
          <label className="field-label" htmlFor="set-model">
            Model
          </label>
          <input
            id="set-model"
            className="input mono"
            value={model}
            maxLength={120}
            onChange={(e) => set({ model: e.target.value })}
            placeholder={provider === 'workers_ai' ? '@cf/openai/gpt-oss-120b' : 'gpt-4o-mini'}
            spellCheck={false}
          />
          <span className="field-hint">
            {provider === 'workers_ai'
              ? 'For example @cf/openai/gpt-oss-120b'
              : provider === 'openai_compatible'
                ? 'The model name your provider uses.'
                : 'Not used by simulation.'}
          </span>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="set-budget">
            Monthly budget (USD)
          </label>
          <input
            id="set-budget"
            className="input"
            type="number"
            min={0}
            max={10000}
            step={1}
            value={budget}
            onChange={(e) => set({ budget: e.target.value })}
          />
          <span className="field-hint">
            About ${meta.month_spend_usd.toFixed(2)} spent this month. Live models stop at the budget.
          </span>
        </div>
      </div>

      {provider !== 'simulation' && (
        <>
          <div className="form-row">
            <div className="field">
              <label className="field-label" htmlFor="set-daily">
                Live runs per day
              </label>
              <input
                id="set-daily"
                className="input"
                type="number"
                min={0}
                max={10000}
                value={dailyLimit}
                onChange={(e) => set({ dailyLimit: e.target.value })}
              />
              <span className="field-hint">{meta.live_calls_today} used today (UTC), including retries.</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="set-price-in">
                Price per million tokens (USD)
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="set-price-in"
                  className="input"
                  type="number"
                  min={0}
                  step="any"
                  value={priceIn}
                  onChange={(e) => set({ priceIn: e.target.value })}
                  aria-label="Input price per million tokens"
                />
                <input
                  className="input"
                  type="number"
                  min={0}
                  step="any"
                  value={priceOut}
                  onChange={(e) => set({ priceOut: e.target.value })}
                  aria-label="Output price per million tokens"
                />
              </div>
              <span className="field-hint">
                Input, then output. Copy them from your provider: the budget is calculated from these.
              </span>
            </div>
          </div>
          <div className="field">
            <span className="field-label">Strict approval</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 4 }}>
              <Switch
                checked={strictGates}
                onChange={(strictGates) => set({ strictGates })}
                label="Approve every message to customers"
              />
              <span style={{ fontSize: 13 }}>Approve every message to customers</span>
            </div>
            <span className="field-hint">
              When off, only messages with words such as “refund” or “discount” ask for approval, and it can miss
              unusual wording. Live work that read outside text still waits for a spot check.
            </span>
          </div>
        </>
      )}

      {provider === 'openai_compatible' && (
        <div className="field">
          <label className="field-label" htmlFor="set-url">
            Base URL
          </label>
          <input
            id="set-url"
            className="input mono"
            value={baseUrl}
            maxLength={300}
            onChange={(e) => set({ baseUrl: e.target.value })}
            placeholder="https://api.openai.com/v1"
            spellCheck={false}
          />
          <span className="field-hint">
            Starts with https. Headcount adds <span className="code-chip">/chat/completions</span>. Hosts other than
            api.openai.com must be listed in <span className="code-chip">LLM_ALLOWED_HOSTS</span>.
          </span>
        </div>
      )}

      <div className="settings-actions">
        <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty || saving}>
          {saving ? <Spinner size={14} /> : <Save size={14} />} Save provider
        </button>
        {dirty ? (
          <span className="muted" style={{ fontSize: 12 }}>
            Unsaved changes
          </span>
        ) : null}
        {!dirty ? (
          <span className="muted" style={{ fontSize: 12 }}>
            In use: {PROVIDER_LABEL[s.provider]}
            {s.provider === 'simulation' ? '' : `, ${s.model}`}
          </span>
        ) : null}
      </div>
    </section>
  );
}
