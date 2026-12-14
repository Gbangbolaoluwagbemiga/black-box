import { ensureSepolia, pickWallet } from "./wallets";
import { BrowserProvider, Contract, Eip1193Provider, JsonRpcSigner, Log, LogDescription } from "ethers";
import {
  ACTION,
  ACTION_NAMES,
  BASE_MAX,
  CARD_NAMES,
  INTENT_NAMES,
  MAX_ROUNDS,
  State,
  bossMaxHp,
  bossTypeOf,
  intentFor,
  resolve,
} from "../../shared/rules";
import ABI from "./abi.json";

export type View = {
  fightId: string;
  day: number;
  round: number;
  bossType: number;
  bossMax: number;
  bossHp: number;
  baseHp: number;
  hand: number[];
  lastIntent: number | null; // what the boss did last round (null before round 1)
  lastAction: number | null;
  lastOut: number;
  lastIn: number;
  intent: number | null; // the boss's coming move: only known after RECON
  done: boolean;
  score: number;
  settled: boolean;
  settledScore: number;
  handles: { label: string; handle: string; clear: string }[]; // what the chain stores vs what you see
  tx?: string;
};

export type Step = (msg: string) => void;
export type Entry = { player: string; score: number };

export interface Backend {
  kind: "practice" | "sepolia";
  label: string;
  attemptsLeft(): Promise<number>;
  resume(): Promise<View | null>;
  start(step: Step): Promise<View>;
  act(view: View, action: number, slot: number, step: Step): Promise<View>;
  settle(view: View, step: Step): Promise<View>;
  leaderboard(): Promise<Entry[]>;
}

const today = () => Math.floor(Date.now() / 86_400_000);
const rand32 = () => crypto.getRandomValues(new Uint32Array(1))[0];
const fakeHandle = () =>
  "0x" + Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");

// ===================================================================== practice (local, no wallet)
/** The training range runs the same rules locally against a random mind. Nothing is hidden from the code,
 * but the UI hides it exactly as the chain would, so it plays the same. */
export class PracticeBackend implements Backend {
  kind = "practice" as const;
  label = "TRAINING RANGE";
  private mind = 0;
  private deck = 0;
  private drawn = 0;
  private s!: State;
  private intentNow = 0;
  private best: Entry[] = JSON.parse(localStorage.getItem("bb:practice:best") ?? "[]");

  async attemptsLeft() {
    return Infinity;
  }
  async resume() {
    return null;
  }
  private card() {
    return (this.deck >>> (2 * this.drawn++)) & 3;
  }
  private view(base: Partial<View>): View {
    const bossType = bossTypeOf(today());
    const v = {
      fightId: "local",
      day: today(),
      round: this.s.round,
      bossType,
      bossMax: bossMaxHp(bossType),
      bossHp: this.s.bossHp,
      baseHp: this.s.baseHp,
      done: this.s.done,
      settled: false,
      settledScore: 0,
      lastOut: 0,
      lastIn: 0,
      lastIntent: null,
      lastAction: null,
      intent: null,
      score: 0,
      hand: [],
      handles: [],
      ...base,
    } as View;
    v.handles = [
      ["boss mind", fakeHandle(), "never revealed"],
      ["boss HP", fakeHandle(), String(v.bossHp)],
      ["base HP", fakeHandle(), String(v.baseHp)],
      ["boss's next move", fakeHandle(), v.intent === null ? "sealed" : INTENT_NAMES[v.intent]],
      ["your hand", fakeHandle(), v.hand.map((c) => CARD_NAMES[c]).join(" · ")],
    ].map(([label, handle, clear]) => ({ label, handle, clear }));
    return v;
  }
  async start(step: Step) {
    step("Drawing a random boss mind for practice…");
    this.mind = rand32() & 0xffff;
    this.deck = rand32();
    this.drawn = 0;
    const max = bossMaxHp(bossTypeOf(today()));
    this.s = { bossHp: max, baseHp: BASE_MAX, charged: false, done: false, round: 0, endRound: 0 };
    this.intentNow = intentFor(this.mind, 0, false, max, max);
    return this.view({ hand: [this.card(), this.card(), this.card()] });
  }
  async act(v: View, action: number, slot: number, step: Step) {
    step("Resolving the round…");
    await new Promise((r) => setTimeout(r, 450));
    const hand = [...v.hand];
    const res = resolve(this.s, action, hand[slot] === action, this.intentNow);
    const did = this.intentNow;
    hand[slot] = this.card();
    this.s = res.next;
    const max = bossMaxHp(v.bossType);
    this.intentNow = intentFor(this.mind, this.s.round, this.s.charged, this.s.bossHp, max);
    return this.view({
      hand,
      lastIntent: did,
      lastAction: action,
      lastOut: res.out,
      lastIn: res.incoming,
      intent: action === ACTION.RECON && !this.s.done ? this.intentNow : null,
      score: res.score,
    });
  }
  async settle(v: View) {
    this.best.push({ player: "you (practice)", score: v.score });
    this.best.sort((a, b) => b.score - a.score);
    this.best = this.best.slice(0, 10);
    localStorage.setItem("bb:practice:best", JSON.stringify(this.best));
    return { ...v, settled: true, settledScore: v.score };
  }
  async leaderboard() {
    return this.best;
  }
}

