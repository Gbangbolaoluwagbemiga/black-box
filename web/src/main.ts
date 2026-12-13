import {
  ACTION,
  ACTION_NAMES,
  BASE_MAX,
  BOSSES,
  CARD_NAMES,
  INTENT,
  INTENT_NAMES,
  MAX_ROUNDS,
  resolve,
} from "../../shared/rules";
import { ACTION_ICON, INTENT_ICON, bossSvg } from "./art";
import { Backend, PracticeBackend, SepoliaBackend, View } from "./backend";

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const EXPLORER = "https://sepolia.etherscan.io";

const ACTION_BLURB = [
  "90 dmg. A SHIELD soaks 75% of it.",
  "60 dmg, or 90 through a SHIELD.",
  "25 dmg. Cancels a STRIKE and drains a CHARGE.",
  "Restore 85 base HP.",
  "No attack. The chain lets only you decrypt the boss's next move.",
];
const INTENT_BLURB = [
  "110 dmg to your base (230 if charged)",
  "blocks most barrage damage",
  "powers up: next round is a 230 STRIKE",
  "60 dmg that an EMP can't stop",
];

let deployment: { address: string } | null = null;
let backend: Backend = new PracticeBackend();
let view: View | null = null;
let busy = false;
let slot = 0;
// what you have seen the boss do this day, by rhythm slot (round % 8)
let intel: { seen: (number | null)[]; forced: boolean[]; wounded: boolean[] } = blankIntel();
let log: { html: string }[] = [];

function blankIntel() {
  return { seen: Array(8).fill(null), forced: Array(8).fill(false), wounded: Array(8).fill(false) };
}
const intelKey = () => (view ? `bb:intel:${backend.kind}:${deployment?.address ?? ""}:${view.day}` : "");
function loadIntel() {
  // practice draws a new mind every fight, so its notes reset; the live mind is shared all day
  if (backend.kind === "practice" || !view) {
    intel = blankIntel();
    return;
  }
  intel = JSON.parse(localStorage.getItem(intelKey()) ?? "null") ?? blankIntel();
}
function saveIntel() {
  if (backend.kind !== "practice" && view) localStorage.setItem(intelKey(), JSON.stringify(intel));
}

// ---------------------------------------------------------------- status
function status(msg: string, kind: "" | "err" | "ok" = "") {
  const el = $("#status");
  el.textContent = msg;
  el.className = kind;
}
async function run<T>(fn: () => Promise<T>) {
  if (busy) return;
  busy = true;
  document.body.classList.add("busy");
  try {
    return await fn();
  } catch (e: unknown) {
    console.error(e);
    const err = e as { shortMessage?: string; reason?: string; message?: string } | null;
    const m = err?.shortMessage ?? err?.reason ?? err?.message ?? String(e);
    status(m.includes("user rejected") || m.includes("denied") ? "Cancelled in wallet." : m.slice(0, 220), "err");
  } finally {
    busy = false;
    document.body.classList.remove("busy");
    render();
  }
}

// ---------------------------------------------------------------- render
function bar(id: string, v: number, max: number) {
  const el = $(id);
  el.querySelector<HTMLElement>(".fill")!.style.width = `${Math.max(0, (100 * v) / max)}%`;
  el.querySelector<HTMLElement>(".val")!.textContent = `${v} / ${max}`;
}

