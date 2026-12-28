import { useEffect, useState } from 'react';
import { Card } from './Kpi';
import { fmtDateTime } from '../lib/format';

type Source = { configured: boolean; lastRun: number; lastSent: number; lastError: string; campaigns?: string[] };
type Status = { configured: boolean; chats: number; pinger: boolean; hotline: Source; doctors: Source };

/** Telegram missed-call alerts: status, test message, channel invite link, and the setup steps. */
export function AlertsCard() {
  const [st, setSt] = useState<Status | null | 'none'>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [chats, setChats] = useState<{ id: number; name: string; type: string }[] | null>(null);

  const load = () =>
    fetch('/api/alerts/status')
      .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : 'none'))
      .then(setSt)
      .catch(() => setSt('none'));
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);

  const call = async (path: string, method = 'POST') => {
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch(path, { method });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      return j;
    } catch (e) {
      setMsg((e as Error).message);
      return null;
    } finally {
      setBusy(false);
      load();
    }
  };

  if (st === 'none' || st === null) return null;
  const s = st;
  return (
    <Card
      title="Missed-call alerts (Telegram)"
      subtitle="The bot posts every missed call to your Telegram group or channel, around the clock. Add or remove people there."
      actions={
        s.configured ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={busy} onClick={async () => (await call('/api/alerts/test')) && setMsg('Test message sent. Check the channel.')}>Send test</button>
            {s.doctors.configured && <button className="btn" disabled={busy} onClick={async () => (await call('/api/alerts/test?sample=doctors')) && setMsg("Test message sent: a sample doctors' line alert from the latest real missed call.")}>Sample: doctors' line</button>}
            {s.hotline.configured && <button className="btn" disabled={busy} onClick={async () => (await call('/api/alerts/test?sample=1')) && setMsg('Test message sent: a sample hotline alert from the latest real missed call.')}>Sample: hotline</button>}
            <button className="btn primary" disabled={busy} onClick={async () => { const j = await call('/api/alerts/invite'); if (j) setLink(j.link); }}>Invite link</button>
          </div>
        ) : undefined
      }
    >
      {s.configured ? (
        <div className="settings-grid">
          {s.doctors.configured && <SourceRow title="Doctors' line (iHelpBD)" note={`checked every 30 s${s.doctors.campaigns?.length ? ` · ${s.doctors.campaigns.join(', ')}` : ''}`} src={s.doctors} pinger={s.pinger} />}
          {s.hotline.configured && <SourceRow title="Hotline (Brilliant)" note="checked every minute · Brilliant's records can arrive hours late" src={s.hotline} pinger={s.pinger} />}
        </div>
      ) : (
        <>
          <ol className="muted" style={{ fontSize: 13, lineHeight: 1.7, margin: '0 0 8px', paddingLeft: 20 }}>
            <li>In Telegram, open <b>@BotFather</b>, send <code>/newbot</code>, and copy the token it gives you.</li>
            <li>Create a <b>channel</b> (private is fine). In the channel's settings → Administrators, add your bot and allow <b>Post messages</b> and <b>Invite users</b>.</li>
            <li>Post any message in the channel, then press <b>Find channel ID</b> below (needs the token in the settings first).</li>
            <li>Put <code>TELEGRAM_BOT_TOKEN</code> and <code>TELEGRAM_CHAT_ID</code> in <code>.env</code> (or Vercel's Environment Variables) and restart.</li>
          </ol>
          <button className="btn" disabled={busy} onClick={async () => { const j = await call('/api/alerts/chats', 'GET'); if (j) setChats(j.chats); }}>Find channel ID</button>
          {chats && (
            <div style={{ marginTop: 8, fontSize: 13 }}>
              {chats.length ? chats.map((c) => <div key={c.id}><code>{c.id}</code> {c.name} <span className="muted">({c.type})</span></div>) : <span className="muted">Nothing yet. Add the bot as an admin, post a message in the channel, and try again.</span>}
            </div>
          )}
        </>
      )}
      {link && (
        <div className="notice" style={{ marginTop: 10 }}>
          Share this link with staff: <code>{link}</code>{' '}
          <button className="link-btn" onClick={() => navigator.clipboard.writeText(link)}>Copy</button>
          <div className="muted" style={{ fontSize: 12 }}>People who open it ask to join; approve them in the channel's Members → Join requests.</div>
        </div>
      )}
      {msg && <p className={msg.startsWith('Test') ? 'muted' : 'txt-bad'} style={{ margin: '8px 0 0', fontSize: 13 }}>{msg}</p>}
    </Card>
  );
}

function SourceRow({ title, note, src, pinger }: { title: string; note: string; src: Source; pinger: boolean }) {
  return (
    <div className="setting">
      <span>
        {title}
        <small>{note}</small>
        <small>{src.lastRun ? `last check ${fmtDateTime(src.lastRun)}` : pinger ? 'waiting for the pinger' : 'starting'}{src.lastSent ? ` · last alert ${fmtDateTime(src.lastSent)}` : ''}</small>
      </span>
      <b className={src.lastError ? 'txt-bad' : undefined}>{src.lastError ? `Failed: ${src.lastError}` : src.lastRun ? 'Watching' : 'Waiting'}</b>
    </div>
  );
}
