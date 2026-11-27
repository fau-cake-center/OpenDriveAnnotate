// Live review session client (server: realtime.py).
import { useCallback, useEffect, useRef, useState } from "react";

import { wsUrl } from "../api/client";
import type { Annotation, Comment, Task } from "../api/types";
import { clockOffset, correction, expectedPosition, type RoomState } from "../lib/drift";
import type { PlayerApi } from "../player/usePlayer";
import { VoiceMesh, type SignalData } from "./voice";

export interface Member {
  conn_id: string;
  user: string;
  name: string;
  color: string;
  presence: { t?: number; playing?: boolean };
}

export interface ChatMsg { from: string; name: string; text: string; t: number | null; at: number }

export interface LiveSession {
  connected: boolean;
  connecting: boolean;
  error: string | null;
  members: Member[];
  myId: string | null;
  host: string | null;
  isHost: boolean;
  freeControl: boolean;
  canControl: boolean;
  follow: boolean;
  offsetMs: number;
  chat: ChatMsg[];
  voiceOn: boolean;
  voiceMuted: boolean;
  voicePeers: number;
  voiceError: string | null;
  setFollow(on: boolean): void;
  sendControl(action: "play" | "pause" | "seek" | "rate", t: number, rate?: number): void;
  sendChat(text: string, t: number | null): void;
  takeHost(): void;
  setFreeControl(on: boolean): void;
  toggleVoice(): void;
  toggleMute(): void;
}

interface Handlers {
  onAnnotation(a: Annotation, by: string): void;
  onComment(c: Comment): void;
  onTask(t: Task): void;
  onInfo(msg: string): void;
}

type ServerMsg =
  | { type: "welcome"; conn_id: string; state: RoomState; host: string | null; free_control: boolean; members: Member[]; server_time: number }
  | { type: "joined"; member: Member; host: string | null }
  | { type: "left"; conn_id: string; host: string | null }
  | { type: "state"; state: RoomState; by: string; server_time: number }
  | { type: "presence"; conn_id: string; presence: Member["presence"] }
  | { type: "host"; host: string }
  | { type: "free_control"; on: boolean }
  | { type: "pong"; c: number; s: number }
  | { type: "signal"; from: string; data: SignalData }
  | { type: "chat"; from: string; name: string; text: string; t: number | null; at: number }
  | { type: "annotation"; action: string; annotation: Annotation; by: string }
  | { type: "comment"; comment: Comment }
  | { type: "task"; task: Task }
  | { type: "error"; error: string };

