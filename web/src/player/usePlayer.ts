// Dual-camera player over a recording timeline made of clip islands.
//
// * The "master" video is the road camera when the clip has one, otherwise the driver camera; the other
//   follows it (corrected whenever it drifts more than one frame at 15 fps).
// * Playback auto-advances to the next clip; gaps between clips are skipped while playing. When paused,
//   the playhead may rest in a gap ("no video here").
// * Media URLs are signed and short-lived: cached until ~60 s before expiry, refetched on a video error.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ApiError, api, errorMessage } from "../api/client";
import type { Camera, Clip } from "../api/types";
import { clamp, islandAt, resolvePlayable, type Island, type Span } from "../lib/timeline";

export const FPS = 15;
const FRAME = 1 / FPS;
const CAMS: Camera[] = ["road", "driver"];

export interface PlayerApi {
  t: number;
  playing: boolean;
  rate: number;
  island: Island | null;
  inGap: boolean;
  buffering: boolean;
  mediaError: Record<Camera, string | null>;
  cameraMissing: Record<Camera, boolean>;
  roadRef: React.RefObject<HTMLVideoElement>;
  driverRef: React.RefObject<HTMLVideoElement>;
  preloadSrc: string | null;
  play(): void;
  pause(): void;
  toggle(): void;
  seek(t: number): void;
  step(dt: number): void;
  setRate(r: number): void;
  setRawRate(r: number): void;
  nextClip(): void;
  prevClip(): void;
  getTime(): number;
  isPlaying(): boolean;
}

interface UrlEntry { url: string; exp: number }

