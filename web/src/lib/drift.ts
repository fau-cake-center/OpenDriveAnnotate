// Shared-clock math for live sessions (see server realtime.py).

export interface RoomState {
  playing: boolean;
  t: number;
  rate: number;
  at: number; // server ms
}

export function expectedPosition(s: RoomState, serverNowMs: number): number {
  if (!s.playing) return s.t;
  return s.t + (s.rate * (serverNowMs - s.at)) / 1000;
}

export type Correction =
  | { action: "none"; rate: number }
  | { action: "nudge"; rate: number }
  | { action: "seek"; t: number; rate: number };

/**
 * Drift correction. |drift| <= small: keep the room rate. small..large: nudge playbackRate by ±5% toward
 * the expected position. > large (or paused): seek.
 */
export function correction(local: number, expected: number, roomRate: number, playing: boolean,
  small = 0.15, large = 0.5): Correction {
  const drift = local - expected; // > 0: we are ahead
  const abs = Math.abs(drift);
  if (!playing) return abs > 1 / 30 ? { action: "seek", t: expected, rate: roomRate } : { action: "none", rate: roomRate };
  if (abs <= small) return { action: "none", rate: roomRate };
  if (abs <= large) return { action: "nudge", rate: roomRate * (drift > 0 ? 0.95 : 1.05) };
  return { action: "seek", t: expected, rate: roomRate };
}

/** Clock offset (server - client) from ping/pong samples; median of per-sample estimates. */
export function clockOffset(samples: { c: number; s: number; r: number }[]): number {
  if (!samples.length) return 0;
  const est = samples.map(({ c, s, r }) => s - (c + (r - c) / 2)).sort((a, b) => a - b);
  const m = Math.floor(est.length / 2);
  return est.length % 2 ? est[m] : (est[m - 1] + est[m]) / 2;
}