// ===================================================================== Sepolia (real FHE)
declare global {
  interface Window {
    ethereum?: unknown;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped UMD global from Zama's relayer SDK
    relayerSDK?: any;
  }
}

const SEPOLIA = 11155111;
const SESSION_DAYS = 1;

/** Keys of the 11 handles getFight returns, in order. */
const KEYS = [
  "bossHp",
  "baseHp",
  "done",
  "score",
  "lastIntent",
  "lastToBoss",
  "lastToBase",
  "h0",
  "h1",
  "h2",
  "intent",
];

export class SepoliaBackend implements Backend {
  kind = "sepolia" as const;
  label = "SEPOLIA · LIVE FHE";
  private signer!: JsonRpcSigner;
  private user = "";
  private c!: Contract;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- relayer SDK instance (untyped UMD build)
  private inst: any;
  private session: { pub: string; priv: string; sig: string; start: number } | null = null;

  constructor(private address: string) {}

  static async connect(address: string, step: Step) {
    const b = new SepoliaBackend(address);
    await b.init(step);
    return b;
  }

  get account() {
    return this.user;
  }

  private async init(step: Step) {
    step("Choose a wallet…");
    const eth = await pickWallet();
    step("Connecting wallet…");
    await eth.request({ method: "eth_requestAccounts" });
    const chain = parseInt(String(await eth.request({ method: "eth_chainId" })), 16);
    if (chain !== SEPOLIA) {
      step("Switching to Sepolia…");
      await ensureSepolia(eth);
    }
    const provider = new BrowserProvider(eth as Eip1193Provider);
    this.signer = await provider.getSigner();
    this.user = await this.signer.getAddress();
    this.c = new Contract(this.address, ABI, this.signer);
    step("Loading Zama FHE keys…");
    const sdk = window.relayerSDK;
    if (!sdk) throw new Error("Zama relayer SDK failed to load.");
    await sdk.initSDK();
    // Zama's relayer serves the v2 API only (the v1 routes were retired): use the SDK's v2 preset
    this.inst = await sdk.createInstance({ ...(sdk.SepoliaConfigV2 ?? sdk.SepoliaConfig), network: eth });
  }

  /** One wallet signature unlocks decryption of your own values for a day. */
  private async decryptSession(step: Step) {
    const key = `bb:session:${this.user}:${this.address}`;
    if (!this.session) {
      const saved = sessionStorage.getItem(key);
      if (saved) this.session = JSON.parse(saved);
    }
    if (this.session && this.session.start + SESSION_DAYS * 86400 - 600 > Date.now() / 1000) return this.session;
    step("Sign once to let your wallet decrypt your own values…");
    const kp = this.inst.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const eip = this.inst.createEIP712(kp.publicKey, [this.address], start, SESSION_DAYS);
    const sig = await this.signer.signTypedData(
      eip.domain,
      { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification },
      eip.message,
    );
    this.session = { pub: kp.publicKey, priv: kp.privateKey, sig: sig.replace("0x", ""), start };
    sessionStorage.setItem(key, JSON.stringify(this.session));
    return this.session;
  }

  private async userDecrypt(handles: string[], step: Step): Promise<Record<string, bigint | boolean>> {
    const s = await this.decryptSession(step);
    const pairs = [...new Set(handles)].map((handle) => ({ handle, contractAddress: this.address }));
    // the coprocessor needs a few seconds after a block to produce fresh ciphertexts
    for (let tryNo = 0; ; tryNo++) {
      try {
        return await this.inst.userDecrypt(
          pairs,
          s.priv,
          s.pub,
          s.sig,
          [this.address],
          this.user,
          s.start,
          SESSION_DAYS,
        );
      } catch (e) {
        if (tryNo >= 14) throw e;
        step(tryNo === 0 ? "Waiting for the coprocessor…" : `Waiting for the coprocessor… (${tryNo})`);
        await new Promise((r) => setTimeout(r, 2500 + tryNo * 500));
      }
    }
  }

  private lsKey() {
    return `bb:fight:${this.user}:${this.address}`;
  }

  async attemptsLeft() {
    const used = Number(await this.c.attempts(today(), this.user));
    return 3 - used;
  }

  async resume() {
    const saved = localStorage.getItem(this.lsKey());
    if (!saved) return null;
    const { id, lastAction } = JSON.parse(saved);
    const [player, day, , settled] = await this.c.getFight(id);
    if (player !== this.user || Number(day) !== today() || settled) return null;
    return this.read(id, lastAction ?? null, () => {});
  }

