// Home page motion: ciphertext rain, the sealed boss with a RECON scan that briefly decrypts its next move,
// the hidden 8-move loop filling in, live-scrambling ciphertext rows, and sections that reveal on scroll.
import { ACTION_NAMES, INTENT_NAMES } from "../../shared/rules";
import { ACTION_ICON, INTENT_ICON, bossSvg } from "./art";

const HEX = "0123456789abcdef";
const hex = (n: number) => Array.from({ length: n }, () => HEX[(Math.random() * 16) | 0]).join("");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const lobbyVisible = () => !document.getElementById("lobby")?.hidden && !document.hidden;

const BOSS_MOVES = [
  [0, "110 damage to your base, 230 after a CHARGE"],
  [1, "Blocks 75% of a BARRAGE"],
  [2, "Powers up: next round is a 230 STRIKE"],
  [3, "60 damage that an EMP can't stop"],
] as const;
const YOUR_MOVES = [
  [0, "90 damage. Your hardest hit"],
  [1, "60 damage, or 90 straight through a SHIELD"],
  [2, "25 damage, cancels a STRIKE, drains a CHARGE"],
  [3, "Restores 85 base HP"],
  [4, "No attack: decrypts the boss's next move, for you only"],
] as const;
// a sample loop for the home page animation only; the real mind is never known
const DEMO_LOOP = [0, 3, 1, 3, 2, 0, 3, 2];

function rain(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  let cols: number[] = [];
  const size = 15;
  const fit = () => {
    const r = canvas.getBoundingClientRect();
    canvas.width = r.width * devicePixelRatio;
    canvas.height = r.height * devicePixelRatio;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    cols = Array.from({ length: Math.ceil(r.width / size) }, () => Math.random() * -40);
  };
  fit();
  addEventListener("resize", fit);
  let last = 0;
  const frame = (t: number) => {
    requestAnimationFrame(frame);
    if (!lobbyVisible() || t - last < 55) return;
    last = t;
    const w = canvas.width / devicePixelRatio,
      h = canvas.height / devicePixelRatio;
    ctx.fillStyle = "rgba(5,8,15,.22)";
    ctx.fillRect(0, 0, w, h);
    ctx.font = `600 ${size - 2}px "JetBrains Mono", monospace`;
    cols.forEach((y, i) => {
      const x = i * size;
      ctx.fillStyle = Math.random() < 0.06 ? "rgba(255,107,107,.9)" : "rgba(167,139,250,.55)";
      ctx.fillText(HEX[(Math.random() * 16) | 0], x, y * size);
      cols[i] = y * size > h && Math.random() > 0.975 ? 0 : y + 1;
    });
  };
  requestAnimationFrame(frame);
}

export function initHero(bossType: number) {
  const canvas = document.getElementById("rain") as HTMLCanvasElement | null;
  if (canvas && !reduced) rain(canvas);

  const art = document.getElementById("heroBoss");
  if (art) art.innerHTML = bossSvg(bossType);

  // cheat sheet
  const chip = (icon: string, cls: string, name: string, text: string) =>
    `<div class="chip ${cls}"><span>${icon}</span><div><b>${name}</b><span>${text}</span></div></div>`;
  const cb = document.getElementById("cheatBoss");
  if (cb) cb.innerHTML = BOSS_MOVES.map(([i, t]) => chip(INTENT_ICON[i], `i${i}`, INTENT_NAMES[i], t)).join("");
  const cy = document.getElementById("cheatYou");
  if (cy) cy.innerHTML = YOUR_MOVES.map(([a, t]) => chip(ACTION_ICON[a], "you", ACTION_NAMES[a], t)).join("");

  // the hidden loop and the RECON reveal
  const loop = document.getElementById("heroLoop")!;
  const mind = document.getElementById("heroMind")!;
  const cipher = document.getElementById("heroCipher")!;
  const reveal = document.getElementById("heroReveal")!;
  const vault = document.querySelector<HTMLElement>(".vault")!;
  let learned = Array(8).fill(false);
  let step = 0;
  const drawLoop = () => {
    loop.innerHTML = DEMO_LOOP.map((m, i) => {
      const k = learned[i];
      return `<div class="slot ${k ? "i" + m : ""} ${i === step ? "now" : ""}" data-i="${i}"><span>${k ? INTENT_NAMES[m].slice(0, 2) : "?"}</span></div>`;
    }).join("");
  };
  drawLoop();
  setInterval(() => {
    if (lobbyVisible() && !mind.classList.contains("open")) cipher.textContent = "0x" + hex(12);
  }, 90);
  if (!reduced)
    setInterval(() => {
      if (!lobbyVisible()) return;
      const m = DEMO_LOOP[step];
      vault.classList.remove("scanning");
      void vault.offsetWidth;
      vault.classList.add("scanning");
      setTimeout(() => {
        mind.className = `mind open i${m}`;
        reveal.textContent = INTENT_NAMES[m];
        learned[step] = true;
        drawLoop();
        loop.querySelector(`[data-i="${step}"]`)?.classList.add("flip");
      }, 650);
      setTimeout(() => {
        mind.className = "mind";
        step = (step + 1) % 8;
        if (step === 0 && learned.every(Boolean)) learned = Array(8).fill(false);
        drawLoop();
      }, 2100);
    }, 2900);

  // live-scrambling ciphertext rows
  const scr = [...document.querySelectorAll<HTMLElement>(".seenRow code.scr")];
  setInterval(() => {
    if (lobbyVisible()) scr.forEach((c) => (c.textContent = "0x" + hex(14) + "…"));
  }, 140);

  // reveal sections as they scroll in
  const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), {
    threshold: 0.18,
  });
  document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
}
