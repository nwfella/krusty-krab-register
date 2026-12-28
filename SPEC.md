# SPEC — Krusty Krab Cash Register

A single-file, zero-dependency, offline-capable change-making game. One HTML file, no
assets, no network, no build step.

## 1. Product

You are the new cashier at the Krusty Krab. A customer hands you a bill for an order; you
build the exact change in the tray before their patience bar empties. A shift is 90
seconds. Mr. Krabs judges the tip jar at the end.

## 2. Design decisions

| Aspect | Decision |
|---|---|
| Genre | Time-pressured cash-register / change-making arcade |
| Fantasy | Register 2 at the Krusty Krab, Mr. Krabs watching the tip jar |
| Input | Pointer + touch (tap bills/coins, tap tray chips to take back); full keyboard |
| Session | 90 seconds; a practice mode with no clock and no patience drain |
| Persistence | Best shift (tips, served, combo) + mute flag in `localStorage` |
| Pressure | Per-customer patience bars, three hearts, the 90-second clock |
| Payoff | Tips (the score), tip multiplier from combo, Perfect Till for par coins, 0–3 stars |

## 3. The loop

```
ticket → read total + what they paid → tap bills/coins into the tray
       → exact total = till rings (auto-serve) → tip + combo + next customer
       → patience empties = customer walks out (heart, combo reset)
```

An order is always an **action**: the change is built, never selected from options.
There is no multiple choice anywhere.

## 4. The money model (`Core`)

- Bills: $10, $5, then coins $1, 25¢, 10¢, 5¢, 1¢. A customer pays with the smallest
  bill of $5/$10/$20/$50/$100 that leaves at least 50¢ of change.
- `makeChange(due)` is greedy. It is **provably optimal** for this canonical set: the gate
  runs a DP over every amount 1..12000 and requires greedy == optimum for all of them.
  `parCount` (the Perfect Till threshold) is greedy's coin count.
- Menu prices are integer cents. Tickets are generated from a seeded RNG
  (`mulberry32`) so a run is reproducible from its seed.
- Order size ramps with customers served: 1 item (served 0–1), 2 (2–3), 3 (4–5), 4 (6+).
- Customer 7 (served >= 6) is **Bubble Bass**: 6 items, a $50 bill, ~$31–39 change, a 26 s
  patience window.
- Patience: 18 / 16 / 14 / 12 s by tier. The waiting customer drains at 0.4× the active
  one, so the queue builds pressure without ambushing the player.

## 5. Scoring

- `tip = 25¢ × (perfect ? 2 : 1) × min(5, 1 + floor(combo / 3))`
- A **Perfect Till** = coins used === par, with no Hint and no Check on that ticket.
  A Check or Hint drops the double tip but keeps the combo.
- Combo increments on every served customer; resets only when someone walks out.
- Stars at shift end from tips: 1★ at $1.00, 2★ at $9.00, 3★ at $30.00.
- Difficulty is measured, not asserted: the gate plays four synthetic hands (expert,
  good, casual, slow) against the shipped rules and requires a monotone ladder
  (expert >= 15 served and 3★; good >= 10 and 2★+; casual >= 3; slow >= 1).

## 6. State machine (pure, in `Core`)

`newRun({mode, seed, showDue}) -> R`, then `tickRun(R, dt)`, `addCoin(R, d)`,
`removeCoin(R, i)`, `clearTray(R)`, `check(R)`, `hint(R)`, `endRun(R, reason)`.

`R.events` is a queue the DOM layer drains to make sound and toasts. The core touches no
DOM, no wall clock and no storage; the DOM layer renders `R` and forwards clicks.

The tick is driven by `requestAnimationFrame` with dt clamped to 120 ms. A test hook
(`window.REGISTER.pause()/tick(dt)`) steps the same `tickRun` by hand so the gate never
sleeps on a timer.

## 7. Accessibility & responsiveness

- Keyboard: `1..7` add denominations, `Backspace` takes the last coin back, `C` clear,
  `H` hint, `K` check, `M` mute, `Enter`/`Space` clocks in from the menu.
- `prefers-reduced-motion` disables every animation and transition.
- `[hidden]{display:none!important}` so hidden overlays cannot paint.
- No horizontal overflow or clipping at 1280 / 768 / 430 / 390 / 320 px; bill buttons are
  48–54 px tall, coin buttons 46–66 px.
- Audio is synthesised with Web Audio (no assets) and off until the first gesture; the
  mute state persists.

## 8. Non-goals

- No accounts, no server, no analytics, no external assets, no CDN.
- No currencies other than US bills and coins in this build.
- No multiple-choice quizzing.

## 9. Acceptance criteria

1. Greedy change equals the DP optimum for every amount 1..12000.
2. Every generated ticket is internally consistent (items sum to total, bill − total = due,
   par sums to due, patience > 0) over 4000 seeds × 14 customers.
3. Same seed → same ticket stream; different seed → different stream.
4. `tier 1` gate green (135 assertions), `tier 2` gate green (138 assertions).
5. Zero console errors or exceptions across the whole browser session, including a reload.
6. Exact change auto-serves; overshoot never does; removing a coin can complete a ticket.
7. Hint, Check and Clear behave and are reflected in state + DOM.
8. Walkouts cost a heart and reset the combo; three walkouts or 90 s end the shift.
9. Bubble Bass becomes active after six served customers and his order is payable.
10. Best shift survives a reload; practice mode never times out.