export function usePlayer(taskId: string, clips: Clip[], islands: Island[], span: Span): PlayerApi {
  const roadRef = useRef<HTMLVideoElement>(null);
  const driverRef = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(Math.max(span.start, islands[0]?.start ?? 0));
  const [playing, setPlaying] = useState(false);
  const [rate, setRateState] = useState(1);
  const [cur, setCur] = useState<number | null>(null);
  const [inGap, setInGap] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [mediaError, setMediaError] = useState<Record<Camera, string | null>>({ road: null, driver: null });
  const [preloadSrc, setPreloadSrc] = useState<string | null>(null);

  const tRef = useRef(t);
  const playingRef = useRef(false);
  const rateRef = useRef(1);
  const curRef = useRef<number | null>(null);
  const gapRef = useRef(false);
  const pending = useRef<Record<Camera, number | null>>({ road: null, driver: null });
  const loadToken = useRef(0);
  const retried = useRef<Record<string, boolean>>({});
  const urls = useRef(new Map<string, UrlEntry>());

  const clipById = useMemo(() => new Map(clips.map((c) => [c.id, c])), [clips]);
  const hasCam = useCallback((idx: number | null, cam: Camera) => {
    if (idx === null) return false;
    const c = clipById.get(islands[idx]?.id ?? "");
    return !!c && c.cameras.includes(cam);
  }, [clipById, islands]);

  const video = (cam: Camera) => (cam === "road" ? roadRef.current : driverRef.current);
  const masterCam = useCallback((idx: number | null): Camera => (hasCam(idx, "road") ? "road" : "driver"), [hasCam]);

  const getUrl = useCallback(async (clipId: string, cam: Camera, force = false): Promise<string> => {
    const key = `${clipId}:${cam}`;
    const hit = urls.current.get(key);
    if (!force && hit && hit.exp * 1000 - Date.now() > 60_000) return hit.url;
    const m = await api.media(taskId, clipId, cam);
    urls.current.set(key, { url: m.url, exp: m.expires_at });
    return m.url;
  }, [taskId]);

  const describeMediaError = (e: unknown): string => {
    if (e instanceof ApiError && e.status === 409) return "Browser playback is disabled on OpenDriveDB (derived media not enabled).";
    if (e instanceof ApiError && e.status === 403) return "OpenDriveDB refused media access (no media:view grant for the annotate service).";
    return `Could not load video: ${errorMessage(e)}`;
  };

  const loadClip = useCallback(async (idx: number, local: number, autoplay: boolean) => {
    const island = islands[idx];
    if (!island) return;
    const token = ++loadToken.current;
    curRef.current = idx;
    gapRef.current = false;
    setCur(idx);
    setInGap(false);
    tRef.current = island.start + local;
    setT(tRef.current);
    playingRef.current = autoplay;
    setPlaying(autoplay);
    setMediaError({ road: null, driver: null });
    await Promise.all(CAMS.map(async (cam) => {
      const v = video(cam);
      if (!v) return;
      if (!hasCam(idx, cam)) {
        v.removeAttribute("src");
        v.load();
        return;
      }
      try {
        const url = await getUrl(island.id, cam);
        if (token !== loadToken.current) return;
        pending.current[cam] = local;
        if (v.src !== url) {
          v.src = url;
          v.playbackRate = rateRef.current;
        } else if (v.readyState >= 1) {
          v.currentTime = local;
          pending.current[cam] = null;
          if (autoplay) void v.play().catch(() => undefined);
        }
      } catch (e) {
        if (token === loadToken.current) setMediaError((m) => ({ ...m, [cam]: describeMediaError(e) }));
      }
    }));
    // preload the next clip's master camera
    const nx = islands[idx + 1];
    if (nx) {
      try {
        setPreloadSrc(await getUrl(nx.id, masterCam(idx + 1)));
      } catch {
        setPreloadSrc(null);
      }
    } else setPreloadSrc(null);
  }, [islands, hasCam, getUrl, masterCam]);

  // element event wiring
  useEffect(() => {
    const cleanups: (() => void)[] = [];
    CAMS.forEach((cam) => {
      const v = video(cam);
      if (!v) return;
      const onMeta = () => {
        const p = pending.current[cam];
        if (p !== null) {
          v.currentTime = Math.min(p, Math.max(0, (v.duration || p) - 0.05));
          pending.current[cam] = null;
        }
        v.playbackRate = rateRef.current;
        if (playingRef.current) void v.play().catch(() => undefined);
      };
      const onError = () => {
        const idx = curRef.current;
        if (idx === null || !v.getAttribute("src")) return;
        const island = islands[idx];
        const key = `${island.id}:${cam}:${loadToken.current}`;
        if (!retried.current[key]) {
          // signed URL probably expired: refetch once and resume where we were
          retried.current[key] = true;
          const local = tRef.current - island.start;
          void getUrl(island.id, cam, true).then((url) => {
            pending.current[cam] = local;
            v.src = url;
          }).catch((e) => setMediaError((m) => ({ ...m, [cam]: describeMediaError(e) })));
        } else {
          setMediaError((m) => ({ ...m, [cam]: "This clip could not be decoded by the browser." }));
        }
      };
      const onWaiting = () => setBuffering(true);
      const onPlaying = () => setBuffering(false);
      v.addEventListener("loadedmetadata", onMeta);
      v.addEventListener("error", onError);
      v.addEventListener("waiting", onWaiting);
      v.addEventListener("playing", onPlaying);
      v.addEventListener("canplay", onPlaying);
      cleanups.push(() => {
        v.removeEventListener("loadedmetadata", onMeta);
        v.removeEventListener("error", onError);
        v.removeEventListener("waiting", onWaiting);
        v.removeEventListener("playing", onPlaying);
        v.removeEventListener("canplay", onPlaying);
      });
    });
    return () => cleanups.forEach((f) => f());
  }, [islands, getUrl]);

  // initial load
  useEffect(() => {
    if (!islands.length) return;
    const r = resolvePlayable(islands, tRef.current);
    if (r) void loadClip(r.island.index, r.local, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [islands]);

  // clock loop: read master time, keep slave in sync, advance across clips
  useEffect(() => {
    let raf = 0;
    let lastPush = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const idx = curRef.current;
      if (idx === null || gapRef.current) return;
      const island = islands[idx];
      const mc = masterCam(idx);
      const m = video(mc);
      if (!m || pending.current[mc] !== null || m.readyState < 1) return;
      const local = m.currentTime;
      const s = video(mc === "road" ? "driver" : "road");
      if (s && s.getAttribute("src") && s.readyState >= 1 && pending.current[mc === "road" ? "driver" : "road"] === null) {
        if (Math.abs(s.currentTime - local) > FRAME) s.currentTime = local;
        if (m.paused !== s.paused) {
          if (m.paused) s.pause(); else void s.play().catch(() => undefined);
        }
        if (s.playbackRate !== m.playbackRate) s.playbackRate = m.playbackRate;
      }
      tRef.current = island.start + local;
      const len = island.end - island.start;
      if (playingRef.current && (m.ended || local >= len - 0.04)) {
        const nx = islands[idx + 1];
        if (nx) void loadClip(idx + 1, 0, true);
        else {
          playingRef.current = false;
          setPlaying(false);
          m.pause();
        }
      }
      if (now - lastPush > 33) {
        lastPush = now;
        setT(tRef.current);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [islands, masterCam, loadClip]);

  const pauseAll = () => CAMS.forEach((c) => video(c)?.pause());

  const seek = useCallback((target: number) => {
    const tt = clamp(target, span.start, span.end);
    const at = islandAt(islands, tt);
    if (at) {
      const local = tt - at.start;
      if (at.index === curRef.current && !gapRef.current) {
        CAMS.forEach((c) => {
          const v = video(c);
          if (v && v.getAttribute("src")) {
            if (v.readyState >= 1 && pending.current[c] === null) v.currentTime = local;
            else pending.current[c] = local;
          }
        });
        tRef.current = tt;
        setT(tt);
      } else {
        void loadClip(at.index, local, playingRef.current);
      }
      return;
    }
    if (playingRef.current) {
      const r = resolvePlayable(islands, tt);
      if (r) { void loadClip(r.island.index, r.local, true); return; }
    }
    pauseAll();
    playingRef.current = false;
    setPlaying(false);
    gapRef.current = true;
    setInGap(true);
    tRef.current = tt;
    setT(tt);
  }, [islands, span, loadClip]);

  const play = useCallback(() => {
    if (gapRef.current || curRef.current === null) {
      const r = resolvePlayable(islands, tRef.current);
      if (r) void loadClip(r.island.index, r.local, true);
      return;
    }
    const island = islands[curRef.current];
    if (tRef.current >= island.end - 0.05) {
      const nx = islands[curRef.current + 1];
      if (nx) { void loadClip(nx.index, 0, true); return; }
    }
    playingRef.current = true;
    setPlaying(true);
    CAMS.forEach((c) => {
      const v = video(c);
      if (v && v.getAttribute("src")) {
        v.playbackRate = rateRef.current;
        void v.play().catch(() => undefined);
      }
    });
  }, [islands, loadClip]);

  const pause = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    pauseAll();
  }, []);

  const setRawRate = useCallback((r: number) => {
    CAMS.forEach((c) => { const v = video(c); if (v) v.playbackRate = r; });
  }, []);

  const setRate = useCallback((r: number) => {
    rateRef.current = r;
    setRateState(r);
    setRawRate(r);
  }, [setRawRate]);

  const step = useCallback((dt: number) => {
    pause();
    seek(tRef.current + dt);
  }, [pause, seek]);

  const nextClip = useCallback(() => {
    const idx = curRef.current;
    const nx = gapRef.current || idx === null ? islands.find((x) => x.start > tRef.current) : islands[idx + 1];
    if (nx) void loadClip(nx.index, 0, playingRef.current);
  }, [islands, loadClip]);

  const prevClip = useCallback(() => {
    const idx = curRef.current;
    if (idx !== null && !gapRef.current && tRef.current - islands[idx].start > 1.5) {
      seek(islands[idx].start);
      return;
    }
    const before = islands.filter((x) => x.end <= tRef.current + 0.01 && x.index !== idx);
    const pv = before[before.length - 1];
    if (pv) void loadClip(pv.index, 0, playingRef.current);
  }, [islands, loadClip, seek]);

  const cameraMissing = {
    road: cur !== null && !inGap && !hasCam(cur, "road"),
    driver: cur !== null && !inGap && !hasCam(cur, "driver"),
  };

  return {
    t, playing, rate, island: cur !== null && !inGap ? islands[cur] : null, inGap, buffering, mediaError, cameraMissing,
    roadRef, driverRef, preloadSrc,
    play, pause, toggle: () => (playingRef.current ? pause() : play()), seek, step, setRate, setRawRate, nextClip, prevClip,
    getTime: () => tRef.current, isPlaying: () => playingRef.current,
  };
}
