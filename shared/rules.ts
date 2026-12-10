// Plain-text mirror of the rules in contracts/NightwireBlackBox.sol. The contract computes all of this under
// FHE; this copy lets the tests check every round and lets the UI preview what an action would do.

export const ACTION = { BARRAGE: 0, FOCUS: 1, EMP: 2, REPAIR: 3, RECON: 4 } as const;
export const INTENT = { STRIKE: 0, SHIELD: 1, CHARGE: 2, SALVO: 3 } as const;
export const ACTION_NAMES = ["BARRAGE", "FOCUS FIRE", "EMP", "FIELD REPAIR", "RECON"];
export const INTENT_NAMES = ["STRIKE", "SHIELD", "CHARGE", "SALVO"];
export const CARD_NAMES = ["SHELL", "ROCKET", "PULSE", "WRENCH"]; // card k powers action k

export const BASE_MAX = 1000;
export const MAX_ROUNDS = 12;
export const ATTEMPTS_PER_DAY = 3;
export const bossTypeOf = (day: number) => day % 8;
export const bossMaxHp = (type: number) => 900 + type * 20;

export const BOSSES = [
  "IRONCLAD",
  "HAILSTORM",
  "BLACK WIDOW",
  "SWARM QUEEN",
  "SIEGEBREAKER",
  "THUNDERHEAD",
  "MORTAR KING",
  "ORBITAL",
];

export type State = {
  bossHp: number;
  baseHp: number;
  charged: boolean;
  done: boolean;
  round: number;
  endRound: number;
};

export function resolve(s: State, action: number, bonus: boolean, intent: number) {
  const live = !s.done;
  const isStrike = intent === INTENT.STRIKE,
    isShield = intent === INTENT.SHIELD;
  const isCharge = intent === INTENT.CHARGE,
    isSalvo = intent === INTENT.SALVO;

  let out = 0;
  if (action === ACTION.BARRAGE) {
    out = bonus ? 135 : 90;
    if (isShield) out = Math.floor(out / 4);
  } else if (action === ACTION.FOCUS) {
    out = bonus ? 90 : 60;
    if (isShield) out = out + Math.floor(out / 2);
  } else if (action === ACTION.EMP) out = bonus ? 40 : 25;

  const strikeDmg = s.charged ? 230 : 110;
  let incoming = isStrike ? strikeDmg : isSalvo ? 60 : 0;
  if (action === ACTION.EMP && isStrike) incoming = 0;
  let heal = action === ACTION.REPAIR ? (bonus ? 130 : 85) : 0;
  if (!live) {
    out = 0;
    incoming = 0;
    heal = 0;
  }

  const bossHp = s.bossHp >= out ? s.bossHp - out : 0;
  let baseHp = Math.min(s.baseHp + heal, BASE_MAX);
  baseHp = baseHp >= incoming ? baseHp - incoming : 0;

  let charged = isCharge ? true : isStrike ? false : s.charged;
  if (action === ACTION.EMP) charged = charged && !isCharge;
  if (!live) charged = s.charged;

  const round = s.round + 1;
  const nowDone = bossHp === 0 || baseHp === 0 || round >= MAX_ROUNDS;
  const endRound = live ? round : s.endRound;
  const done = s.done || nowDone;
  const score = bossHp === 0 ? baseHp + (MAX_ROUNDS - endRound) * 45 + 500 : 0;
  return { out, incoming, heal, next: { bossHp, baseHp, charged, done, round, endRound }, score };
}

/// Mirror of _intentFor, for tests only: the real mind is never known in clear.
export function intentFor(mind: number, round: number, charged: boolean, bossHp: number, bossMax: number) {
  let raw = (mind >> ((round % 8) * 2)) & 3;
  const wounded = bossHp < Math.floor((bossMax * 3) / 10);
  if (wounded && raw === INTENT.SALVO) raw = INTENT.SHIELD;
  return charged ? INTENT.STRIKE : raw;
}
