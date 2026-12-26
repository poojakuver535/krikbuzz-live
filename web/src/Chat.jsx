import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

export function Chat({ matchId, user, askLogin, messages, onSent }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const log = useRef(null);
  const follow = useRef(true); // stop following when the fan scrolls up to read

  useEffect(() => {
    if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);

  async function send(event) {
    event.preventDefault();
    if (!user) return askLogin();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { message } = await api(`/matches/${matchId}/chat`, { method: 'POST', body: { text } });
      follow.current = true;
      onSent(message);
      setText('');
    } catch (e) {
      setError(e.message); // the text stays, so it can be corrected
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat">
      <div
        className="chat-log" ref={log} role="log" aria-label="Fan chat" tabIndex={0}
        onScroll={({ target }) => { follow.current = target.scrollHeight - target.scrollTop - target.clientHeight < 60; }}
      >
        {!messages && <p className="loading">Loading the chat…</p>}
        {messages?.length === 0 && <p className="empty">No messages yet. Say something about that last over.</p>}
        {messages?.map((m) => (
          <p key={m.id} className={m.userId === user?.id ? 'mine' : ''}><strong>{m.name}</strong> {m.text}</p>
        ))}
      </div>
      <form onSubmit={send}>
        <label className="sr-only" htmlFor="chat-text">Your message</label>
        <input id="chat-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={280} autoComplete="off"
          placeholder={user ? 'Message the other fans' : 'Log in to chat'} aria-describedby="chat-error" />
        <button type="submit" className="main-button" disabled={busy}>Send</button>
      </form>
      <p id="chat-error" className={error ? 'notice bad' : ''} role="alert">{error}</p>
    </div>
  );
}
