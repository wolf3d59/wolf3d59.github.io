// Thin wrapper around lobbylink: JSON messages, host election, roster.

import { P2PGame, LobbyError } from "./lobbylink.js";

export const LOBBY_SERVER = "https://pqrstuvw.xyz/lobbylink";
export const MAX_PLAYERS = 6;

const enc = new TextEncoder(), dec = new TextDecoder();

export class Net {
  selfId: number;
  onMessage: (from: number, msg: any[]) => void = () => {};
  onLeave: (id: number) => void = () => {};
  onJoin: (id: number) => void = () => {};
  onFatal: (why: string) => void = () => {};

  private constructor(private g: P2PGame, public code: string) {
    this.selfId = g.selfId;
    g.onEvent((ev) => {
      if (ev.type === "message") {
        let m: any;
        try { m = JSON.parse(dec.decode(ev.data)); } catch { return; }
        if (Array.isArray(m) && typeof m[0] === "string") this.onMessage(ev.from, m);
      } else if (ev.type === "player-left" || ev.type === "player-replaced") this.onLeave(ev.playerId);
      else if (ev.type === "player-joined" || ev.type === "player-rejoined") this.onJoin(ev.playerId);
      else if (ev.type === "signaling-closed" && ["replaced", "session-superseded", "room-expired"].includes(ev.code)) this.onFatal(ev.message || ev.code);
    });
  }

  static async connect(code: string): Promise<Net> {
    const g = await P2PGame.connect({
      server: LOBBY_SERVER,
      code,
      create: { maxPlayers: MAX_PLAYERS, waitUntilFull: false },
      storageKey: "hoverspeed-" + code,
      storage: "session",
    });
    return new Net(g, code);
  }

  /** Ids of the other players currently in the room. */
  others(): number[] {
    return this.g.players.filter((p) => p.occupied && p.connected && p.id !== this.selfId).map((p) => p.id);
  }
  /** Lowest connected id runs the enemies and the clock. */
  hostId(): number {
    return Math.min(this.selfId, ...this.others());
  }
  isHost(): boolean { return this.hostId() === this.selfId; }

  fast(msg: any[]) {
    try { this.g.broadcastBestEffort(enc.encode(JSON.stringify(msg))); } catch { /* dropped */ }
  }
  sure(msg: any[], to?: number) {
    const bytes = enc.encode(JSON.stringify(msg));
    for (const id of to === undefined ? this.others() : [to]) this.g.sendReliable(id, bytes).catch(() => {});
  }
  close() { this.g.close(); }
}

export function lobbyErrorText(e: unknown): string {
  if (e instanceof LobbyError) {
    if (e.code === "room-full") return "That room is full.";
    if (e.code === "invalid-code") return "Room codes are 4-64 letters, digits, - or _.";
    return `Lobby error: ${e.message}`;
  }
  return "Could not reach the lobby server.";
}
