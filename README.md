# Krusty Krab Cash Register

A 90-second change-making game set at Register 2 of the Krusty Krab. Customers hand you a
bill; build the exact change in the tray before their patience runs out. Fewest bills and
coins wins the **Perfect Till** — and double tips.

Single file, zero dependencies, no build step, no network. Open `index.html` and it runs.

**Live:** https://nwfella.github.io/krusty-krab-register/  
**Repo:** https://github.com/nwfella/krusty-krab-register

## How to play

1. Read the ticket: the order total, and what the customer paid with.
2. Tap bills (`$10`, `$5`, `$1`) and coins (`25¢`, `10¢`, `5¢`, `1¢`) into the tray to build
   the change. Tap a chip in the tray to take that coin back. `Check change` tells you
   short/over; `Hint` glows the next coin.
3. Hit the exact amount and the till rings by itself. Fewest coins on the first try =
   **Perfect Till** (+ double tip).
4. Keep the combo going — every 3 served customers raises the tip multiplier, up to ×5.
   A customer whose patience bar empties walks out and breaks the combo. Three walkouts
   and you're fired.
5. Bubble Bass shows up as the 7th customer with a six-item order and a $50 bill.

**Practice** mode has no clock and no patience drain — good for learning the coins.
Untick **Show change due** on the menu for the harder read-the-ticket-yourself mode.

### Keyboard

`1`–`7` add $10, $5, $1, 25¢, 10¢, 5¢, 1¢ · `Backspace` takes one back · `C` clear ·
`H` hint · `K` check · `M` mute · `Enter`/`Space` clock in.

## What's inside

- **Core** (`/* CORE-START */ … /* CORE-END */` in `index.html`): pure maths + the run
  state machine. Greedy change-maker, ticket generator (seeded `mulberry32`), patience,
  scoring, combo, Bubble Bass boss. No DOM, no timers, no storage.
- **DOM layer**: renders the core's state, synthesises all audio with Web Audio
  (no assets), persists the best shift and mute flag in `localStorage`.
- **Art**: every customer avatar is drawn as inline SVG; the register is CSS.

## Verify

```bash
node scripts/verify_app.js      # tier 1: 135 assertions over the shipped core
node scripts/browser_check.js   # tier 2: 138 assertions in real headless Chrome (CDP)
```

Tier 1 proves the maths: greedy change equals a DP optimum for every amount 1..12000,
every ticket is internally consistent over 4000 seeds, the scoring/star ladder is monotone,
and four synthetic "hands" (expert/good/casual/slow) are played against the shipped rules
to measure the difficulty curve. Tier 2 drives the real DOM: clicks the real buttons,
serves tills, loses hearts, hits Bubble Bass, reloads for persistence, checks layout at
1280/768/390/320 px, and requires a clean console. Screenshots land in `screenshots/`.

## Files

| File | What |
|---|---|
| `index.html` | the whole game (single file) |
| `SPEC.md` | design decisions, money model, acceptance criteria |
| `scripts/verify_app.js` | tier-1 Node gate |
| `scripts/browser_check.js` | tier-2 headless-Chrome gate |
| `scripts/cdp.js` | minimal CDP driver (no npm deps) |
| `screenshots/` | phone / desktop / menu / results captures |

## Notes

Unofficial fan tribute for a SpongeBob SquarePants-themed maths game. Not affiliated with
Nickelodeon.

MIT licensed.
