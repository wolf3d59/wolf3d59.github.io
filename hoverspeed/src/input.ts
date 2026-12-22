// Keyboard + touch (virtual stick on the left, fire button on the right).

export interface Controls { thrust: number; turn: number; strafe: number; fire: boolean }

const keys = new Set<string>();
let stickId = -1, stickX = 0, stickY = 0, ox = 0, oy = 0;
let fireTouch = false;
export let touchMode = false;

export function initInput(stickZone: HTMLElement, stickEl: HTMLElement, knobEl: HTMLElement, fireBtn: HTMLElement, onKey: (code: string) => void) {
  window.addEventListener("keydown", (e) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(e.code)) e.preventDefault();
    if (!e.repeat) onKey(e.code);
    keys.add(e.code);
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => keys.clear());

  const R = 56;
  stickZone.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || stickId !== -1) return;
    touchMode = true;
    stickId = e.pointerId; ox = e.clientX; oy = e.clientY; stickX = stickY = 0;
    stickZone.setPointerCapture(e.pointerId);
    stickEl.style.display = "block";
    stickEl.style.left = ox + "px"; stickEl.style.top = oy + "px";
    knobEl.style.transform = "translate(-50%,-50%)";
    e.preventDefault();
  });
  stickZone.addEventListener("pointermove", (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - ox, dy = e.clientY - oy;
    const l = Math.hypot(dx, dy);
    if (l > R) { dx *= R / l; dy *= R / l; }
    stickX = dx / R; stickY = dy / R;
    knobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = -1; stickX = stickY = 0;
    stickEl.style.display = "none";
  };
  stickZone.addEventListener("pointerup", end);
  stickZone.addEventListener("pointercancel", end);

  fireBtn.addEventListener("pointerdown", (e) => { fireTouch = true; touchMode = true; fireBtn.setPointerCapture(e.pointerId); e.preventDefault(); });
  const fend = () => { fireTouch = false; };
  fireBtn.addEventListener("pointerup", fend);
  fireBtn.addEventListener("pointercancel", fend);
}

const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);

export function readControls(): Controls {
  const k = (...c: string[]) => (c.some((x) => keys.has(x)) ? 1 : 0);
  let thrust = k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown");
  let turn = k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft");
  const strafe = k("KeyE") - k("KeyQ");
  if (stickId !== -1) { thrust = -dz(stickY); turn = dz(stickX); }
  return { thrust, turn, strafe, fire: fireTouch || keys.has("Space") };
}