  /** Public RPCs can lag a block behind the receipt: retry until the fight shows at least `minRound`. */
  private async fresh(id: string, minRound: number) {
    for (let i = 0; ; i++) {
      try {
        const f = await this.c.getFight(id);
        if (Number(f[2]) >= minRound || i >= 40) return f;
      } catch (e) {
        if (i >= 40) throw e;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  private async read(id: string, lastAction: number | null, step: Step, tx?: string, minRound = 0): Promise<View> {
    const [, day, round, settled, settledScore, hs] = await this.fresh(id, minRound);
    const h: Record<string, string> = Object.fromEntries(KEYS.map((k, i) => [k, hs[i] as string]));
    step("Decrypting your view with your wallet key…");
    const mineKeys = KEYS.filter((k) => k !== "intent");
    const clear = await this.userDecrypt(
      mineKeys.map((k) => h[k]),
      step,
    );
    let intent: number | null = null;
    if (lastAction === ACTION.RECON) {
      try {
        const r = await this.userDecrypt([h.intent], step);
        intent = Number(r[h.intent]);
      } catch {
        intent = null;
      }
    }
    const n = (k: string) => Number(clear[h[k]]);
    const bossType = bossTypeOf(Number(day));
    const done = Boolean(clear[h.done]);
    const v: View = {
      fightId: String(id),
      day: Number(day),
      round: Number(round),
      bossType,
      bossMax: bossMaxHp(bossType),
      bossHp: n("bossHp"),
      baseHp: n("baseHp"),
      hand: [n("h0"), n("h1"), n("h2")],
      lastIntent: Number(round) > 0 ? n("lastIntent") : null,
      lastAction,
      lastOut: n("lastToBoss"),
      lastIn: n("lastToBase"),
      intent: done ? null : intent,
      done,
      score: n("score"),
      settled,
      settledScore: Number(settledScore),
      handles: [
        { label: "boss HP", handle: h.bossHp, clear: String(n("bossHp")) },
        { label: "base HP", handle: h.baseHp, clear: String(n("baseHp")) },
        {
          label: "boss's next move",
          handle: h.intent,
          clear: intent === null ? "sealed (no ACL for you)" : INTENT_NAMES[intent],
        },
        { label: "hand slot 1", handle: h.h0, clear: CARD_NAMES[n("h0")] },
        { label: "score", handle: h.score, clear: String(n("score")) },
      ],
      tx,
    };
    return v;
  }

  async start(step: Step) {
    step("Confirm the transaction to enter today's Black Box…");
    const tx = await this.c.start();
    step("Waiting for Sepolia to confirm…");
    const rc = await tx.wait();
    const ev = rc.logs
      .map((l: Log) => this.c.interface.parseLog(l))
      .find((p: LogDescription | null) => p?.name === "FightStarted");
    const id = String(ev.args.id);
    localStorage.setItem(this.lsKey(), JSON.stringify({ id, lastAction: null }));
    return this.read(id, null, step, tx.hash);
  }

  async act(v: View, action: number, slot: number, step: Step) {
    step("Encrypting your move in the browser…");
    // the move and the card are sealed client-side with Zama's public key; the chain only ever sees a
    // ciphertext plus a proof bound to this wallet, so no one can read or replay your line
    const scout = action === ACTION.RECON;
    const sealed = await this.inst
      .createEncryptedInput(this.address, this.user)
      .add8((scout ? 0 : action) + 4 * slot)
      .encrypt();
    step("Confirm your sealed move…");
    const tx = await this.c.act(v.fightId, sealed.handles[0], sealed.inputProof, scout);
    step("Waiting for Sepolia to confirm…");
    await tx.wait();
    localStorage.setItem(this.lsKey(), JSON.stringify({ id: v.fightId, lastAction: action }));
    const next = await this.read(v.fightId, action, step, tx.hash, v.round + 1);
    const h = sealed.handles[0];
    const hex =
      typeof h === "string" ? h : "0x" + Array.from(h as Uint8Array, (b) => b.toString(16).padStart(2, "0")).join("");
    next.handles.unshift({ label: "your move (as sent)", handle: hex, clear: scout ? "RECON" : ACTION_NAMES[action] });
    return next;
  }

  async settle(v: View, step: Step) {
    const [, , , , , hs] = await this.c.getFight(v.fightId);
    step("Asking the Zama KMS to publicly decrypt your final score…");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- relayer SDK result (untyped UMD build)
    let pub: any;
    for (let tryNo = 0; ; tryNo++) {
      try {
        pub = await this.inst.publicDecrypt([hs[2], hs[3]]);
        break;
      } catch (e) {
        if (tryNo >= 10) throw e;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    step("Confirm to publish the proven score on-chain…");
    const tx = await this.c.settle(v.fightId, pub.abiEncodedClearValues, pub.decryptionProof);
    step("Waiting for Sepolia to confirm…");
    await tx.wait();
    localStorage.removeItem(this.lsKey());
    return { ...v, settled: true, settledScore: v.score, tx: tx.hash };
  }

  async leaderboard() {
    const top = await this.c.topOf(today());
    return top.map((e: { player: string; score: bigint }) => ({ player: e.player, score: Number(e.score) }));
  }
}

export { MAX_ROUNDS };
