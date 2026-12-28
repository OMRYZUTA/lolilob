import * as THREE from "three";
import { loadAvatarModel, makeAvatar, type Avatar } from "./avatar.ts";

/**
 * The robot on the join card, wearing the colour and hair style picked so far. It draws with the game's own renderer
 * into an offscreen target and copies the picture onto the card's canvas, so the page keeps a single graphics context
 * and the robot's shaders are compiled once for the card and the game. It draws only when a pick changes.
 */
export class Preview {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  private avatar: Avatar | null = null;
  private target: THREE.WebGLRenderTarget | null = null;
  private look = { hue: 0, hair: 0 };
  private done = false;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private canvas: HTMLCanvasElement,
  ) {
    // The same lights as the lobby, so the robot looks as it will in the game.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xffd9a8, 1.6));
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.4);
    sun.position.set(4, 8, 8);
    this.scene.add(sun);
    // A three-quarter view from the front, so the face and the side and back of the hair show.
    this.camera.position.set(2.1, 2.3, 4.6);
    this.camera.lookAt(0, 1.2, 0);
    loadAvatarModel()
      .then(() => this.show(this.look.hue, this.look.hair))
      .catch(() => {}); // Joining reports a failed download and retries it.
  }

  show(hue: number, hair: number): void {
    this.look = { hue, hair };
    if (this.done) return;
    let avatar: Avatar;
    try {
      avatar = makeAvatar("", hue, false, hair);
    } catch {
      return; // The model is still loading; the load draws the robot.
    }
    if (this.avatar) {
      this.scene.remove(this.avatar.group);
      this.avatar.dispose();
    }
    this.avatar = avatar;
    avatar.group.rotation.y = -0.4;
    this.scene.add(avatar.group);
    avatar.update(0.6, false);
    this.draw();
  }

  private draw(): void {
    const w = Math.round(this.canvas.clientWidth * Math.min(devicePixelRatio, 2));
    const h = Math.round(this.canvas.clientHeight * Math.min(devicePixelRatio, 2));
    const g = this.canvas.getContext("2d");
    if (!g || w === 0 || h === 0) return;
    if (!this.target || this.target.width !== w || this.target.height !== h) {
      this.target?.dispose();
      this.target = new THREE.WebGLRenderTarget(w, h, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const r = this.renderer;
    const clear = r.getClearColor(new THREE.Color());
    const clearAlpha = r.getClearAlpha();
    r.setRenderTarget(this.target);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, this.camera);
    const pixels = new Uint8Array(w * h * 4);
    r.readRenderTargetPixels(this.target, 0, 0, w, h, pixels);
    r.setRenderTarget(null);
    r.setClearColor(clear, clearAlpha);
    // The target's rows run bottom to top; the canvas's run top to bottom.
    const image = g.createImageData(w, h);
    const row = w * 4;
    for (let y = 0; y < h; y++) image.data.set(pixels.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    this.canvas.width = w;
    this.canvas.height = h;
    g.putImageData(image, 0, 0);
  }

  /** Called once the player joins: the card is gone, so the robot and the offscreen target go too. */
  dispose(): void {
    this.done = true;
    if (this.avatar) {
      this.scene.remove(this.avatar.group);
      this.avatar.dispose();
      this.avatar = null;
    }
    this.target?.dispose();
    this.target = null;
  }
}
