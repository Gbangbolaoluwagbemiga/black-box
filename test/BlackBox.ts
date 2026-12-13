import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { BlackBox } from "../types";
import { ACTION, BASE_MAX, MAX_ROUNDS, State, bossMaxHp, bossTypeOf, resolve } from "../shared/rules";

// handle indexes returned by getFight
const H = {
  bossHp: 0,
  baseHp: 1,
  done: 2,
  score: 3,
  lastIntent: 4,
  lastToBoss: 5,
  lastToBase: 6,
  hand0: 7,
  intent: 10,
};

describe("BlackBox", function () {
  let bb: BlackBox;
  let addr: string;
  let alice: HardhatEthersSigner, bob: HardhatEthersSigner;

  before(async function () {
    [, alice, bob] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    bb = (await (await ethers.getContractFactory("BlackBox")).deploy()) as unknown as BlackBox;
    addr = await bb.getAddress();
  });

  const fight = (id = 0) => bb.getFight(id);
  const peek = (h: string) => fhevm.debugger.decryptEuint(FhevmType.euint8, h).then(Number);
  const mine = (
    h: string,
    who: HardhatEthersSigner,
    t: Parameters<typeof fhevm.userDecryptEuint>[0] = FhevmType.euint16,
  ) => fhevm.userDecryptEuint(t, h, addr, who).then(Number);

  /** Encrypt a move (action + 4 * slot) for `who` and play it. RECON is sent as a scout round. */
  async function enc(who: HardhatEthersSigner, action: number, slot: number) {
    const a = action === ACTION.RECON ? 0 : action;
    return fhevm
      .createEncryptedInput(addr, who.address)
      .add8(a + 4 * slot)
      .encrypt();
  }
  async function play(who: HardhatEthersSigner, id: number, action: number, slot: number) {
    const e = await enc(who, action, slot);
    return bb.connect(who).act(id, e.handles[0], e.inputProof, action === ACTION.RECON);
  }

  async function startAs(who: HardhatEthersSigner) {
    await (await bb.connect(who).start()).wait();
    return Number(await bb.fightCount()) - 1;
  }

  it("opens the day once and starts a fight with a full base and boss", async function () {
    const id = await startAs(alice);
    const [player, day, round, settled] = await fight(id);
    expect(player).to.eq(alice.address);
    expect(round).to.eq(0);
    expect(settled).to.eq(false);
    expect(await bb.dayOpen(day)).to.eq(true);
    const f = await fight(id);
    expect(await mine(f.handles[H.baseHp], alice)).to.eq(BASE_MAX);
    expect(await mine(f.handles[H.bossHp], alice)).to.eq(bossMaxHp(bossTypeOf(Number(day))));
    for (let i = 0; i < 3; i++) expect(await mine(f.handles[H.hand0 + i], alice, FhevmType.euint8)).to.be.lessThan(4);
  });

  it("keeps the boss's next move, the hand and the HP private", async function () {
    const id = await startAs(alice);
    const f = await fight(id);
    // alice may not read the boss's coming intent without RECON
    await expect(mine(f.handles[H.intent], alice, FhevmType.euint8)).to.be.rejected;
    // bob may not read alice's hand or HP
    await expect(mine(f.handles[H.hand0], bob, FhevmType.euint8)).to.be.rejected;
    await expect(mine(f.handles[H.baseHp], bob)).to.be.rejected;
  });

  it("RECON grants only the scout the right to decrypt the boss's next move", async function () {
    const id = await startAs(alice);
    await (await play(alice, id, ACTION.RECON, 0)).wait();
    const f = await fight(id);
    const seen = await mine(f.handles[H.intent], alice, FhevmType.euint8);
    expect(seen).to.eq(await peek(f.handles[H.intent]));
    await expect(mine(f.handles[H.intent], bob, FhevmType.euint8)).to.be.rejected;
    // the following non-recon round does not grant the new intent
    await (await play(alice, id, ACTION.BARRAGE, 0)).wait();
    const g = await fight(id);
    await expect(mine(g.handles[H.intent], alice, FhevmType.euint8)).to.be.rejected;
  });

  it("gives every player the same boss mind and the same draw order on the same day", async function () {
    const a = await startAs(alice);
    const b = await startAs(bob);
    const fa = await fight(a),
      fb = await fight(b);
    expect(await peek(fa.handles[H.intent])).to.eq(await peek(fb.handles[H.intent]));
    for (let i = 0; i < 3; i++) {
      expect(await mine(fa.handles[H.hand0 + i], alice, FhevmType.euint8)).to.eq(
        await mine(fb.handles[H.hand0 + i], bob, FhevmType.euint8),
      );
    }
  });

  it("matches the plaintext rules every round, through to a settled score", async function () {
    const id = await startAs(alice);
    const [, day] = await fight(id);
    let s: State = {
      bossHp: bossMaxHp(bossTypeOf(Number(day))),
      baseHp: BASE_MAX,
      charged: false,
      done: false,
      round: 0,
      endRound: 0,
    };
    let score = 0;
    // a simple policy that reads the hidden intent through the debugger, so the run is long and varied
    for (let r = 0; r < MAX_ROUNDS; r++) {
      const f = await fight(id);
      const intent = await peek(f.handles[H.intent]);
      const hand = await Promise.all([0, 1, 2].map((i) => mine(f.handles[H.hand0 + i], alice, FhevmType.euint8)));
      let action: number = intent === 1 ? ACTION.FOCUS : intent === 0 && r % 2 ? ACTION.EMP : ACTION.BARRAGE;
      if (s.baseHp < 300) action = ACTION.REPAIR;
      const slot = Math.max(0, hand.indexOf(action));
      const res = resolve(s, action, hand[slot] === action, intent);

      const rc = await (await play(alice, id, action, slot)).wait();
      const hcu = fhevm.computeTransactionHCU(rc!);
      expect(hcu.globalHCU).to.be.lessThan(20_000_000);
      expect(hcu.maxHCUDepth).to.be.lessThan(5_000_000);
      if (r === 0) console.log(`      round HCU ${hcu.globalHCU}, depth ${hcu.maxHCUDepth}, gas ${rc!.gasUsed}`);

      const g = await fight(id);
      expect(await mine(g.handles[H.lastToBoss], alice)).to.eq(res.out, `round ${r} out`);
      expect(await mine(g.handles[H.lastToBase], alice)).to.eq(res.incoming, `round ${r} in`);
      expect(await mine(g.handles[H.bossHp], alice)).to.eq(res.next.bossHp, `round ${r} boss`);
      expect(await mine(g.handles[H.baseHp], alice)).to.eq(res.next.baseHp, `round ${r} base`);
      if (!s.done) expect(await mine(g.handles[H.lastIntent], alice, FhevmType.euint8)).to.eq(intent);
      s = res.next;
      score = res.score;
      if (s.done) break;
    }
    expect(s.done).to.eq(true);

    const g = await fight(id);
    const pub = await fhevm.publicDecrypt([g.handles[H.done], g.handles[H.score]]);
    await (await bb.settle(id, pub.abiEncodedClearValues, pub.decryptionProof)).wait();
    const [, , , settled, settledScore] = await fight(id);
    expect(settled).to.eq(true);
    expect(Number(settledScore)).to.eq(score);
    if (score > 0) {
      const top = await bb.topOf(day);
      expect(top[0].player).to.eq(alice.address);
      expect(Number(top[0].score)).to.eq(score);
    }
    await expect(play(alice, id, 0, 0)).to.be.revertedWithCustomError(bb, "FightClosed");
  });

  it("refuses to settle an unfinished fight or forged cleartexts", async function () {
    const id = await startAs(alice);
    await (await play(alice, id, ACTION.BARRAGE, 0)).wait();
    const g = await fight(id);
    const pub = await fhevm.publicDecrypt([g.handles[H.done], g.handles[H.score]]);
    await expect(bb.settle(id, pub.abiEncodedClearValues, pub.decryptionProof)).to.be.revertedWithCustomError(
      bb,
      "NotOver",
    );
    const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool", "uint16"], [true, 9999]);
    await expect(bb.settle(id, forged, pub.decryptionProof)).to.be.reverted;
  });

  it("hides each move on-chain and refuses a copied move ciphertext", async function () {
    const a = await startAs(alice);
    const b = await startAs(bob);
    const e = await enc(alice, ACTION.FOCUS, 2);
    const tx = await bb.connect(alice).act(a, e.handles[0], e.inputProof, false);
    const rc = await tx.wait();
    // the event says a round was played, nothing about the move or the card
    const ev = rc!.logs.map((l) => bb.interface.parseLog(l)).find((p) => p?.name === "RoundPlayed")!;
    expect(ev.args.length).to.eq(3);
    expect(ev.args.scout).to.eq(false);
    // the calldata carries only a ciphertext handle: the cleartext move is not in it
    const data = bb.interface.decodeFunctionData("act", tx.data);
    expect(data[1]).to.eq(ethers.hexlify(e.handles[0]));
    // bob copies alice's ciphertext and proof into his own fight: the proof is bound to alice
    await expect(bb.connect(bob).act(b, e.handles[0], e.inputProof, false)).to.be.reverted;
  });

  it("plays the encrypted card slot and refills only that slot", async function () {
    const id = await startAs(alice);
    const f = await fight(id);
    const before: number[] = [];
    for (let i = 0; i < 3; i++) before.push(await mine(f.handles[H.hand0 + i], alice, FhevmType.euint8));
    await (await play(alice, id, ACTION.REPAIR, 1)).wait();
    const g = await fight(id);
    const after: number[] = [];
    for (let i = 0; i < 3; i++) after.push(await mine(g.handles[H.hand0 + i], alice, FhevmType.euint8));
    expect(after[0]).to.eq(before[0]);
    expect(after[2]).to.eq(before[2]);
    // a full base can't be over-healed; the repair still used slot 1
    expect(await mine(g.handles[H.baseHp], alice)).to.be.at.most(BASE_MAX);
  });

  it("guards turns, actions and the daily attempt limit", async function () {
    const id = await startAs(alice);
    await expect(play(bob, id, 0, 0)).to.be.revertedWithCustomError(bb, "NotYourFight");
    await startAs(alice);
    await startAs(alice);
    await expect(bb.connect(alice).start()).to.be.revertedWithCustomError(bb, "NoAttemptsLeft");
  });
});
