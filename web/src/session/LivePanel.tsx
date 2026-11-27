import { useEffect, useRef, useState } from "react";

import { Avatar } from "../components/ui";
import { fmtTime } from "../lib/format";
import type { LiveSession } from "./useLiveSession";

export function LivePanel({ live, enabled, setEnabled, t, onSeek }: {
  live: LiveSession; enabled: boolean; setEnabled(on: boolean): void; t: number; onSeek(t: number): void;
}) {
  const [text, setText] = useState("");
  const [anchor, setAnchor] = useState(true);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [live.chat.length]);

  if (!enabled) {
    return (
      <div className="panel-section col">
        <h3>Live review session</h3>
        <div className="muted small">Watch this recording together: the host controls playback, everyone sees each other's
          playhead, new labels appear for all in real time, and you can chat or talk (optional voice).</div>
        <div><button className="primary" onClick={() => setEnabled(true)}>Join live session</button></div>
      </div>
    );
  }
  const name = (id: string | null) => live.members.find((m) => m.conn_id === id)?.name ?? "—";
  return (
    <div>
      <div className="panel-section col">
        <div className="row">
          <span className={`dot ${live.connected ? "ok" : live.connecting ? "warn" : "bad"}`} />
          <b className="grow">{live.connected ? "Connected" : live.connecting ? "Connecting…" : "Disconnected"}</b>
          <button className="sm" onClick={() => setEnabled(false)}>Leave</button>
        </div>
        {live.error && <div className="notice bad small">{live.error}</div>}
        <div className="small muted">Host: <b>{live.isHost ? "you" : name(live.host)}</b> · clock offset {live.offsetMs} ms</div>
        <div className="row wrap">
          {!live.isHost && <label className="check small"><input type="checkbox" checked={live.follow} onChange={(e) => live.setFollow(e.target.checked)} />Follow host</label>}
          {!live.isHost && <button className="sm" onClick={live.takeHost}>Take host</button>}
          {live.isHost && <label className="check small"><input type="checkbox" checked={live.freeControl} onChange={(e) => live.setFreeControl(e.target.checked)} />Anyone can control playback</label>}
        </div>
        <div className="row">
          <button className={`sm ${live.voiceOn ? "active" : ""}`} onClick={live.toggleVoice} disabled={!live.connected}>
            🎙 {live.voiceOn ? "Voice on" : "Join voice"}</button>
          {live.voiceOn && <button className="sm" onClick={live.toggleMute}>{live.voiceMuted ? "Unmute" : "Mute"}</button>}
          {live.voiceOn && <span className="faint tiny">{live.voicePeers} connected</span>}
        </div>
        {live.voiceError && <div className="notice warn tiny">Voice unavailable: {live.voiceError}. Sync and chat still work.</div>}
      </div>
      <div className="panel-section col" style={{ gap: 4 }}>
        <h4>In the room · {live.members.length}</h4>
        {live.members.map((m) => (
          <div key={m.conn_id} className="row small">
            <Avatar name={m.name} color={m.color} />
            <span className="grow">{m.name}{m.conn_id === live.myId ? " (you)" : ""}{m.conn_id === live.host ? " · host" : ""}</span>
            {m.presence.t !== undefined && (
              <button className="ghost sm mono" onClick={() => onSeek(m.presence.t!)} title="Jump to their playhead">
                {m.presence.playing ? "▶" : "❚❚"} {fmtTime(m.presence.t, false)}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="panel-section col">
        <h4>Chat</h4>
        <div className="chat" style={{ maxHeight: 280, overflow: "auto" }}>
          {live.chat.length === 0 && <div className="faint small">No messages yet.</div>}
          {live.chat.map((c, i) => (
            <div key={i} className="msg">
              <span className="who">{c.name}</span>
              {c.t !== null && <button className="ghost sm mono" onClick={() => onSeek(c.t!)}>{fmtTime(c.t, false)}</button>}
              <div>{c.text}</div>
            </div>
          ))}
          <div ref={end} />
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { live.sendChat(text.trim(), anchor ? t : null); setText(""); } }}>
          <input className="grow" placeholder="Message the room" value={text} onChange={(e) => setText(e.target.value)} disabled={!live.connected} />
          <button type="submit" disabled={!live.connected || !text.trim()}>Send</button>
        </form>
        <label className="check tiny"><input type="checkbox" checked={anchor} onChange={(e) => setAnchor(e.target.checked)} />Attach current time ({fmtTime(t, false)})</label>
      </div>
    </div>
  );
}
