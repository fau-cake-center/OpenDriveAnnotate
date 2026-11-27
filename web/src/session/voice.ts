// Optional WebRTC voice: a small mesh over the room's "signal" relay.
// Protocol: a peer that turns voice on sends {kind:"hello"} to everyone; any peer that already has voice
// on answers with an offer. Failure is non-fatal: the session keeps working over the WebSocket.

type SignalData =
  | { kind: "hello" }
  | { kind: "offer"; sdp: RTCSessionDescriptionInit }
  | { kind: "answer"; sdp: RTCSessionDescriptionInit }
  | { kind: "ice"; candidate: RTCIceCandidateInit }
  | { kind: "bye" };

function iceServers(): RTCIceServer[] {
  try {
    const raw = import.meta.env.VITE_ICE_SERVERS as string | undefined;
    return raw ? (JSON.parse(raw) as RTCIceServer[]) : [];
  } catch {
    return [];
  }
}

export class VoiceMesh {
  private stream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private audio = new Map<string, HTMLAudioElement>();
  muted = false;

  constructor(private send: (to: string, data: SignalData) => void, private onChange: () => void) {}

  get active(): boolean {
    return this.stream !== null;
  }

  connectedPeers(): string[] {
    return [...this.peers.entries()].filter(([, pc]) => pc.connectionState === "connected").map(([id]) => id);
  }

  async start(others: string[]): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
    others.forEach((id) => this.send(id, { kind: "hello" }));
    this.onChange();
  }

  stop(): void {
    this.peers.forEach((pc, id) => { this.send(id, { kind: "bye" }); pc.close(); });
    this.peers.clear();
    this.audio.forEach((a) => { a.pause(); a.srcObject = null; });
    this.audio.clear();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.onChange();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !m));
    this.onChange();
  }

  peerLeft(id: string): void {
    this.peers.get(id)?.close();
    this.peers.delete(id);
    const a = this.audio.get(id);
    if (a) { a.pause(); a.srcObject = null; }
    this.audio.delete(id);
    this.onChange();
  }

  private pc(id: string): RTCPeerConnection {
    const existing = this.peers.get(id);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: iceServers() });
    this.stream?.getTracks().forEach((t) => pc.addTrack(t, this.stream!));
    pc.onicecandidate = (e) => { if (e.candidate) this.send(id, { kind: "ice", candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      let a = this.audio.get(id);
      if (!a) { a = new Audio(); a.autoplay = true; this.audio.set(id, a); }
      a.srcObject = e.streams[0];
      void a.play().catch(() => undefined);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") this.peerLeft(id);
      this.onChange();
    };
    this.peers.set(id, pc);
    return pc;
  }

  async handle(from: string, data: SignalData): Promise<void> {
    if (!this.active) return;
    try {
      if (data.kind === "hello") {
        const pc = this.pc(from);
        await pc.setLocalDescription(await pc.createOffer());
        this.send(from, { kind: "offer", sdp: pc.localDescription!.toJSON() });
      } else if (data.kind === "offer") {
        const pc = this.pc(from);
        await pc.setRemoteDescription(data.sdp);
        await pc.setLocalDescription(await pc.createAnswer());
        this.send(from, { kind: "answer", sdp: pc.localDescription!.toJSON() });
      } else if (data.kind === "answer") {
        await this.peers.get(from)?.setRemoteDescription(data.sdp);
      } else if (data.kind === "ice") {
        await this.peers.get(from)?.addIceCandidate(data.candidate);
      } else if (data.kind === "bye") {
        this.peerLeft(from);
      }
    } catch {
      this.peerLeft(from);
    }
  }
}

export type { SignalData };