function render() {
  const v = view;
  document.body.dataset.mode = backend.kind;
  $("#modePractice").classList.toggle("on", backend.kind === "practice");
  $("#modeLive").classList.toggle("on", backend.kind === "sepolia");
  $("#acct").textContent = backend instanceof SepoliaBackend ? short(backend.account) : "no wallet needed";

  const fighting = !!v && !v.settled;
  $("#lobby").hidden = fighting;
  $("#arena").hidden = !fighting;
  void renderBoard();
  if (!v || v.settled) {
    void renderLobby();
    return;
  }

  $("#bossName").textContent = BOSSES[v.bossType];
  $("#bossArt").innerHTML = bossSvg(v.bossType);
  bar("#bossBar", v.bossHp, v.bossMax);
  bar("#baseBar", v.baseHp, BASE_MAX);
  $("#round").textContent = `${Math.min(v.round + 1, MAX_ROUNDS)} / ${MAX_ROUNDS}`;
  $("#roundLbl").textContent = v.done ? "FIGHT OVER" : "ROUND";

  // the black box over the boss: sealed unless you scouted
  const box = $("#intent");
  if (v.done) {
    box.className = "intent over";
    box.innerHTML = `<span class="lbl">FIGHT OVER</span>`;
  } else if (v.intent === null) {
    box.className = "intent sealed";
    box.innerHTML = `<span class="lbl">NEXT MOVE</span><span class="cipher" id="cipher"></span><span class="sub">encrypted · use RECON to decrypt</span>`;
  } else {
    box.className = `intent i${v.intent}`;
    box.innerHTML = `<span class="lbl">RECON: NEXT MOVE</span><span class="ico">${INTENT_ICON[v.intent]}</span><b>${INTENT_NAMES[v.intent]}</b><span class="sub">${INTENT_BLURB[v.intent]}</span>`;
  }

  // last round
  const last = $("#last");
  if (v.lastIntent === null)
    last.innerHTML = `<span class="lbl">LAST ROUND</span><span class="sub">The boss hasn't moved yet.</span>`;
  else
    last.innerHTML = `<span class="lbl">LAST ROUND</span><span class="row"><span class="mini i${v.lastIntent}">${INTENT_ICON[v.lastIntent]}</span> boss used <b>${INTENT_NAMES[v.lastIntent]}</b></span>
      <span class="row"><b class="g">−${v.lastOut}</b> to boss · <b class="r">−${v.lastIn}</b> to base</span>`;

  // rhythm tracker
  $("#rhythm").innerHTML = intel.seen
    .map((s, i) => {
      const now = !v.done && v.round % 8 === i;
      const t = s === null ? "?" : INTENT_NAMES[s].slice(0, 2);
      const note = intel.forced[i]
        ? "forced by CHARGE"
        : intel.wounded[i] && s === INTENT.SHIELD
          ? "may be a SALVO (boss wounded)"
          : "";
      return `<div class="slot ${s === null ? "" : "i" + s} ${now ? "now" : ""}" title="slot ${i + 1}${note ? ": " + note : ""}"><span>${t}</span>${intel.forced[i] || (intel.wounded[i] && s === INTENT.SHIELD) ? "<i>*</i>" : ""}</div>`;
    })
    .join("");

  // hand
  $("#hand").innerHTML = v.hand
    .map(
      (c, i) => `<button class="card c${c} ${i === slot ? "sel" : ""}" data-slot="${i}" ${v.done ? "disabled" : ""}>
        <span class="ico">${ACTION_ICON[c]}</span><b>${CARD_NAMES[c]}</b><span class="sub">powers ${ACTION_NAMES[c]}</span></button>`,
    )
    .join("");

  // actions with outcome previews against every possible boss move
  const knownCharged = v.lastIntent === INTENT.CHARGE && v.lastAction !== ACTION.EMP;
  const state = {
    bossHp: v.bossHp,
    baseHp: v.baseHp,
    charged: knownCharged,
    done: v.done,
    round: v.round,
    endRound: 0,
  };
  $("#actions").innerHTML = ACTION_NAMES.map((name, a) => {
    const bonus = v.hand[slot] === a;
    const vs = [0, 1, 2, 3]
      .filter((i) => v.intent === null || v.intent === i)
      .map((i) => {
        const r = resolve(state, a, bonus, i);
        const parts = [
          r.out ? `<b class="g">−${r.out}</b>` : "",
          r.heal ? `<b class="g">+${r.heal}</b>` : "",
          r.incoming ? `<b class="r">−${r.incoming}</b>` : "",
        ].filter(Boolean);
        return `<span class="vs i${i}" title="if the boss uses ${INTENT_NAMES[i]}">${INTENT_ICON[i]}${parts.join(" ") || "·"}</span>`;
      })
      .join("");
    return `<button class="act ${bonus ? "bonus" : ""}" data-act="${a}" ${v.done ? "disabled" : ""}>
      <span class="ico">${ACTION_ICON[a]}</span><span class="nm">${name}${bonus ? " <em>+50%</em>" : ""}</span>
      <span class="sub">${ACTION_BLURB[a]}</span><span class="vsrow">${vs}</span></button>`;
  }).join("");

  // what the chain sees
  $("#chain").innerHTML = v.handles
    .map(
      (h) =>
        `<div class="hrow"><span class="lbl">${esc(h.label)}</span><code title="${h.handle}">${h.handle.slice(0, 18)}…</code><span class="clear">${esc(h.clear)}</span></div>`,
    )
    .join("");

  $("#log").innerHTML = log.map((l) => `<li>${l.html}</li>`).join("");

  // end of fight
  const end = $("#end");
  end.hidden = !v.done;
  if (v.done) {
    const won = v.bossHp === 0;
    end.innerHTML = `<h2>${won ? "BOSS DOWN" : v.baseHp === 0 ? "BASE LOST" : "OUT OF ROUNDS"}</h2>
      <p class="big">${v.score}</p><p class="sub">${won ? "base HP left + 45 per spare round + 500 for the kill" : "only a kill scores"}</p>
      <button id="settle" class="primary">${backend.kind === "sepolia" ? "PUBLISH PROVEN SCORE" : "RECORD PRACTICE SCORE"}</button>
      <p class="sub">${backend.kind === "sepolia" ? "Zama's KMS decrypts only [fight over, score] and signs it. The contract checks the signatures before the leaderboard accepts it." : ""}</p>`;
  }
  animateCipher();
}

