import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const IDEAS = ['Who is the top scorer?', 'Who has the most wickets?', 'How did the last wicket fall?', 'What do they need to win?'];
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

export function Ask({ matchId, user, askLogin }) {
  const [question, setQuestion] = useState('');
  const [thread, setThread] = useState([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);
  const recogniser = useRef(null);

  useEffect(() => () => {
    recogniser.current?.abort();
    window.speechSynthesis?.cancel();
  }, []);

  async function ask(text, { aloud = false } = {}) {
    if (!user) return askLogin();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const reply = await api(`/matches/${matchId}/ask`, { method: 'POST', body: { question: text } });
      setThread((t) => [{ id: Date.now(), question: text, ...reply }, ...t].slice(0, 20));
      setQuestion('');
      if (aloud && window.speechSynthesis) {
        window.speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(reply.answer), { lang: 'en-IN' }));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function listen() {
    if (!user) return askLogin();
    if (listening) return recogniser.current.stop();
    window.speechSynthesis?.cancel();
    const r = Object.assign(new Recognition(), { lang: 'en-IN', interimResults: false });
    recogniser.current = r;
    r.onresult = (event) => {
      const heard = event.results[0][0].transcript;
      setQuestion(heard);
      ask(heard, { aloud: true });
    };
    r.onerror = ({ error: reason }) => {
      if (reason === 'aborted') return;
      setError(reason === 'not-allowed' ? 'Allow the microphone in your browser to ask by voice.' : 'I did not catch that. Try again, or type the question.');
    };
    r.onend = () => setListening(false);
    setError(null);
    setListening(true);
    r.start();
  }

  return (
    <div className="ask">
      <form onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <label htmlFor="question">Ask about this match</label>
        <div className="ask-row">
          <input id="question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} autoComplete="off" placeholder="Who is the top scorer?" />
          {Recognition && <button type="button" aria-pressed={listening} onClick={listen}>{listening ? 'Listening…' : 'Speak'}</button>}
          <button type="submit" className="main-button" disabled={busy}>{busy ? 'Checking…' : 'Ask'}</button>
        </div>
      </form>
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="ideas">
        {IDEAS.map((idea) => <button type="button" key={idea} disabled={busy} onClick={() => ask(idea)}>{idea}</button>)}
      </div>
      <div className="answers" aria-live="polite">
        {thread.length === 0 && <p className="empty">Answers come only from the balls bowled in this match. If the data cannot answer, you will be told so.</p>}
        {thread.map((item) => (
          <article key={item.id}>
            <h3>{item.question}</h3>
            <p>{item.answer}</p>
            {!item.refused && <p className="source">Correct as of ball {item.seq} of the feed</p>}
          </article>
        ))}
      </div>
    </div>
  );
}
