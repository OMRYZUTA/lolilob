import { CHAT_HISTORY, sanitizeChat, type ChatLine } from "../../shared/protocol.ts";

/** Seconds a new line stays readable while the chat box is closed. */
const FRESH_MS = 12_000;

/**
 * Text chat for every player: T or the Chat button opens a box, Enter sends, Escape or a click on the game closes it.
 * While the box has focus every game key handler ignores the keyboard, so typing never moves the robot.
 */
export class Chat {
  readonly root = document.getElementById("chat") as HTMLElement;
  private log = document.getElementById("chatLog") as HTMLOListElement;
  private form = document.getElementById("chatForm") as HTMLFormElement;
  private input = document.getElementById("chatInput") as HTMLInputElement;
  private openBtn = document.getElementById("chatOpen") as HTMLButtonElement;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private send: (text: string) => void,
    private coarse: boolean,
    private canOpen: () => boolean,
  ) {
    this.root.classList.toggle("coarse", coarse);
    this.openBtn.addEventListener("click", () => {
      if (this.isOpen) this.close();
      else this.open();
      // A focused button would also take the next Space press as a click.
      if (!this.isOpen) this.openBtn.blur();
    });
    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = sanitizeChat(this.input.value);
      if (text) this.send(text);
      this.input.value = "";
      // On a Mac Enter sends and hands the keyboard back to walking; on a phone the keyboard stays up for a reply.
      if (!this.coarse) this.close();
      else this.input.focus();
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
    });
    // Clicking the game or another button closes the box; the delay lets a press on Send land first.
    this.input.addEventListener("blur", () => {
      clearTimeout(this.closeTimer);
      this.closeTimer = setTimeout(() => {
        if (document.activeElement !== this.input) this.close();
      }, 200);
    });
    // A phone keeps the keyboard up when the game behind is tapped, so close the box on any press outside it.
    addEventListener("pointerdown", (e) => {
      if (this.isOpen && !this.root.contains(e.target as Node)) this.close();
    });
    addEventListener("keydown", (e) => {
      if (e.code !== "KeyT" || e.repeat || e.metaKey || e.ctrlKey || e.altKey || this.isOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || !this.canOpen()) return;
      // Without this the T itself would be typed into the box.
      e.preventDefault();
      this.open();
    });
    setInterval(() => this.fade(), 1000);
  }

  get isOpen(): boolean {
    return this.root.classList.contains("open");
  }

  show(visible: boolean): void {
    this.root.hidden = !visible;
    if (!visible) this.close();
  }

  open(): void {
    if (this.root.hidden) return;
    this.root.classList.add("open");
    this.form.hidden = false;
    this.openBtn.setAttribute("aria-expanded", "true");
    this.input.focus();
    this.fade();
  }

  close(): void {
    clearTimeout(this.closeTimer);
    this.root.classList.remove("open");
    this.form.hidden = true;
    this.openBtn.setAttribute("aria-expanded", "false");
    if (document.activeElement === this.input) this.input.blur();
    this.fade();
  }

  /** Replaces the log with what the server remembers, as on joining or reconnecting. */
  reset(lines: ChatLine[], myId: number): void {
    this.log.replaceChildren();
    for (const l of lines) this.add(l, myId, false);
  }

  add(line: ChatLine, myId: number, fresh = true): void {
    const li = document.createElement("li");
    const who = document.createElement("b");
    who.textContent = line.id === myId ? "You" : line.name;
    who.style.color = `hsl(${line.hue} 80% ${this.isOpen ? 38 : 72}%)`;
    who.dataset.hue = String(line.hue);
    const text = document.createElement("span");
    text.textContent = line.text;
    li.append(who, text);
    li.dataset.at = String(fresh ? Date.now() : 0);
    this.log.append(li);
    while (this.log.children.length > CHAT_HISTORY) this.log.firstElementChild!.remove();
    this.fade();
    this.log.scrollTop = this.log.scrollHeight;
  }

  /** While closed only recent lines show, so the chat never covers the game for long. */
  private fade(): void {
    const now = Date.now();
    const open = this.isOpen;
    for (const li of this.log.children as HTMLCollectionOf<HTMLElement>) {
      li.classList.toggle("old", !open && now - Number(li.dataset.at) > FRESH_MS);
      const who = li.firstElementChild as HTMLElement;
      // Names are darker on the open box's light panel and lighter on the dark pills shown while closed.
      who.style.color = `hsl(${who.dataset.hue} 80% ${open ? 38 : 72}%)`;
    }
    this.log.scrollTop = this.log.scrollHeight;
  }
}