async function renderLobby() {
  const v = view;
  if (v?.settled) {
    $("#lobbyMsg").innerHTML =
      `Score recorded: <b>${v.settledScore}</b>${v.tx ? ` · <a href="${EXPLORER}/tx/${v.tx}" target="_blank" rel="noopener">tx</a>` : ""}`;
  }
  const left = await backend.attemptsLeft().catch(() => 0);
  $("#attempts").textContent = left === Infinity ? "unlimited practice" : `${left} of 3 attempts left today`;
  $<HTMLButtonElement>("#start").disabled = left <= 0;
  $("#start").textContent = backend.kind === "sepolia" ? "ENTER TODAY'S BLACK BOX" : "START PRACTICE FIGHT";
  const day = Math.floor(Date.now() / 86_400_000);
  $("#todayBoss").textContent = BOSSES[day % 8];
}

async function renderBoard() {
  const list = await backend.leaderboard().catch(() => []);
  const html = list.length
    ? list
        .map(
          (e, i) =>
            `<li><span>${i + 1}.</span><span>${e.player.startsWith("0x") ? short(e.player) : esc(e.player)}</span><b>${e.score}</b></li>`,
        )
        .join("")
    : `<li class="sub">No proven scores yet today.</li>`;
  $("#board").innerHTML = html;
  $("#board2").innerHTML = html;
}

function fx(v: View) {
  if (v.lastOut > 0) {
    const art = $("#bossArt");
    art.classList.remove("hit");
    void art.offsetWidth;
    art.classList.add("hit");
    const f = document.createElement("span");
    f.className = "float";
    f.textContent = `−${v.lastOut}`;
    $(".stagebox").appendChild(f);
    setTimeout(() => f.remove(), 1200);
  }
  if (v.lastIn > 0) {
    const b = $("#baseBar");
    b.classList.remove("hurt");
    void b.offsetWidth;
    b.classList.add("hurt");
  }
}

let cipherTimer = 0;
function animateCipher() {
  clearInterval(cipherTimer);
  const el = document.getElementById("cipher");
  if (!el) return;
  const hex = "0123456789abcdef";
  const tick = () => (el.textContent = "0x" + Array.from({ length: 12 }, () => hex[(Math.random() * 16) | 0]).join(""));
  tick();
  cipherTimer = window.setInterval(tick, 90);
}

