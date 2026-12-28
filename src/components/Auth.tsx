import { useCallback, useEffect, useState } from 'react';

/**
 * Password lock for the whole app (APP_PASSWORD on the server; required on Vercel).
 * The check is done by the server: without the HttpOnly session cookie, /api/cdr, /api/wallboard
 * and /api/doctors return 401, so hiding this screen in the browser reveals nothing.
 */
export type AuthState =
  | { state: 'checking' }
  | { state: 'ok'; required: boolean; hasApi: boolean }
  | { state: 'login'; error?: string }
  | { state: 'broken'; error: string };

export function useAuth() {
  const [auth, setAuth] = useState<AuthState>({ state: 'checking' });
  const check = useCallback(() => {
    fetch('/api/auth/status')
      .then(async (r) => {
        // no API at all (plain static hosting / old dev server): uploads only, nothing to protect
        if (!r.ok || !r.headers.get('content-type')?.includes('json')) return setAuth({ state: 'ok', required: false, hasApi: false });
        const j = await r.json();
        if (j.error) setAuth({ state: 'broken', error: j.error });
        else setAuth(j.ok ? { state: 'ok', required: !!j.required, hasApi: true } : { state: 'login' });
      })
      .catch(() => setAuth({ state: 'ok', required: false, hasApi: false }));
  }, []);
  useEffect(check, [check]);
  const lock = useCallback(() => {
    fetch('/api/auth/logout', { method: 'POST' }).finally(() => setAuth({ state: 'login' }));
  }, []);
  const expired = useCallback(() => setAuth({ state: 'login', error: 'Your session ended. Sign in again.' }), []);
  return { auth, check, lock, expired };
}

export function Login({ error, onDone }: { error?: string; onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(error ?? '');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return onDone();
      setMsg(j.error || 'Sign-in failed');
    } catch {
      setMsg('Could not reach the server');
    } finally {
      setBusy(false);
      setPw('');
    }
  };
  return (
    <div className="auth-page">
      <form className="drop login-box" style={{ cursor: 'default' }} onSubmit={submit}>
        <img src="/logo.jpg" alt="" />
        <h2>Brilliant Call Analyser</h2>
        <p>Call records and doctor hours are private. Enter the password to continue.</p>
        <input className="ctl" type="password" autoComplete="current-password" autoFocus placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password" />
        {msg && <p className="txt-bad" style={{ margin: '8px 0 0' }}>{msg}</p>}
        <button className="btn primary" type="submit" disabled={busy || !pw} style={{ marginTop: 12 }}>{busy ? 'Checking…' : 'Sign in'}</button>
        <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>You stay signed in for 12 hours on this browser.</p>
      </form>
    </div>
  );
}

export function Locked({ message }: { message: string }) {
  return (
    <div className="auth-page">
      <div className="drop" style={{ cursor: 'default' }}>
        <img src="/logo.jpg" alt="" />
        <h2>The app is locked</h2>
        <p className="txt-bad">{message}</p>
        <p className="muted" style={{ fontSize: 13 }}>Add <code>APP_PASSWORD</code> to the server's environment variables, then redeploy.</p>
      </div>
    </div>
  );
}
