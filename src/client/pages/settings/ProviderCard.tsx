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
    desc: 'OpenAI, OpenRouter, Groq, and similar. Add your API key here.',
  },
];

const fromSettings = (s: Settings) => ({
  provider: s.provider,
  model: s.model,
  baseUrl: s.base_url,
  apiKey: '',
  clearKey: false,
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
  const { provider, model, baseUrl, apiKey, clearKey, budget, dailyLimit, priceIn, priceOut, strictGates } = form;
  const { saving, save: send } = useSave(onSaved);
  const savedKey = meta.api_key_configured && !clearKey;
  const keyReady = savedKey || apiKey.trim().length > 0;
  const providerReady =
    provider === 'simulation' ? true : provider === 'workers_ai' ? meta.ai_binding : keyReady && baseUrl.trim() !== '';
  const dirty =
    provider !== s.provider ||
    model.trim() !== s.model ||
    baseUrl.trim() !== s.base_url ||
    apiKey.trim() !== '' ||
    clearKey ||
    numeric(budget) !== s.monthly_budget_usd ||
    numeric(dailyLimit) !== s.daily_run_limit ||
    numeric(priceIn) !== s.price_in_usd ||
    numeric(priceOut) !== s.price_out_usd ||
    strictGates !== s.strict_gates;

  const save = async () => {
    const changes: Record<string, unknown> = {
      provider,
      model,
      base_url: baseUrl,
      monthly_budget_usd: numeric(budget),
      daily_run_limit: numeric(dailyLimit),
      price_in_usd: numeric(priceIn),
      price_out_usd: numeric(priceOut),
      strict_gates: strictGates,
    };
    if (apiKey.trim()) changes.api_key = apiKey.trim();
    if (clearKey) changes.clear_api_key = true;
    const ok = await send(
      changes,
      provider === 'simulation'
        ? 'Saved. Agents now use simulated work.'
        : `Saved. New runs use ${PROVIDER_LABEL[provider]}.`,
    );
    if (ok) set({ apiKey: '', clearKey: false });
  };
  const canSave =
    dirty &&
    !saving &&
    (provider !== 'openai_compatible' || (keyReady && baseUrl.trim() !== '')) &&
    (provider !== 'workers_ai' || meta.ai_binding);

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
      {provider === 'openai_compatible' && !keyReady && (
        <div className="callout error" style={{ marginBottom: 13, display: 'flex', gap: 8 }}>
          <AlertTriangle size={17} style={{ flex: '0 0 17px', marginTop: 2 }} />
          <span>Enter an API key below before switching to an OpenAI-compatible provider.</span>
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
        <>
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
              Starts with https. Headcount adds <span className="code-chip">/chat/completions</span>. Redirects are
              never followed.
            </span>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="set-key">
              API key
            </label>
            <input
              id="set-key"
              className="input mono"
              type="password"
              value={apiKey}
              maxLength={512}
              autoComplete="new-password"
              onChange={(e) => set({ apiKey: e.target.value, clearKey: false })}
              placeholder={
                meta.api_key_configured
                  ? `Saved${meta.api_key_hint ? ` (${meta.api_key_hint})` : ''} — enter a new key to replace it`
                  : 'Enter your provider API key'
              }
              spellCheck={false}
            />
            <span className="field-hint">
              {meta.api_key_configured
                ? `A key is saved${meta.api_key_hint ? ` (${meta.api_key_hint})` : ''}. It is encrypted at rest and never shown again. Leave this empty to keep it.`
                : 'Stored encrypted in this workspace and only sent to the base URL above.'}
            </span>
          </div>
        </>
      )}

      {meta.api_key_configured && (
        <div className="field">
          <span className="field-label">Saved API key{meta.api_key_hint ? ` (${meta.api_key_hint})` : ''}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="field-hint" style={{ margin: 0 }}>
              {clearKey
                ? provider === 'openai_compatible'
                  ? 'Switch to Simulation or Workers AI to remove the saved key.'
                  : 'The saved key will be removed when you save.'
                : 'Encrypted at rest. Only used by OpenAI-compatible providers.'}
            </span>
            {clearKey ? (
              <button type="button" className="btn btn-sm" onClick={() => set({ clearKey: false })}>
                Keep saved key
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => set({ clearKey: true, apiKey: '' })}
              >
                Remove saved key
              </button>
            )}
          </div>
        </div>
      )}

      <div className="settings-actions">
        <button type="button" className="btn btn-primary" onClick={save} disabled={!canSave}>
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