// ---------------------------------------------------------------- flow
function note(v: View, action: number | null) {
  if (v.lastIntent === null || action === null) return;
  const r = (v.round - 1) % 8;
  const was = view; // state before the move
  intel.seen[r] = v.lastIntent;
  intel.forced[r] = !!was && was.lastIntent === INTENT.CHARGE && was.lastAction !== ACTION.EMP;
  intel.wounded[r] = !!was && was.bossHp < Math.floor((was.bossMax * 3) / 10);
  saveIntel();
  const tx =
    v.tx && backend.kind === "sepolia" ? ` <a href="${EXPLORER}/tx/${v.tx}" target="_blank" rel="noopener">tx</a>` : "";
  log.unshift({
    html: `<b>R${v.round}</b> ${ACTION_NAMES[action]} vs <span class="t i${v.lastIntent}">${INTENT_NAMES[v.lastIntent]}</span>: <b class="g">−${v.lastOut}</b> boss, <b class="r">−${v.lastIn}</b> base${tx}`,
  });
}

async function start() {
  await run(async () => {
    log = [];
    slot = 0;
    view = await backend.start((m) => status(m));
    loadIntel();
    status(
      backend.kind === "sepolia" ? "You're in. The boss's mind is sealed on-chain." : "Practice fight started.",
      "ok",
    );
  });
}

async function act(a: number) {
  if (!view || view.done) return;
  await run(async () => {
    const next = await backend.act(view!, a, slot, (m) => status(m));
    note(next, a);
    view = next;
    render();
    fx(next);
    status(
      a === ACTION.RECON && next.intent !== null
        ? `Intel: the boss will ${INTENT_NAMES[next.intent]} next.`
        : "Round resolved.",
      "ok",
    );
  });
}

async function settle() {
  if (!view) return;
  await run(async () => {
    view = await backend.settle(view!, (m) => status(m));
    status("Score recorded.", "ok");
  });
}

async function goLive() {
  if (backend.kind === "sepolia") return;
  if (!deployment) {
    status("The live contract isn't deployed yet. Try the training range.", "err");
    return;
  }
  await run(async () => {
    backend = await SepoliaBackend.connect(deployment!.address, (m) => status(m));
    view = await backend.resume();
    log = [];
    if (view) loadIntel();
    status(view ? "Resumed your fight." : "Wallet connected. Ready.", "ok");
  });
}

function goPractice() {
  if (busy) return;
  backend = new PracticeBackend();
  view = null;
  log = [];
  status("");
  render();
}

// ---------------------------------------------------------------- wiring
document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const card = t.closest<HTMLElement>("[data-slot]");
  if (card && !busy) {
    slot = Number(card.dataset.slot);
    render();
    return;
  }
  const a = t.closest<HTMLElement>("[data-act]");
  if (a) return void act(Number(a.dataset.act));
  if (t.closest("#start")) return void start();
  if (t.closest("#settle")) return void settle();
  if (t.closest("#modeLive")) return void goLive();
  if (t.closest("#modePractice")) return goPractice();
  if (t.closest("#howBtn")) ($("#how") as HTMLDialogElement).showModal();
  if (t.closest("#howClose")) ($("#how") as HTMLDialogElement).close();
});

document.addEventListener("keydown", (e) => {
  if (!view || view.done || busy) return;
  if (["1", "2", "3"].includes(e.key)) {
    slot = Number(e.key) - 1;
    render();
  }
  const k = "qwert".indexOf(e.key.toLowerCase());
  if (k >= 0) void act(k);
});

(async () => {
  try {
    deployment = await (await fetch("./deployment.json", { cache: "no-store" })).json();
    if (deployment)
      $("#contract").innerHTML =
        `contract <a href="https://eth-sepolia.blockscout.com/address/${deployment.address}?tab=contract" target="_blank" rel="noopener">${short(deployment.address)}</a>`;
  } catch {
    deployment = null;
  }
  render();
})();
