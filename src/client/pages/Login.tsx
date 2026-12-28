import { useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound } from 'lucide-react';
import { APP_VERSION } from '@shared/catalog';
import { post } from '../api';
import { Spinner } from '../components/ui';
import { friendlyError } from '../utils';

const MINI = [
  { name: 'Support', gate: 'Refunds' },
  { name: 'Content', gate: 'Posting' },
  { name: 'Sales', gate: 'Offers & prices' },
  { name: 'Research', gate: null },
  { name: 'Finance', gate: 'Money moves' },
];

export function Login({
  needsSetup = false,
  missing = [],
  needsPasscode = false,
  canCreate = false,
  onSuccess,
}: {
  needsSetup?: boolean;
  missing?: string[];
  needsPasscode?: boolean;
  canCreate?: boolean;
  onSuccess: () => void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The setup link carries its code after "#", which browsers never send to the server.
  const [linkCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('setup') ?? '');
  const [code, setCode] = useState(linkCode);
  const [repeat, setRepeat] = useState('');
  const creating = needsPasscode && canCreate;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    if (creating && password !== repeat) {
      setError('The two passcodes are not the same.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (creating) await post('/api/auth/setup', { code, password });
      else await post('/api/auth/login', { password });
      if (linkCode) window.history.replaceState({}, '', window.location.pathname);
      setPassword('');
      onSuccess();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <section className="login-left">
        <div className="brand" style={{ cursor: 'default' }}>
          <span className="brand-mark" aria-hidden="true">
            <svg width="21" height="21" viewBox="0 0 64 64" fill="none">
              <path d="M22 20v24M22 32h20M42 20v24" stroke="#1B1A17" strokeWidth="6" strokeLinecap="round" />
            </svg>
          </span>
          <span>
            <span className="brand-name">Headcount</span>
            <span className="brand-sub" style={{ display: 'block' }}>
              One person · five departments · twenty agents
            </span>
          </span>
        </div>

        <div className="login-hero">
          <span className="login-kicker">
            <i /> Open source · runs on Cloudflare
          </span>
          <h1 className="login-title">
            Twenty agents.
            <br />
            <span className="hl">You approve.</span>
          </h1>
          <p className="login-copy">
            Headcount runs AI agents for support, content, sales, research, and finance. They stop and ask you before
            any refund, post, offer, or invoice.
          </p>

          <div className="loginmini" aria-hidden="true">
            <div className="loginmini-you">You</div>
            <div className="loginmini-stem" />
            <div className="loginmini-bus" />
            <div className="loginmini-row">
              {MINI.map((d) => (
                <div className="loginmini-col" key={d.name}>
                  <i />
                  <div className="loginmini-box">{d.name}</div>
                  <div className="loginmini-line" />
                  <div className={`loginmini-box ${d.gate ? 'gate' : ''}`}>{d.gate ?? 'Read only'}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="login-foot">
          <span>Headcount {APP_VERSION}</span>
          <span>·</span>
          <span>MIT license</span>
        </div>
      </section>

      <section className="login-right">
        <div className="login-card">
          <h2>{needsPasscode && !needsSetup ? 'Create your passcode' : 'Sign in'}</h2>

          {needsSetup ? (
            <div className="setup-box">
              <strong>Setup is not finished</strong>
              Check{' '}
              {missing.map((m, i) => (
                <span key={m}>
                  {i > 0 ? ' and ' : ''}
                  <code>{m}</code>
                </span>
              ))}
              . In the project folder, run <code>npm run setup</code> (on your own computer,{' '}
              <code>npm run init:local</code>), then reload this page.
            </div>
          ) : needsPasscode && !canCreate ? (
            <div className="setup-box">
              <strong>You need a setup link</strong>
              In the project folder, run <code>npm run passcode:reset</code> (on your own computer, add{' '}
              <code>-- --local</code>), then open the link it prints.
            </div>
          ) : (
            <form className="login-form" onSubmit={submit}>
              {creating ? (
                <>
                  <p className="login-intro">You will use it to sign in. At least 12 characters.</p>
                  {linkCode ? null : (
                    <>
                      <label className="login-label" htmlFor="setup-code">
                        Setup code
                      </label>
                      <input
                        id="setup-code"
                        className="login-input"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        autoComplete="off"
                        required
                        disabled={busy}
                      />
                      <p className="login-intro">The end of the link the installer printed.</p>
                    </>
                  )}
                </>
              ) : null}
              <label className="login-label" htmlFor="passcode">
                {creating ? 'New passcode' : 'Passcode'}
              </label>
              <input
                id="passcode"
                className="login-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={creating ? 'new-password' : 'current-password'}
                minLength={creating ? 12 : undefined}
                autoFocus
                disabled={busy}
              />
              {creating ? (
                <>
                  <label className="login-label login-label-next" htmlFor="passcode-repeat">
                    Type it again
                  </label>
                  <input
                    id="passcode-repeat"
                    className="login-input"
                    type="password"
                    value={repeat}
                    onChange={(e) => setRepeat(e.target.value)}
                    autoComplete="new-password"
                    required
                    disabled={busy}
                  />
                </>
              ) : null}
              <button className="login-btn" type="submit" disabled={busy || !password}>
                {busy ? <Spinner size={17} /> : <KeyRound size={17} />}
                {busy ? 'Checking…' : creating ? 'Create passcode' : 'Sign in'}
                {!busy && <ArrowRight size={17} />}
              </button>
              {error ? (
                <div className="login-error" role="alert">
                  {error}
                </div>
              ) : null}
            </form>
          )}

          {needsSetup || needsPasscode ? null : (
            <details className="login-hint">
              <summary>Forgot your passcode?</summary>
              In the project folder, run <code>npm run passcode:reset</code> and open the link it prints. On your own
              computer, run <code>npm run passcode:reset -- --local</code>.
            </details>
          )}
        </div>
      </section>
    </main>
  );
}
