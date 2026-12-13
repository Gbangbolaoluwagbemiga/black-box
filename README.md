# Black Box

**The boss thinks in the dark.** A daily on-chain boss fight where the boss's mind is encrypted with Zama FHE. Nobody
can read it: not players, not other contracts, not the developer.

Built for the Zama Developer Program, Season 5: Confidential Gaming. Deployed on Ethereum Sepolia.

- Live game: https://blackbox-zama.vercel.app
- Contract (Sepolia):
  [`0x81d928FB0B0B861f5E269F3B85D62B04d9C75Ecf`](https://eth-sepolia.blockscout.com/address/0x81d928FB0B0B861f5E269F3B85D62B04d9C75Ecf?tab=contract),
  source verified on [Sourcify](https://repo.sourcify.dev/11155111/0x81d928FB0B0B861f5E269F3B85D62B04d9C75Ecf) and
  Blockscout
- Demo video: _link added at submission_

## The idea

Every boss fight in every on-chain game has the same weakness: the boss's logic is public. Anyone can read the contract,
simulate the next move, and play perfectly. Hiding the logic on a server just moves the trust to the developer, who can
see everything and could rig it.

Black Box puts the boss's brain where nobody can read it:

| Hidden with FHE         | How                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **The boss's mind**     | At the first fight of each UTC day the contract calls `FHE.randEuint16()`. The mind is a 16-bit rhythm of 8 moves. It exists only as a ciphertext.                                                                                                                                                                                                                                                                                   |
| **The boss's decision** | Each round the contract computes the boss's next move homomorphically: the mind is shifted by the round, a hidden CHARGE latch forces a STRIKE, and an encrypted HP check turns SALVOs into SHIELDs when the boss is wounded.                                                                                                                                                                                                        |
| **The draw order**      | The day's munitions deck is a `euint32` from `FHE.randEuint32()`. Drawing a card grants your address decryption rights to that card only. Nobody can peek ahead, and nobody can stack the deck.                                                                                                                                                                                                                                      |
| **Intel**               | RECON is selective disclosure as a game mechanic: the contract calls `FHE.allow(nextMove, you)`. Only you can decrypt it.                                                                                                                                                                                                                                                                                                            |
| **Your moves**          | Each order and the card it spends are encrypted in the browser (`createEncryptedInput().add8(action + 4·slot)`) and enter the contract through `FHE.fromExternal` with a ZK input proof bound to the player's address. The transaction shows only a ciphertext handle and a public RECON flag, so a later player can't read the day's winning line off the explorer, and copying the ciphertext into another wallet's fight reverts. |
| **Every number**        | Hit points, damage, the matching-card bonus and the score are all computed on encrypted values.                                                                                                                                                                                                                                                                                                                                      |

Because the mind is the same for everyone that day, the leaderboard is fair: every player faces the same hidden boss and
the same deck, and each gets three attempts to work out its rhythm. That only works because moves are sealed too: with
plaintext moves, anyone could replay the leader's transactions and tie the top score.

## Proven scores

When a fight ends, only two values are ever made public: `done` and `score`. The frontend asks Zama's KMS to decrypt
them. `settle()` checks the KMS signatures on-chain with `FHE.checkSignatures` before the leaderboard accepts the score.
A forged score, or a score from an unfinished fight, reverts.

## Rules

12 rounds. Each round you play one card from your hand and give one order:

| Order        | Effect                                                 |
| ------------ | ------------------------------------------------------ |
| BARRAGE      | 90 damage. A SHIELD soaks 75% of it.                   |
| FOCUS FIRE   | 60 damage, or 90 through a SHIELD.                     |
| EMP          | 25 damage. Cancels a STRIKE and drains a CHARGE.       |
| FIELD REPAIR | +85 base HP.                                           |
| RECON        | No attack. You alone may decrypt the boss's next move. |

A card that matches your order powers it up by 50%. The boss answers with STRIKE (110, or 230 when charged), SHIELD,
CHARGE (the next round is a charged STRIKE) or SALVO (60, which an EMP can't stop). Only a kill scores: base HP left +
45 per spare round + 500.

The balance was tuned by simulating every possible mind: a player who reads the boss wins 81–99% of fights, while blind
attacking wins 6–45%.

## Layout

```
contracts/BlackBox.sol           the game (FHE logic, ACL, settle, daily top 10)
shared/rules.ts                   plain-text copy of the rules, used by the tests and the UI previews
test/BlackBox.ts                  mock-mode tests: rules match every round, privacy, RECON, settle, guards
tasks/play.ts                     plays a full fight through the real relayer (bb:play)
web/                              the game client (Vite + ethers + @zama-fhe/relayer-sdk)
```

The client has two modes. **Training range** runs the same rules locally against a random mind, with no wallet. **Live**
plays the deployed contract: it connects a wallet, asks for one EIP-712 signature so your wallet can decrypt your own
values for the day, and shows "what the chain sees" (ciphertext handles) next to what your key decrypts.

## Run it

```bash
npm install
npx hardhat test                      # 7 tests in FHE mock mode
npm run web:dev                       # http://localhost:5178
npx hardhat deploy --network sepolia  # deployer phrase is read from ~/.nightwire-blackbox-sepolia
npx hardhat bb:play --network sepolia # a full fight through Zama's relayer
```

Costs: one round is about 3.0M HCU (limit 20M) with a depth of about 0.86M (limit 5M), measured in mock mode. On Sepolia
a round uses about 3.7M gas and settling about 0.38M. A full fight on Sepolia, including the relayer round trips for
decryption, takes 15–30 seconds per round.

Built on [zama-ai/fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template). The fonts and the
war-machine palette are reused from my earlier, unrelated match-3 game.

## License

BSD-3-Clause-Clear, as in the template.
