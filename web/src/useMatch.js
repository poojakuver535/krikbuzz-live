// All live data of one match. Load a snapshot over HTTP, then follow the
// WebSocket. After a lost connection we reconnect with the last seq we have, and
// the server first sends every ball we missed.
import { useEffect, useReducer } from 'react';
import { api, storage } from './api.js';

const EMPTY = {
  match: null, balls: [], summaries: [], leaderboard: null, chat: null,
  viewers: null, connection: 'connecting', error: null, lastOver: null, previousRound: null, savedAt: null,
};

function reducer(state, action) {
  switch (action.type) {
    case 'snapshot': return {
      ...state, ...action.data, error: null, savedAt: action.savedAt ?? null,
    };
    case 'ball': {
      const last = state.balls.at(-1);
      if (last && action.seq <= last.seq) return state; // seen before
      const newRound = last && action.round !== last.round;
      return {
        ...state,
        savedAt: null,
        balls: newRound ? [action] : [...state.balls, action],
        previousRound: newRound ? state.balls : state.previousRound,
        summaries: newRound ? [] : state.summaries,
      };
    }
    case 'commentary': return {
      ...state,
      balls: state.balls.map((ball) => (ball.seq === action.seq
        ? { ...ball, commentary: action.commentary, commentarySource: action.commentarySource } : ball)),
    };
    case 'over': return { ...state, lastOver: action };
    case 'summary': return { ...state, summaries: [action.summary, ...state.summaries] };
    case 'leaderboard': return { ...state, leaderboard: action.leaderboard };
    case 'chat': return state.chat?.some((m) => m.id === action.message.id) ? state
      : { ...state, chat: [...(state.chat ?? []), action.message].slice(-200) };
    case 'chatLoaded': return { ...state, chat: action.messages };
    case 'viewers': return { ...state, viewers: action.viewers };
    case 'status': return { ...state, match: { ...state.match, status: action.status } };
    case 'connection': return { ...state, connection: action.connection };
    case 'error': return { ...state, error: action.message };
    default: return state;
  }
}

export function useMatch(matchId) {
  const [state, dispatch] = useReducer(reducer, EMPTY);

  useEffect(() => {
    let closed = false;
    let socket;
    let timer;
    let attempt = 0;
    let lastSeq = null;
    let lastHeard = 0;
    let snapshot = null; // what we keep for offline use

    async function load() {
      try {
        const data = await api(`/matches/${encodeURIComponent(matchId)}`);
        if (closed) return;
        snapshot = data;
        lastSeq = data.match.seq;
        storage.set(`match:${matchId}`, { ...data, savedAt: Date.now() });
        dispatch({ type: 'snapshot', data });
        connect();
        api(`/matches/${matchId}/leaderboard`).then(({ leaderboard }) => dispatch({ type: 'leaderboard', leaderboard })).catch(() => {});
        api(`/matches/${matchId}/chat`).then(({ messages }) => dispatch({ type: 'chatLoaded', messages })).catch(() => {});
      } catch (error) {
        if (closed) return;
        const { savedAt, ...saved } = storage.get(`match:${matchId}`) ?? {};
        if (error.status === 0 && saved.match) {
          dispatch({ type: 'snapshot', data: saved, savedAt });
          dispatch({ type: 'connection', connection: 'offline' });
        } else dispatch({ type: 'error', message: error.message });
        if (error.status !== 404) retry(load);
      }
    }

    function retry(what) {
      clearTimeout(timer);
      // 0.5 s, 1 s, 2 s ... 15 s, plus a random part so that fans do not all
      // come back in the same instant after a server restart
      const delay = Math.min(15_000, 500 * 2 ** attempt) * (0.5 + Math.random());
      attempt += 1;
      timer = setTimeout(what, delay);
    }

    function connect() {
      if (closed) return;
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const current = new WebSocket(`${scheme}://${location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeq}`);
      socket = current;
      lastHeard = Date.now();
      current.onmessage = ({ data }) => {
        if (current !== socket) return;
        lastHeard = Date.now();
        const message = JSON.parse(data);
        if (message.type === 'hello') {
          attempt = 0;
          dispatch({ type: 'connection', connection: 'live' });
          return;
        }
        if (message.type === 'ball') {
          if (message.seq <= lastSeq) return;
          lastSeq = message.seq;
          keep(message);
        }
        dispatch(message);
      };
      current.onclose = () => {
        if (closed || current !== socket) return;
        dispatch({ type: 'connection', connection: navigator.onLine ? 'reconnecting' : 'offline' });
        retry(connect);
      };
    }

    /** Save the scorecard now and then, so it opens without a network. */
    function keep(ball) {
      const sameRound = snapshot.balls.at(-1)?.round === ball.round;
      snapshot = { ...snapshot, balls: sameRound ? [...snapshot.balls, ball] : [ball] };
      if (ball.seq % 4 === 0) storage.set(`match:${matchId}`, { ...snapshot, savedAt: Date.now() });
    }

    // The server speaks every 4 s. Silence means the connection is dead, even if
    // the phone has not noticed yet.
    const watchdog = setInterval(() => {
      if (socket?.readyState === WebSocket.OPEN && Date.now() - lastHeard > 12_000) reconnectNow();
    }, 3000);
    function reconnectNow() {
      if (lastSeq === null) {
        clearTimeout(timer);
        load();
        return;
      }
      clearTimeout(timer);
      const old = socket;
      connect();
      old?.close();
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && socket && socket.readyState > WebSocket.OPEN) reconnectNow();
    };
    window.addEventListener('online', reconnectNow);
    document.addEventListener('visibilitychange', onVisible);

    load();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(watchdog);
      window.removeEventListener('online', reconnectNow);
      document.removeEventListener('visibilitychange', onVisible);
      socket?.close();
    };
  }, [matchId]);

  return [state, dispatch];
}
