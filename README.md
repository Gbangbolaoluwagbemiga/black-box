# Black Box

**The boss thinks in the dark.** Black Box is a daily boss fight that runs entirely on-chain. The boss's mind, its
decisions, your cards and your moves are all encrypted with Zama FHE (fully homomorphic encryption), so nobody can read
them: not other players, not other contracts, not even the developer who deployed it. You win by working out the boss's
hidden pattern, not by reading the contract.

Built for the **Zama Developer Program, Season 5: Confidential Gaming**. Deployed on **Ethereum Sepolia**.

> **This project is not audited, endorsed or operated by Zama. Use at your own risk.**

|            |                                                                                                                                                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Play it    | **https://blackbox-zama.vercel.app** (practice needs no wallet; the live fight uses a Sepolia wallet)                                                                                                                                                                                      |
| Demo video | [Watch the 3-minute demo on YouTube](https://youtu.be/_Zw5CGbP220)                                                                                                                                                                                                                         |
| Contract   | [`0x81d928FB0B0B861f5E269F3B85D62B04d9C75Ecf`](https://eth-sepolia.blockscout.com/address/0x81d928FB0B0B861f5E269F3B85D62B04d9C75Ecf?tab=contract) on Sepolia. Source verified on [Sourcify](https://repo.sourcify.dev/11155111/0x81d928FB0B0B861f5E269F3B85D62B04d9C75Ecf) and Blockscout |
| Stack      | Solidity + `@fhevm/solidity` 0.11 · Hardhat + `@fhevm/hardhat-plugin` · Vite + ethers 6 + `@zama-fhe/relayer-sdk` 0.4                                                                                                                                                                      |

![The Black Box home page](docs/hero.jpg)

---

## Contents

1. [The problem it solves](#the-problem-it-solves)
2. [How to play (one minute)](#how-to-play-one-minute)
3. [What is encrypted, and how](#what-is-encrypted-and-how)
4. [What is public](#what-is-public)
5. [The life of one round](#the-life-of-one-round)
6. [Proven scores and a fair leaderboard](#proven-scores-and-a-fair-leaderboard)
7. [Full rules](#full-rules)
8. [Project layout](#project-layout)
9. [Run it yourself](#run-it-yourself)
10. [Costs, measured](#costs-measured)
11. [Troubleshooting](#troubleshooting)
12. [Known limits](#known-limits)

---

## The problem it solves

Every boss fight in an on-chain game has the same weakness: **the boss's logic is public**. Anyone can read the
contract, simulate the boss's next move, and play perfectly. A leaderboard built on that is a race to write the best
simulator, not a game.

The usual fixes move the trust somewhere else:

- **Hide the logic on a server.** Now you have to trust the developer, who can see everything and could rig it.
- **Commit-reveal.** Someone still holds the secret, and the reveal makes the whole history readable afterwards.

Black Box uses Zama FHE so the secret is never revealed to anyone. The contract computes on encrypted values: it decides
the boss's move, deals the damage and keeps the score without ever decrypting them. Only you can decrypt your own
values, and only the final result ever becomes public, with a signature that proves it is genuine.

That makes a kind of game possible that wasn't possible on-chain before: **a puzzle with a hidden answer that everyone
faces at once, where the answer can't be looked up**.

---

## How to play (one minute)

1. Open https://blackbox-zama.vercel.app. **Training range** runs the same rules in your browser against a random boss,
   with no wallet. Use it to learn.
2. For the real thing, choose **Live · Sepolia FHE**, connect any EVM wallet (Rabby, MetaMask…) holding a little Sepolia
   ETH, and press **Enter today's Black Box**. The site adds the Sepolia network for you.
3. You send one transaction to start the fight and sign one EIP-712 message. The signature lets your wallet decrypt your
   own values (your hit points, your cards, the last round's result) for the day.
4. You have **12 rounds** to destroy the boss. Each round, pick an order (BARRAGE, FOCUS FIRE, EMP, FIELD REPAIR or
   RECON). The card in your hand that matches the order is spent automatically and powers it up by 50%.
5. The boss follows a hidden **loop of 8 moves**. Every move you see is logged in the pattern row, and the game predicts
   the next move once the loop comes round again. **RECON** spends a round to decrypt the boss's very next move.
6. Kill the boss and press **Publish proven score**. You get **3 attempts per day**; the boss and its loop are the same
   for everyone that day.

![RECON: only you can decrypt the boss's next move](docs/recon.jpg)

---

## What is encrypted, and how

Everything below lives on-chain only as ciphertext. Code references are to
[`contracts/BlackBox.sol`](contracts/BlackBox.sol).

| What is hidden            | How Zama FHE is used                                                                                                                                                                                                                                                                                                                                                                       | Where                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| **The boss's mind**       | At the first fight of each UTC day the contract calls `FHE.randEuint16()`. The 16 bits are 8 slots of 2-bit moves (STRIKE, SHIELD, CHARGE, SALVO): the boss's loop for the day. It never exists in plaintext.                                                                                                                                                                              | `openDay()`                        |
| **The boss's decision**   | Every round the next move is computed under encryption: read slot `round % 8` of the mind, turn a SALVO into a SHIELD if the boss is under 30% HP (`FHE.lt` + `FHE.select`), and force a STRIKE if the boss charged last round.                                                                                                                                                            | `_intentFor()`                     |
| **The deck**              | The day's deck is a `euint32` from `FHE.randEuint32()`: 16 cards of 2 bits. Drawing a card grants your address the right to decrypt that card only. Nobody can peek ahead or stack the deck.                                                                                                                                                                                               | `openDay()`, `_card()`, `_grant()` |
| **Your moves**            | Your order and the card slot you spend are encrypted in your browser as one byte (`action + 4·slot`) with `createEncryptedInput(contract, you).add8(...)`, and enter the contract through `FHE.fromExternal(move, proof)`. The zero-knowledge input proof is bound to your address, so the transaction shows only a ciphertext handle, and copying it into another wallet's fight reverts. | `act()`                            |
| **Which card you played** | The spent slot is refilled with `FHE.select` across all three slots, so even the refill doesn't reveal which card you used.                                                                                                                                                                                                                                                                | `act()`                            |
| **All the numbers**       | Boss HP, base HP, damage, the shield and EMP effects, the matching-card bonus, the charge latch, the end round and the score are all `euint8` / `euint16` / `ebool` values, computed with `FHE.add`, `FHE.sub`, `FHE.select` and friends.                                                                                                                                                  | `_resolve()`, `_apply()`           |
| **Intel (RECON)**         | Selective disclosure as a game mechanic: RECON calls `FHE.allow(nextMove, msg.sender)`, so only the scout can decrypt the boss's next move.                                                                                                                                                                                                                                                | `act()`                            |
| **The proven result**     | `done` and `score` are marked `FHE.makePubliclyDecryptable`. The client fetches them from Zama's KMS, and `settle()` checks the KMS signatures on-chain with `FHE.checkSignatures` before the leaderboard accepts the score.                                                                                                                                                               | `_grant()`, `settle()`             |

In total the contract uses `FHE.randEuint16`, `FHE.randEuint32`, `FHE.fromExternal`, `FHE.add`, `FHE.sub`, `FHE.mul`,
`FHE.div`, `FHE.min`, `FHE.and`, `FHE.or`, `FHE.not`, `FHE.shr`, `FHE.eq`, `FHE.ge`, `FHE.lt`, `FHE.select`,
`FHE.allow`, `FHE.allowThis`, `FHE.makePubliclyDecryptable` and `FHE.checkSignatures`.

Your own values are read with the relayer SDK's **user decryption**: one EIP-712 signature
(`UserDecryptRequestVerification`) lets your wallet decrypt the handles you have been granted, for the day.

The game screen shows both sides at once. **What the chain sees** lists the raw ciphertext handles stored on-chain,
including **Your move (as sent)**, next to what your key decrypts.

![What the chain sees: your move went out as a ciphertext handle](docs/sealed-move.jpg)

---

## What is public

To be exact about what is _not_ hidden:

| Public                                            | Why                                                                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Which boss it is today and its starting HP        | Derived from the day number (`bossTypeOf`, `bossMaxHp`): 8 bosses, 900–1040 HP. It sets the scene but says nothing about the loop. |
| That you played a round, and whether it was RECON | The `scout` flag is a plain parameter because RECON changes who may decrypt the next move. Your attacks and cards stay sealed.     |
| The round counter and your attempt count          | Needed to enforce 12 rounds and 3 attempts a day.                                                                                  |
| `done` and `score`                                | Publicly decryptable so the leaderboard can verify them. The score stays 0 until the boss is dead.                                 |
| Settled scores and the daily top 10               | That's the leaderboard.                                                                                                            |

---

## The life of one round

```
 browser                                  BlackBox.sol (Sepolia)                Zama (coprocessor + KMS)
 -------                                  ----------------------                ------------------------
 pick order + card
 encrypt (action + 4*slot) -- act(id, handle, proof, scout) --> FHE.fromExternal -- input proof checked
                                          resolve damage on ciphertexts           (the FHE operations run
                                          update HP, charge, score                 off-chain; results are
                                          refill the spent slot                    new ciphertext handles)
                                          decide the boss's next move
                                          FHE.allow(...) to the player
 <-- RoundPlayed event -------------------
 user-decrypt the new handles (EIP-712) ------------------------------------------> KMS re-encrypts for your key
 show HP, cards, the boss's last move, the predicted next move
```

At the end the browser asks the KMS to publicly decrypt `[done, score]`, then calls `settle(id, cleartexts, proof)`. The
contract verifies the signatures and inserts the score into the day's top 10.

![Boss down: the score is decrypted by Zama's KMS and proven on-chain](docs/boss-down.jpg)

---

## Proven scores and a fair leaderboard

- **One puzzle per day for everyone.** The mind and the deck are drawn once per UTC day, so every player faces the same
  hidden boss and the same draw order. Scores are directly comparable.
- **No peeking.** No one, including the deployer, can decrypt the mind. The contract only grants players their own
  values, and grants the next move only to a player who spent a round on RECON.
- **No copying.** Moves are sealed, so the top player's winning line can't be read off the explorer and replayed. An
  input proof is bound to one address, so even a copied ciphertext reverts in another wallet's fight.
- **No forged scores.** `settle()` accepts only cleartexts signed by Zama's KMS for this fight's own `done` and `score`
  handles. A forged score, or a score from an unfinished fight, reverts (covered by the tests).

![Today's proven scores](docs/leaderboard.jpg)

---

## Full rules

12 rounds. Your base starts at 1000 HP. Each round you give one order and spend one card from your hand of three (the
client spends the matching card for you when you hold one).

| Order        | Effect                                                 | Matching card (+50%) |
| ------------ | ------------------------------------------------------ | -------------------- |
| BARRAGE      | 90 damage. A SHIELD soaks 75% of it.                   | SHELL                |
| FOCUS FIRE   | 60 damage, or 90 through a SHIELD.                     | ROCKET               |
| EMP          | 25 damage. Cancels a STRIKE and drains a CHARGE.       | PULSE                |
| FIELD REPAIR | Restores 85 base HP.                                   | WRENCH               |
| RECON        | No attack. You alone may decrypt the boss's next move. | none                 |

The boss answers each round with one move from its loop:

| Boss move | Effect                                                                            |
| --------- | --------------------------------------------------------------------------------- |
| STRIKE    | 110 damage to your base, or **230** if the boss charged the round before          |
| SHIELD    | Soaks 75% of a BARRAGE                                                            |
| CHARGE    | No damage now, but its next move is forced to be a charged STRIKE                 |
| SALVO     | 60 damage that an EMP can't stop. Below 30% HP the boss turns SALVOs into SHIELDs |

**Only a kill scores:** base HP left + 45 for every spare round + 500. Example from the demo video: boss killed in round
11 with 260 base HP left → 260 + 45 + 500 = **805**.

The same rules are written in plain TypeScript in [`shared/rules.ts`](shared/rules.ts). The Training range runs that
copy, and the tests check that the encrypted contract matches it round by round.

---

## Project layout

```
contracts/BlackBox.sol     the game: encrypted mind, deck, moves and maths; ACL grants; settle; daily top 10
shared/rules.ts            the same rules in plain TypeScript (used by the tests and the Training range)
test/BlackBox.ts           9 tests in FHE mock mode (listed below)
tasks/play.ts              `bb:play`: plays a full fight from the command line through Zama's relayer
deploy/deploy.ts           hardhat-deploy script
scripts/prep-web.mjs       copies the relayer SDK bundle and wasm into the site, exports the ABI
web/                       the game client (Vite, ethers, @zama-fhe/relayer-sdk)
  src/backend.ts           Live mode: wallet, move encryption, user decryption, settle
  src/main.ts              the UI, Training range, pattern tracking and predictions
  src/hero.ts, src/art.ts  the animated home page and the boss art
  public/deployment.json   the deployed contract address the client uses
docs/                      the screenshots in this README
```

The tests (`npx hardhat test`) check:

1. The day opens once, and a fight starts with full HP
2. The boss's next move, the hand and the HP stay private
3. RECON grants the next move to the scout and nobody else
4. Every player gets the same mind and the same draw order on the same day
5. The encrypted contract matches the plaintext rules every round, through to a settled score
6. An unfinished fight or forged cleartexts can't be settled
7. Each move is hidden on-chain, and a copied move ciphertext is refused
8. The encrypted card slot is played, and only that slot is refilled
9. Turn guards, action guards and the daily attempt limit hold

---

## Run it yourself

**You need:** Node.js 20 or 22 (Hardhat 2 doesn't support newer Node versions), npm, and for the live parts a wallet
with a little Sepolia ETH.

```bash
git clone https://github.com/Gbangbolaoluwagbemiga/black-box.git
cd black-box
npm install

npx hardhat test          # 9 tests in FHE mock mode, a few seconds
npm run web:dev           # the game at http://localhost:5178 (Live mode plays the deployed Sepolia contract)
npm run web:build         # the static site, in web/dist
```

**Deploy your own copy** (optional):

```bash
# a 12-word Sepolia deployer phrase, kept outside the repo:
echo "your twelve words ..." > ~/.nightwire-blackbox-sepolia && chmod 600 ~/.nightwire-blackbox-sepolia
export SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com   # optional; this is the default

npx hardhat deploy --network sepolia      # prints the new address and writes it to deployments/
# put the new address in web/public/deployment.json, then rebuild the site
npx hardhat bb:play --network sepolia     # plays a complete fight from the CLI, including settle
```

---

## Costs, measured

|                       | Value                                                                                | Measured on                   |
| --------------------- | ------------------------------------------------------------------------------------ | ----------------------------- |
| FHE cost per round    | about **4.8M HCU** (limit 20M), depth about **1.5M**                                 | mock mode, `npx hardhat test` |
| Gas per round (`act`) | about **4.94M** (range 4.94M–5.06M)                                                  | 40 rounds on Sepolia          |
| Gas to start a fight  | 4.3M–5.0M (the day's first fight also draws the mind and the deck)                   | Sepolia                       |
| Gas to settle         | 0.38M–0.82M                                                                          | Sepolia                       |
| Time per live round   | roughly 15–30 s, mostly waiting for the new ciphertexts before they can be decrypted | Sepolia                       |

---

## Troubleshooting

- **"Bad JSON" or a 404 from the relayer.** Zama retired the v1 relayer routes in December 2026. The client uses
  `SepoliaConfigV2` from `@zama-fhe/relayer-sdk` 0.4.1+ (see `web/src/backend.ts`).
- **The first load is slow.** The relayer SDK downloads Zama's public key and CRS (a few MB) the first time.
- **A round seems stuck.** Public RPCs can lag a block behind. The client polls `getFight` until the round advances and
  retries decryption; give it up to 30 seconds.
- **`NoAttemptsLeft`.** That address has used its 3 attempts for the UTC day. Practice in the Training range, or come
  back tomorrow for a new boss.

---

## Known limits

- **Attempts are per address.** Someone with many wallets gets more tries at the day's puzzle. An entry fee or a
  proof-of-personhood check would close that; it's out of scope for this entry.
- **Timing is public.** Anyone can see _when_ you played and whether a round was RECON, though not what you did.
- **Testnet only.** This is a Sepolia game for the Zama Developer Program.
- **No tokens.** There are no stakes, prizes or balances in the game, so it doesn't use ERC-7984 confidential tokens
  (the brief asks for them only where applicable). An encrypted entry fee in ERC-7984 would be the natural next step.

---

Built on [zama-ai/fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template). The fonts and the
war-machine palette are reused from my earlier, unrelated match-3 game.

## License

BSD-3-Clause-Clear, as in the template.
