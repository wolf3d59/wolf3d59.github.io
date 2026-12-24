// Keyboard + touch (floating stick on the left; fire button and strafe rocker on the right).

export interface Controls { thrust: number; turn: number; strafe: number; fire: boolean; jump: boolean; hyper: boolean }

const keys = new Set<string>();
let stickId = -1, stickX = 0, stickY = 0, ox = 0, oy = 0;
let fireTouch = false, strafeTouch = 0;
/** Fire was pressed since the last read, however briefly, and where the stick was at that moment. */
let fireTap = false, tapSteer = { thrust: 0, turn: 0 };

export function initInput(stickZone: HTMLElement, stickEl: HTMLElement, knobEl: HTMLElement, fireBtn: HTMLElement, strafeEl: HTMLElement, onKey: (code: string) => void) {
  window.addEventListener("keydown", (e) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code) || (e.code === "Tab" && document.getElementById("hud")?.classList.contains("show"))) e.preventDefault();
    if (!e.repeat) onKey(e.code);
    if (!e.repeat) for (const w of ["jump", "hyper"] as const) if (KEYS[w].includes(e.code)) tapped[w] = true;
    if (!e.repeat && e.code === "Space") { fireTap = true; tapSteer = steer(); }
    keys.add(e.code);
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));

  const R = 56;
  const moveStick = () => { stickEl.style.left = ox + "px"; stickEl.style.top = oy + "px"; };
  stickZone.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || stickId !== -1) return;
    stickId = e.pointerId; ox = e.clientX; oy = e.clientY; stickX = stickY = 0;
    capture(stickZone, e.pointerId);
    stickEl.classList.add("on");
    moveStick();
    knobEl.style.transform = "translate(-50%,-50%)";
    e.preventDefault();
  });
  stickZone.addEventListener("pointermove", (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - ox, dy = e.clientY - oy;
    const l = Math.hypot(dx, dy);
    if (l > R) {
      // the base trails a thumb that slides past the rim, so reversing is instant
      const over = Math.max(0, l - R * 1.25) / l;
      ox += dx * over; oy += dy * over;
      moveStick();
      dx *= R / l; dy *= R / l;
    }
    stickX = dx / R; stickY = dy / R;
    knobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  });
  const dropStick = () => {
    stickId = -1; stickX = stickY = 0;
    stickEl.classList.remove("on");
    stickEl.style.left = stickEl.style.top = "";
    knobEl.style.transform = "translate(-50%,-50%)";
  };
  const end = (e: PointerEvent) => { if (e.pointerId === stickId) dropStick(); };
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const) stickZone.addEventListener(t, end);

  // fire: held by one finger at a time
  let fireId = -1;
  const dropFire = () => { fireId = -1; fireTouch = false; fireBtn.classList.remove("on"); };
  fireBtn.addEventListener("pointerdown", (e) => {
    if (fireId !== -1) return;
    fireId = e.pointerId; fireTouch = fireTap = true; tapSteer = steer(); fireBtn.classList.add("on");
    capture(fireBtn, e.pointerId); e.preventDefault();
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const) fireBtn.addEventListener(t, (e) => { if (e.pointerId === fireId) dropFire(); });

  // strafe: one rocker; the thumb can slide from one side to the other
  let strafeId = -1;
  const setStrafe = (v: number) => {
    strafeTouch = v;
    strafeEl.classList.toggle("l", v < 0); strafeEl.classList.toggle("r", v > 0);
  };
  const aim = (e: PointerEvent) => { const b = strafeEl.getBoundingClientRect(); setStrafe(e.clientX < b.left + b.width / 2 ? -1 : 1); };
  const dropStrafe = () => { strafeId = -1; setStrafe(0); };
  strafeEl.addEventListener("pointerdown", (e) => {
    if (strafeId !== -1) return;
    strafeId = e.pointerId; capture(strafeEl, e.pointerId); aim(e); e.preventDefault();
  });
  strafeEl.addEventListener("pointermove", (e) => { if (e.pointerId === strafeId) aim(e); });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const) strafeEl.addEventListener(t, (e) => { if (e.pointerId === strafeId) dropStrafe(); });

  releaseInput = () => { keys.clear(); fireTap = false; held.jump = held.hyper = tapped.jump = tapped.hyper = false; dropStick(); dropFire(); dropStrafe(); };
  window.addEventListener("blur", () => releaseInput());
}

const held = { jump: false, hyper: false };
/** Presses since the last read, so a tap shorter than a frame still counts. */
const tapped = { jump: false, hyper: false };
const KEYS = { jump: ["KeyJ", "ShiftLeft", "ShiftRight"], hyper: ["KeyH", "Backspace"] };
/** A touch button that counts as held while a finger is on it. */
export function holdButton(el: HTMLElement, what: keyof typeof held) {
  el.addEventListener("pointerdown", (e) => { held[what] = tapped[what] = true; el.classList.add("on"); capture(el, e.pointerId); e.preventDefault(); });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const) el.addEventListener(t, () => { held[what] = false; el.classList.remove("on"); });
}

const capture = (el: HTMLElement, id: number) => { try { el.setPointerCapture(id); } catch { /* finger already lifted */ } };

/** Let go of everything: used when the game pauses or the page is hidden. */
export let releaseInput = () => {};

const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);

/** Stick position to controls: a full diagonal gives full thrust and full turn, and small turns are gentle. */
function stick(): { thrust: number; turn: number } {
  const m = Math.max(Math.abs(stickX), Math.abs(stickY));
  const k = m > 0 ? Math.hypot(stickX, stickY) / m : 1;
  const x = dz(Math.max(-1, Math.min(1, stickX * k))), y = dz(Math.max(-1, Math.min(1, stickY * k)));
  return { thrust: -y, turn: Math.sign(x) * Math.pow(Math.abs(x), 1.5) };
}

const k = (...c: string[]) => (c.some((x) => keys.has(x)) ? 1 : 0);
function steer(): { thrust: number; turn: number } {
  if (stickId !== -1) return stick();
  return { thrust: k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown"), turn: k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft") };
}

export function readControls(): Controls {
  // a press of fire counts with the direction held when it was pressed, even if a slow frame comes later
  const { thrust, turn } = fireTap ? tapSteer : steer();
  const strafe = strafeTouch || k("KeyE") - k("KeyQ");
  const jump = held.jump || tapped.jump || !!k(...KEYS.jump), hyper = held.hyper || tapped.hyper || !!k(...KEYS.hyper);
  const fire = fireTouch || fireTap || keys.has("Space");
  tapped.jump = tapped.hyper = fireTap = false;
  return { thrust, turn, strafe, fire, jump, hyper };
}
