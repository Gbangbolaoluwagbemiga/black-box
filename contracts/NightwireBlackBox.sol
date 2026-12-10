// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Nightwire: Black Box
/// @notice A daily boss fight where the boss's mind is encrypted. Each UTC day the contract draws a hidden
/// mind and a hidden munitions deck with on-chain FHE randomness. Nobody can read them: not players, not the
/// deployer. Every player that day faces the same mind and the same draw order, so the fight is identical for
/// all of them and the skill is in reading the boss.
///
/// What stays encrypted:
///  - the day's boss mind (a 16-bit rhythm: 8 slots of 2-bit intents) and the boss's CHARGE latch
///  - the day's deck. A player can decrypt only the cards they have actually drawn.
///  - the boss's intent for the coming round, unless the player spends the turn on RECON, which grants
///    that player (and only that player) the right to decrypt it
///  - every hit point, damage roll and score, all computed homomorphically
/// Only the final score and the "fight over" flag are ever made public, and the leaderboard accepts them
/// only with a KMS decryption proof verified on-chain.
contract NightwireBlackBox is ZamaEthereumConfig {
    // ------------------------------------------------------------------ rules
    uint8 public constant BARRAGE = 0;
    uint8 public constant FOCUS = 1;
    uint8 public constant EMP = 2;
    uint8 public constant REPAIR = 3;
    uint8 public constant RECON = 4;

    uint8 public constant STRIKE = 0;
    uint8 public constant SHIELD = 1;
    uint8 public constant CHARGE = 2;
    uint8 public constant SALVO = 3;

    uint16 public constant BASE_MAX = 1000;
    uint8 public constant MAX_ROUNDS = 12;
    uint8 public constant HAND = 3;
    uint8 public constant ATTEMPTS_PER_DAY = 3;
    uint8 public constant BOSS_TYPES = 8;
    uint8 public constant TOP = 10;

    uint16 public constant STRIKE_DMG = 110;
    uint16 public constant CHARGED_STRIKE_DMG = 230;
    uint16 public constant SALVO_DMG = 60;

    // ------------------------------------------------------------------ state
    struct Day {
        bool open;
        euint16 mind;
        euint32 deck;
    }

    struct Fight {
        address player;
        uint32 day;
        uint8 round;
        uint8 drawn;
        bool settled;
        uint16 settledScore;
        euint16 bossHp;
        euint16 baseHp;
        ebool charged;
        ebool done;
        euint8 endRound;
        euint8 intent; // the boss's intent for the coming round
        euint8 lastIntent; // what the boss did last round
        euint16 lastToBoss;
        euint16 lastToBase;
        euint16 score;
        euint8[3] hand;
    }

    struct Entry {
        address player;
        uint16 score;
    }

    mapping(uint32 => Day) private _days;
    Fight[] private _fights;
    mapping(uint32 => mapping(address => uint8)) public attempts;
    mapping(uint32 => mapping(address => uint16)) public best;
    mapping(uint32 => Entry[]) private _top;
    mapping(address => uint16) public allTimeBest;

    event DayOpened(uint32 indexed day, uint8 bossType);
    event FightStarted(uint256 indexed id, address indexed player, uint32 indexed day);
    event RoundPlayed(uint256 indexed id, uint8 round, uint8 action, uint8 slot);
    event Settled(uint256 indexed id, address indexed player, uint32 indexed day, uint16 score);

    error NotYourFight();
    error BadAction();
    error FightClosed();
    error NoAttemptsLeft();
    error NotOver();

    // ------------------------------------------------------------------ views
    function today() public view returns (uint32) {
        return uint32(block.timestamp / 1 days);
    }

    function bossTypeOf(uint32 day) public pure returns (uint8) {
        return uint8(day % BOSS_TYPES);
    }

    function bossMaxHp(uint8 bossType) public pure returns (uint16) {
        return 900 + uint16(bossType) * 20;
    }

    function fightCount() external view returns (uint256) {
        return _fights.length;
    }

    function dayOpen(uint32 day) external view returns (bool) {
        return _days[day].open;
    }

    /// @notice Public fight info plus every ciphertext handle the player may decrypt.
    function getFight(uint256 id)
        external
        view
        returns (
            address player,
            uint32 day,
            uint8 round,
            bool settled,
            uint16 settledScore,
            bytes32[11] memory handles
        )
    {
        Fight storage f = _fights[id];
        handles = [
            FHE.toBytes32(f.bossHp),
            FHE.toBytes32(f.baseHp),
            FHE.toBytes32(f.done),
            FHE.toBytes32(f.score),
            FHE.toBytes32(f.lastIntent),
            FHE.toBytes32(f.lastToBoss),
            FHE.toBytes32(f.lastToBase),
            FHE.toBytes32(f.hand[0]),
            FHE.toBytes32(f.hand[1]),
            FHE.toBytes32(f.hand[2]),
            FHE.toBytes32(f.intent)
        ];
        return (f.player, f.day, f.round, f.settled, f.settledScore, handles);
    }

    function topOf(uint32 day) external view returns (Entry[] memory) {
        return _top[day];
    }

    // ------------------------------------------------------------------ day
    /// @notice Anyone can open the day; the first fight of the day does it automatically.
    function openDay() public returns (uint32 day) {
        day = today();
        Day storage d = _days[day];
        if (d.open) return day;
        d.open = true;
        d.mind = FHE.randEuint16();
        d.deck = FHE.randEuint32();
        FHE.allowThis(d.mind);
        FHE.allowThis(d.deck);
        emit DayOpened(day, bossTypeOf(day));
    }

    // ------------------------------------------------------------------ fight
    function start() external returns (uint256 id) {
        uint32 day = openDay();
        if (attempts[day][msg.sender] >= ATTEMPTS_PER_DAY) revert NoAttemptsLeft();
        attempts[day][msg.sender]++;

        id = _fights.length;
        _fights.push();
        Fight storage f = _fights[id];
        f.player = msg.sender;
        f.day = day;

        uint16 bossMax = bossMaxHp(bossTypeOf(day));
        f.bossHp = FHE.asEuint16(bossMax);
        f.baseHp = FHE.asEuint16(BASE_MAX);
        f.charged = FHE.asEbool(false);
        f.done = FHE.asEbool(false);
        f.endRound = FHE.asEuint8(0);
        f.score = FHE.asEuint16(0);
        f.lastIntent = FHE.asEuint8(0);
        f.lastToBoss = FHE.asEuint16(0);
        f.lastToBase = FHE.asEuint16(0);

        euint32 deck = _days[day].deck;
        for (uint8 i = 0; i < HAND; i++) {
            f.hand[i] = _card(deck, f.drawn++);
        }
        f.intent = _intentFor(_days[day].mind, 0, f.charged, f.bossHp, bossMax);

        _grant(f);
        emit FightStarted(id, msg.sender, day);
    }

    /// @param action BARRAGE, FOCUS, EMP, REPAIR or RECON
    /// @param slot the hand slot played. A card that matches the action powers it up by 50%. The slot is
    /// refilled from the day's encrypted deck either way.
    function act(uint256 id, uint8 action, uint8 slot) external {
        Fight storage f = _fights[id];
        if (f.player != msg.sender) revert NotYourFight();
        if (action > RECON || slot >= HAND) revert BadAction();
        if (f.settled || f.round >= MAX_ROUNDS) revert FightClosed();

        uint16 bossMax = bossMaxHp(bossTypeOf(f.day));
        euint8 intent = f.intent;
        ebool live = FHE.not(f.done);
        ebool bonus = FHE.eq(f.hand[slot], action);

        ebool isStrike = FHE.eq(intent, STRIKE);
        ebool isShield = FHE.eq(intent, SHIELD);
        ebool isCharge = FHE.eq(intent, CHARGE);
        ebool isSalvo = FHE.eq(intent, SALVO);

        // -------- outgoing damage (to the boss)
        euint16 out = _zero16();
        if (action == BARRAGE) {
            out = FHE.select(bonus, FHE.asEuint16(135), FHE.asEuint16(90));
            out = FHE.select(isShield, FHE.div(out, 4), out); // the shield soaks a barrage
        } else if (action == FOCUS) {
            out = FHE.select(bonus, FHE.asEuint16(90), FHE.asEuint16(60));
            out = FHE.select(isShield, FHE.add(out, FHE.div(out, 2)), out); // focus fire finds the gap
        } else if (action == EMP) {
            out = FHE.select(bonus, FHE.asEuint16(40), FHE.asEuint16(25));
        }

        // -------- incoming damage (to the base)
        euint16 strikeDmg = FHE.select(f.charged, FHE.asEuint16(CHARGED_STRIKE_DMG), FHE.asEuint16(STRIKE_DMG));
        euint16 incoming = FHE.select(isStrike, strikeDmg, FHE.select(isSalvo, FHE.asEuint16(SALVO_DMG), _zero16()));
        if (action == EMP) incoming = FHE.select(isStrike, _zero16(), incoming); // an EMP kills the strike

        euint16 heal = _zero16();
        if (action == REPAIR) heal = FHE.select(bonus, FHE.asEuint16(130), FHE.asEuint16(85));

        // a finished fight is frozen: later rounds change nothing
        out = FHE.select(live, out, _zero16());
        incoming = FHE.select(live, incoming, _zero16());
        heal = FHE.select(live, heal, _zero16());

        // -------- apply
        euint16 bossHp = FHE.select(FHE.ge(f.bossHp, out), FHE.sub(f.bossHp, out), _zero16());
        euint16 baseHp = FHE.min(FHE.add(f.baseHp, heal), BASE_MAX);
        baseHp = FHE.select(FHE.ge(baseHp, incoming), FHE.sub(baseHp, incoming), _zero16());

        ebool charged = FHE.select(isCharge, FHE.asEbool(true), FHE.select(isStrike, FHE.asEbool(false), f.charged));
        if (action == EMP) charged = FHE.and(charged, FHE.not(isCharge)); // an EMP drains the charge-up
        charged = FHE.select(live, charged, f.charged);

        f.round++;
        ebool nowDone = FHE.or(FHE.eq(bossHp, 0), FHE.eq(baseHp, 0));
        if (f.round >= MAX_ROUNDS) nowDone = FHE.asEbool(true);
        f.endRound = FHE.select(live, FHE.asEuint8(f.round), f.endRound);
        ebool done = FHE.or(f.done, nowDone);

        // score: only a kill scores. Base left + 45 per round to spare + 500 for the kill.
        ebool won = FHE.eq(bossHp, 0);
        euint16 spare = FHE.asEuint16(FHE.sub(uint8(MAX_ROUNDS), f.endRound));
        euint16 score = FHE.add(FHE.add(baseHp, FHE.mul(spare, 45)), FHE.asEuint16(500));
        f.score = FHE.select(won, score, _zero16());

        f.lastIntent = FHE.select(live, intent, f.lastIntent);
        f.lastToBoss = out;
        f.lastToBase = incoming;
        f.bossHp = bossHp;
        f.baseHp = baseHp;
        f.charged = charged;
        f.done = done;

        // refill the slot from the day's deck
        f.hand[slot] = _card(_days[f.day].deck, f.drawn++);

        // the boss decides its next move, in the dark
        f.intent = _intentFor(_days[f.day].mind, f.round, charged, bossHp, bossMax);

        _grant(f);
        if (action == RECON) FHE.allow(f.intent, msg.sender); // intel: only you may decrypt the next move

        emit RoundPlayed(id, f.round, action, slot);
    }

    /// @notice Record a finished fight on the leaderboard. `cleartexts` and `proof` come from the relayer's
    /// public decryption of [done, score]; the KMS signatures are checked on-chain.
    function settle(uint256 id, bytes calldata cleartexts, bytes calldata proof) external {
        Fight storage f = _fights[id];
        if (f.settled) revert FightClosed();

        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(f.done);
        handles[1] = FHE.toBytes32(f.score);
        FHE.checkSignatures(handles, cleartexts, proof);
        (bool done, uint16 score) = abi.decode(cleartexts, (bool, uint16));
        if (!done) revert NotOver();

        f.settled = true;
        f.settledScore = score;
        address p = f.player;
        if (score > best[f.day][p]) {
            best[f.day][p] = score;
            _insertTop(f.day, p, score);
        }
        if (score > allTimeBest[p]) allTimeBest[p] = score;
        emit Settled(id, p, f.day, score);
    }

    // ------------------------------------------------------------------ internals
    /// @dev card k of the deck: bits [2k, 2k+1]. The deck itself is never shared; only drawn cards are.
    function _card(euint32 deck, uint8 k) private returns (euint8) {
        return FHE.asEuint8(FHE.and(FHE.shr(deck, 2 * k), uint32(3)));
    }

    /// @dev The boss mind is 8 slots of 2-bit intents, read in a rhythm keyed to the round. A charged boss
    /// always strikes, and a wounded boss (under 30% HP) turns each SALVO into SHIELD.
    function _intentFor(euint16 mind, uint8 round, ebool charged, euint16 bossHp, uint16 bossMax)
        private
        returns (euint8)
    {
        euint8 raw = FHE.asEuint8(FHE.and(FHE.shr(mind, uint8((round % 8) * 2)), uint16(3)));
        ebool wounded = FHE.lt(bossHp, uint16((uint32(bossMax) * 3) / 10));
        raw = FHE.select(FHE.and(wounded, FHE.eq(raw, SALVO)), FHE.asEuint8(SHIELD), raw);
        return FHE.select(charged, FHE.asEuint8(STRIKE), raw);
    }

    function _grant(Fight storage f) private {
        address p = f.player;
        FHE.allowThis(f.bossHp);
        FHE.allow(f.bossHp, p);
        FHE.allowThis(f.baseHp);
        FHE.allow(f.baseHp, p);
        FHE.allowThis(f.charged);
        FHE.allowThis(f.done);
        FHE.allow(f.done, p);
        FHE.makePubliclyDecryptable(f.done);
        FHE.allowThis(f.endRound);
        FHE.allowThis(f.score);
        FHE.allow(f.score, p);
        FHE.makePubliclyDecryptable(f.score);
        FHE.allowThis(f.intent);
        FHE.allowThis(f.lastIntent);
        FHE.allow(f.lastIntent, p);
        FHE.allowThis(f.lastToBoss);
        FHE.allow(f.lastToBoss, p);
        FHE.allowThis(f.lastToBase);
        FHE.allow(f.lastToBase, p);
        for (uint8 i = 0; i < HAND; i++) {
            FHE.allowThis(f.hand[i]);
            FHE.allow(f.hand[i], p);
        }
    }

    function _zero16() private returns (euint16) {
        return FHE.asEuint16(0);
    }

    function _insertTop(uint32 day, address p, uint16 score) private {
        Entry[] storage t = _top[day];
        // drop the player's older entry, then insert in order
        for (uint256 i = 0; i < t.length; i++) {
            if (t[i].player == p) {
                for (uint256 j = i; j + 1 < t.length; j++) t[j] = t[j + 1];
                t.pop();
                break;
            }
        }
        uint256 pos = t.length;
        while (pos > 0 && t[pos - 1].score < score) pos--;
        if (pos >= TOP) return;
        t.push(Entry(p, score));
        for (uint256 k = t.length - 1; k > pos; k--) t[k] = t[k - 1];
        t[pos] = Entry(p, score);
        if (t.length > TOP) t.pop();
    }
}
