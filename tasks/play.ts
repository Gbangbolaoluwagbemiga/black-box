import { FhevmType } from "@fhevm/hardhat-plugin";
import { task, types } from "hardhat/config";

// Plays one real fight against the deployed contract through Zama's relayer, decrypting with the signer's key.
// npx hardhat bb:play --network sepolia [--rounds 3] [--settle true]
task("bb:play", "Play a Black Box fight end to end")
  .addOptionalParam("rounds", "max rounds to play", 12, types.int)
  .addOptionalParam("settle", "publish the score if the fight ends", false, types.boolean)
  .addOptionalParam("fight", "continue an existing fight id instead of starting one", -1, types.int)
  .setAction(async ({ rounds, settle, fight }, hre) => {
    const { ethers, deployments, fhevm } = hre;
    await fhevm.initializeCLIApi();
    const d = await deployments.get("BlackBox");
    const [me] = await ethers.getSigners();
    const bb = await ethers.getContractAt("BlackBox", d.address, me);
    const NAMES = ["STRIKE", "SHIELD", "CHARGE", "SALVO"],
      ACTS = ["BARRAGE", "FOCUS", "EMP", "REPAIR", "RECON"];
    // the relayer checks ACLs against its own RPC, which can trail the block we just mined: retry briefly
    const retry = async <T>(fn: () => Promise<T>): Promise<T> => {
      for (let i = 0; ; i++) {
        try {
          return await fn();
        } catch (e) {
          if (i >= 12) throw e;
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
    };
    const dec = (h: string, t: Parameters<typeof fhevm.userDecryptEuint>[0] = FhevmType.euint16) =>
      retry(() => fhevm.userDecryptEuint(t, h, d.address, me)).then(Number);

    console.log(`player ${me.address}, contract ${d.address}`);
    let id: bigint;
    if (fight >= 0) {
      id = BigInt(fight);
      console.log(`continuing fight #${id}`);
    } else {
      const rc = await (await bb.start()).wait();
      const ev = rc!.logs.map((l) => bb.interface.parseLog(l)).find((p) => p?.name === "FightStarted");
      id = ev!.args.id as bigint;
      console.log(`fight #${id} started, gas ${rc!.gasUsed}`);
    }

    let known: number | null = null;
    for (let r = 0; r < rounds; r++) {
      const f = await bb.getFight(id);
      const hand: number[] = [];
      for (const i of [7, 8, 9]) hand.push(await dec(f.handles[i], FhevmType.euint8));
      const base = await dec(f.handles[1]);
      let a = 4; // recon when blind, then answer what we saw
      if (known !== null) a = base < 300 ? 3 : known === 1 ? 1 : known === 0 ? 2 : 0;
      const slot = Math.max(0, hand.indexOf(a));
      const t0 = Date.now();
      const before = Number(f.round);
      // the move is encrypted locally; only its ciphertext and proof go on-chain
      const enc = await fhevm
        .createEncryptedInput(d.address, me.address)
        .add8((a === 4 ? 0 : a) + 4 * slot)
        .encrypt();
      const r2 = await (await bb.act(id, enc.handles[0], enc.inputProof, a === 4)).wait();
      // public RPCs can serve the previous block for a moment: wait until the new round is visible
      let g = await bb.getFight(id);
      while (Number(g.round) <= before) {
        await new Promise((r) => setTimeout(r, 1500));
        g = await bb.getFight(id);
      }
      // one at a time: the local mock relayer rejects concurrent requests
      const boss = await dec(g.handles[0]);
      const baseNow = await dec(g.handles[1]);
      const did = await dec(g.handles[4], FhevmType.euint8);
      const out = await dec(g.handles[5]);
      const inn = await dec(g.handles[6]);
      const done = await retry(() => fhevm.userDecryptEbool(g.handles[2], d.address, me));
      known = a === 4 ? await dec(g.handles[10], FhevmType.euint8) : null;
      console.log(
        `R${r + 1} ${ACTS[a]} vs ${NAMES[did]}: -${out} boss (${boss}), -${inn} base (${baseNow})` +
          `${known !== null ? `, recon says next is ${NAMES[known]}` : ""}  [gas ${r2!.gasUsed}, ${((Date.now() - t0) / 1000).toFixed(1)}s]`,
      );
      if (done) break;
    }
    const g = await bb.getFight(id);
    const pub = await retry(() => fhevm.publicDecrypt([g.handles[2], g.handles[3]]));
    console.log("public decrypt [done, score]:", Object.values(pub.clearValues));
    if (settle && Object.values(pub.clearValues)[0] === true) {
      const s = await (await bb.settle(id, pub.abiEncodedClearValues, pub.decryptionProof)).wait();
      console.log(`settled, gas ${s!.gasUsed}`);
    }
  });
