import type { ArenaEvent, ArenaSnapshot, ArenaSummary } from "../../shared/arena.ts";
import type { PartySummary } from "../../shared/party.ts";
import type { ChatLine, ClientMessage, PlayerState, ServerMessage } from "../../shared/protocol.ts";

function readToken(room: string): string | undefined {
  try {
    return sessionStorage.getItem(`lobby.resume.${room}`) ?? undefined;
  } catch {
    return undefined;
  }
}

export interface NetEvents {
  onWelcome(id: number, players: PlayerState[], chat: ChatLine[]): void;
  onChat(line: ChatLine): void;
  onState(players: PlayerState[], arena?: ArenaSummary, party?: PartySummary): void;
  onEntered(team: "blue" | "orange"): void;
  onLeft(x: number, z: number, full: boolean): void;
  onArena(s: ArenaSnapshot): void;
  onArenaEvent(e: ArenaEvent): void;
  onVoice(data: ArrayBuffer): void;
  /** Draw it: ink for the party room's board, and the secret word for the one drawing. */
  onInk(n: number, piece?: number[], all?: number[][]): void;
  onWord(word: string): void;
  onStatus(state: "connected" | "reconnecting" | "full" | "replaced"): void;
}

export class Net {
  private ws: WebSocket | null = null;
  private retry = 0;
  private closed = false;
  /** Lets a dropped connection, or a reloaded tab, take its old place back within 20 seconds. */
  private token: string | undefined;

  constructor(
    private join: { name: string; hue: number; hair: number },
    private events: NetEvents,
    private room: string,
  ) {
    this.token = readToken(room);
  }

  start(): void {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws?room=${encodeURIComponent(this.room)}`);
    this.ws = ws;
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: "join", ...this.join, resume: this.token }));
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        this.events.onVoice(ev.data);
        return;
      }
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.t === "welcome") {
        this.token = msg.token;
        try {
          sessionStorage.setItem(`lobby.resume.${this.room}`, msg.token);
        } catch {
          // Without storage a reload joins as a new player; reconnects in the same page still resume.
        }
        this.events.onStatus("connected");
        this.events.onWelcome(msg.id, msg.players, msg.chat ?? []);
      } else if (msg.t === "state") this.events.onState(msg.players, msg.arena, msg.party);
      else if (msg.t === "chat") this.events.onChat(msg);
      else if (msg.t === "entered") this.events.onEntered(msg.team);
      else if (msg.t === "left") this.events.onLeft(msg.x, msg.z, msg.full === true);
      else if (msg.t === "arena") this.events.onArena(msg);
      else if (msg.t === "ev") this.events.onArenaEvent(msg);
      else if (msg.t === "ink") this.events.onInk(msg.n, msg.s, msg.all);
      else if (msg.t === "word") this.events.onWord(msg.word);
      else if (msg.t === "full" || msg.t === "replaced") {
        // Reconnecting after either would fight the other tab for the same seat.
        this.closed = true;
        this.events.onStatus(msg.t);
      }
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.events.onStatus("reconnecting");
      // Backoff keeps a restarting server from being hammered by every open tab.
      setTimeout(() => this.start(), Math.min(5000, 500 * 2 ** this.retry++));
    };
  }

  send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  sendBinary(data: Uint8Array): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(data as Uint8Array<ArrayBuffer>);
  }

  sendMove(x: number, z: number, ry: number): void {
    this.send({ t: "move", x, z, ry });
  }
}
