// Gathers walking and camera input from keyboard, touch joystick and pointer drag
// into one stick vector (x right, y forward) and a camera-yaw delta.
export class Input {
  private keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  private yawDelta = 0;

  constructor(canvas: HTMLElement, stickEl: HTMLElement, knob: HTMLElement, onWave: () => void, onJump: () => void, onDance: () => void) {
    addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === "KeyF" && !e.repeat) onWave();
      if (e.code === "Space" && !e.repeat) onJump();
      if (e.code === "KeyG" && !e.repeat) onDance();
      this.keys.add(e.code);
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.keys.clear());

    let look: number | null = null;
    let lastX = 0;
    canvas.addEventListener("pointerdown", (e) => {
      look = e.pointerId;
      lastX = e.clientX;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerId !== look) return;
      this.yawDelta -= (e.clientX - lastX) * 0.006;
      lastX = e.clientX;
    });
    const endLook = (e: PointerEvent) => {
      if (e.pointerId === look) look = null;
    };
    canvas.addEventListener("pointerup", endLook);
    canvas.addEventListener("pointercancel", endLook);

    let stickId: number | null = null;
    const radius = 46;
    const moveStick = (e: PointerEvent) => {
      const r = stickEl.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2);
      let dy = e.clientY - (r.top + r.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > radius) {
        dx = (dx / len) * radius;
        dy = (dy / len) * radius;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.stick = { x: dx / radius, y: -dy / radius };
    };
    stickEl.addEventListener("pointerdown", (e) => {
      stickId = e.pointerId;
      stickEl.setPointerCapture(e.pointerId);
      moveStick(e);
    });
    stickEl.addEventListener("pointermove", (e) => {
      if (e.pointerId === stickId) moveStick(e);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      knob.style.transform = "";
      this.stick = { x: 0, y: 0 };
    };
    stickEl.addEventListener("pointerup", endStick);
    stickEl.addEventListener("pointercancel", endStick);
  }

  /** Walking vector; opposing keys cancel and the magnitude never exceeds 1. */
  move(): { x: number; y: number } {
    const k = (c: string) => (this.keys.has(c) ? 1 : 0);
    let x = k("KeyD") + k("ArrowRight") - k("KeyA") - k("ArrowLeft") + this.stick.x;
    let y = k("KeyW") + k("ArrowUp") - k("KeyS") - k("ArrowDown") + this.stick.y;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  /** Radians to turn the camera since the last call. */
  takeYaw(dt: number): number {
    const keyTurn = ((this.keys.has("KeyQ") ? 1 : 0) - (this.keys.has("KeyE") ? 1 : 0)) * 1.8 * dt;
    const d = this.yawDelta + keyTurn;
    this.yawDelta = 0;
    return d;
  }
}