export function useLiveSession(taskId: string, enabled: boolean, player: PlayerApi, h: Handlers): LiveSession {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [host, setHost] = useState<string | null>(null);
  const [freeControl, setFree] = useState(false);
  const [follow, setFollowState] = useState(true);
  const [offsetMs, setOffsetMs] = useState(0);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [, bumpVoice] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const ws = useRef<WebSocket | null>(null);
  const samples = useRef<{ c: number; s: number; r: number }[]>([]);
  const offset = useRef(0);
  const room = useRef<RoomState | null>(null);
  const followRef = useRef(true);
  const myIdRef = useRef<string | null>(null);
  const hostRef = useRef<string | null>(null);
  const freeRef = useRef(false);
  const playerRef = useRef(player);
  playerRef.current = player;
  const hRef = useRef(h);
  hRef.current = h;
  const voice = useRef<VoiceMesh | null>(null);
  const membersRef = useRef<Member[]>([]);
  membersRef.current = members;

  const send = useCallback((msg: object) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg));
  }, []);

  const serverNow = () => Date.now() + offset.current;
  const isFollower = () => followRef.current && hostRef.current !== myIdRef.current;

  const apply = useCallback((s: RoomState) => {
    const p = playerRef.current;
    const exp = expectedPosition(s, serverNow());
    if (Math.abs(p.getTime() - exp) > 0.05) p.seek(exp);
    p.setRate(s.rate);
    if (s.playing && !p.isPlaying()) p.play();
    if (!s.playing && p.isPlaying()) p.pause();
  }, []);

  useEffect(() => {
    if (!enabled) return;
    setConnecting(true);
    setError(null);
    const sock = new WebSocket(wsUrl(taskId));
    ws.current = sock;
    if (!voice.current) {
      voice.current = new VoiceMesh((to, data) => send({ type: "signal", to, data }), () => bumpVoice((x) => x + 1));
    }
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let presenceTimer: ReturnType<typeof setInterval> | null = null;
    let syncTimer: ReturnType<typeof setInterval> | null = null;
    let pings = 0;

    const stale = () => ws.current !== sock;
    sock.onopen = () => {
      if (stale()) return;
      setConnected(true);
      setConnecting(false);
      const ping = () => { pings++; send({ type: "ping", c: Date.now() }); };
      ping();
      pingTimer = setInterval(() => { if (pings < 6 || pings % 5 === 0) ping(); else pings++; }, 1500);
      presenceTimer = setInterval(() => {
        const p = playerRef.current;
        send({ type: "presence", t: Math.round(p.getTime() * 100) / 100, playing: p.isPlaying() });
      }, 1000);
      syncTimer = setInterval(() => {
        const s = room.current;
        if (!s || !isFollower()) return;
        const p = playerRef.current;
        if (s.playing !== p.isPlaying()) { apply(s); return; }
        const c = correction(p.getTime(), expectedPosition(s, serverNow()), s.rate, s.playing);
        if (c.action === "seek") p.seek(c.t);
        else p.setRawRate(c.rate);
      }, 400);
    };
    sock.onclose = (e) => {
      if (stale()) return;
      setConnected(false);
      setConnecting(false);
      if (e.code === 4401) setError("Not allowed to join this session.");
      voice.current?.stop();
    };
    sock.onerror = () => { if (!stale()) setError("Connection to the session server failed."); };
    sock.onmessage = (ev) => {
      if (stale()) return;
      let m: ServerMsg;
      try { m = JSON.parse(ev.data as string) as ServerMsg; } catch { return; }
      switch (m.type) {
        case "welcome":
          myIdRef.current = m.conn_id; setMyId(m.conn_id);
          hostRef.current = m.host; setHost(m.host);
          freeRef.current = m.free_control; setFree(m.free_control);
          setMembers(m.members);
          offset.current = m.server_time - Date.now();
          room.current = m.state;
          if (isFollower()) apply(m.state);
          else if (m.host === m.conn_id) {
            // first in the room: publish where we are
            const p = playerRef.current;
            send({ type: "control", action: "seek", t: p.getTime() });
          }
          break;
        case "joined":
          setMembers((xs) => [...xs.filter((x) => x.conn_id !== m.member.conn_id), m.member]);
          hostRef.current = m.host; setHost(m.host);
          hRef.current.onInfo(`${m.member.name} joined`);
          break;
        case "left":
          setMembers((xs) => {
            const who = xs.find((x) => x.conn_id === m.conn_id);
            if (who) hRef.current.onInfo(`${who.name} left`);
            return xs.filter((x) => x.conn_id !== m.conn_id);
          });
          hostRef.current = m.host; setHost(m.host);
          voice.current?.peerLeft(m.conn_id);
          break;
        case "state":
          room.current = m.state;
          if (m.by !== myIdRef.current && isFollower()) apply(m.state);
          break;
        case "presence":
          setMembers((xs) => xs.map((x) => (x.conn_id === m.conn_id ? { ...x, presence: m.presence } : x)));
          break;
        case "host":
          hostRef.current = m.host; setHost(m.host);
          if (m.host === myIdRef.current) hRef.current.onInfo("You are now the host");
          else if (room.current && isFollower()) apply(room.current);
          break;
        case "free_control":
          freeRef.current = m.on; setFree(m.on);
          break;
        case "pong": {
          const r = Date.now();
          samples.current = [...samples.current.slice(-8), { c: m.c, s: m.s, r }];
          offset.current = clockOffset(samples.current);
          setOffsetMs(Math.round(offset.current));
          break;
        }
        case "signal":
          void voice.current?.handle(m.from, m.data);
          break;
        case "chat":
          setChat((xs) => [...xs.slice(-199), { from: m.from, name: m.name, text: m.text, t: m.t, at: m.at }]);
          break;
        case "annotation":
          hRef.current.onAnnotation(m.annotation, m.by);
          break;
        case "comment":
          hRef.current.onComment(m.comment);
          break;
        case "task":
          hRef.current.onTask(m.task);
          break;
        case "error":
          hRef.current.onInfo(m.error);
          break;
      }
    };
    return () => {
      if (pingTimer) clearInterval(pingTimer);
      if (presenceTimer) clearInterval(presenceTimer);
      if (syncTimer) clearInterval(syncTimer);
      voice.current?.stop();
      ws.current = null;
      sock.onopen = sock.onmessage = sock.onerror = sock.onclose = null;
      if (sock.readyState === WebSocket.OPEN) sock.close();
      else if (sock.readyState === WebSocket.CONNECTING) sock.addEventListener("open", () => sock.close());
      setConnected(false);
      setMembers([]);
      setMyId(null);
      myIdRef.current = null;
      room.current = null;
      playerRef.current.setRawRate(playerRef.current.rate);
    };
  }, [enabled, taskId, send, apply]);

  const isHost = !!myId && host === myId;
  const canControl = isHost || freeControl;

  const setFollow = useCallback((on: boolean) => {
    followRef.current = on;
    setFollowState(on);
    if (on && room.current) apply(room.current);
    else playerRef.current.setRawRate(playerRef.current.rate);
  }, [apply]);

  return {
    connected, connecting, error, members, myId, host, isHost, freeControl, canControl, follow, offsetMs, chat,
    voiceOn: !!voice.current?.active, voiceMuted: !!voice.current?.muted,
    voicePeers: voice.current?.connectedPeers().length ?? 0, voiceError,
    setFollow,
    sendControl: (action, t, rate) => {
      if (!(hostRef.current === myIdRef.current || freeRef.current)) return;
      send({ type: "control", action, t, rate });
    },
    sendChat: (text, t) => send({ type: "chat", text, t }),
    takeHost: () => send({ type: "take_host" }),
    setFreeControl: (on) => send({ type: "free_control", on }),
    toggleVoice: () => {
      const v = voice.current;
      if (!v) return;
      if (v.active) { v.stop(); return; }
      setVoiceError(null);
      v.start(membersRef.current.map((x) => x.conn_id).filter((id) => id !== myIdRef.current))
        .catch((e: unknown) => setVoiceError(e instanceof Error ? e.message : "microphone unavailable"));
    },
    toggleMute: () => voice.current?.setMuted(!voice.current.muted),
  };
}
