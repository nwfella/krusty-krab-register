/* Krusty Krab Cash Register — tier-2 gate: a real Chrome, driven over CDP.
   No puppeteer, no dependencies. Run: node scripts/browser_check.js [--url=...]
   Exit 0 only when every assertion passes and the console stayed clean. */
"use strict";
const path = require("path");
const fs = require("fs");
const { withPage } = require("./cdp");

const here = path.join(__dirname, "..");
const arg = process.argv.find((a) => a.startsWith("--url="));
const DEFAULT_URL = "file:///" + path.join(here, "index.html").replace(/\\/g, "/");
const URL = arg ? arg.slice(6) : DEFAULT_URL;
const SHOTS = path.join(here, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) pass++; else { fail++; failures.push(name + (detail ? "  [" + detail + "]" : "")); }
  console.log((cond ? "ok    " : "FAIL  ") + name + (!cond && detail ? "   " + detail : ""));
}
function eq(name, a, b) { check(name, a === b, "got " + JSON.stringify(a) + " want " + JSON.stringify(b)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* every evaluate is wrapped in an IIFE: a second evaluate that redeclares the
   same const in the page's global lexical scope would throw. */
const J = (api, body) => api.evaluate("(() => {" + body + "})()");

(async () => {
  console.log("== tier 2: real browser ==");
  console.log("     url: " + URL);

  await withPage({ url: URL, width: 1280, height: 980, dpr: 1, mobile: false, waitMs: 1200 }, async (api) => {
    console.log("     launch attempt: " + api.attempt);
    eq("gate ran on the first launch attempt (no silent retry)", api.attempt, 1);

    /* ---------------- boot ---------------- */
    const boot = await J(api, `
      return {hook: typeof window.REGISTER, title: document.title,
              menuHidden: document.getElementById('menu').hidden,
              overHidden: document.getElementById('over').hidden,
              buttons: document.querySelectorAll('.btn').length,
              bills: document.querySelectorAll('.billbtn').length,
              coins: document.querySelectorAll('.coinbtn').length,
              clock: document.getElementById('clock').textContent};
    `);
    eq("page boots with the REGISTER hook", boot.hook, "object");
    check("title names the game", /Krusty Krab Cash Register/.test(boot.title), boot.title);
    eq("menu is up on boot", boot.menuHidden, false);
    eq("result screen is hidden on boot", boot.overHidden, true);
    eq("seven denomination buttons are drawn", boot.buttons, 7);
    eq("three bill buttons", boot.bills, 3);
    eq("four coin buttons", boot.coins, 4);
    eq("idle clock reads 1:30", boot.clock, "1:30");
    check("no console errors or exceptions at boot", api.errors.length === 0, api.errors.join(" | "));

    /* [hidden] must beat author display rules, or a hidden overlay still paints */
    const hiddenAudit = await J(api, `
      const bad = [];
      document.querySelectorAll('[hidden]').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width || r.height) bad.push((el.id || el.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      });
      return {bad, n: document.querySelectorAll('[hidden]').length};
    `);
    check("there is at least one hidden overlay to audit", hiddenAudit.n >= 1, String(hiddenAudit.n));
    eq("every [hidden] element is genuinely invisible", hiddenAudit.bad.length, 0);

    /* ---------------- click "Clock in" with a real trusted gesture ---------------- */
    const b = JSON.parse(await J(api, `
      const r = document.getElementById('btnRush').getBoundingClientRect();
      return JSON.stringify({x: r.left + r.width / 2, y: r.top + r.height / 2});
    `));
    await api.send("Input.dispatchMouseEvent", { type: "mousePressed", x: b.x, y: b.y, button: "left", clickCount: 1 });
    await api.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", clickCount: 1 });
    await sleep(250);

    const afterStart = await J(api, `
      const s = window.REGISTER.state();
      window.REGISTER.pause();
      return {phase: s.phase, time: s.time, hearts: s.hearts, tickets: s.tickets.length,
              menuHidden: document.getElementById('menu').hidden,
              audio: window.REGISTER.audio()};
    `);
    eq("a real click on Clock in starts the run", afterStart.phase, "playing");
    eq("menu is dismissed", afterStart.menuHidden, true);
    check("the shift starts with about 90 seconds on the clock", afterStart.time > 85 && afterStart.time <= 90, String(afterStart.time));
    eq("three hearts", afterStart.hearts, 3);
    eq("two tickets in the queue", afterStart.tickets, 2);
    check("the audio context exists", afterStart.audio.ready === true, JSON.stringify(afterStart.audio));

    /* ---------------- the ticket is rendered from the core's own state ---------------- */
    const view = await J(api, `
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {due: s.tickets[0].due, dueVal: d.dueVal, rows: d.itemRows, items: s.tickets[0].items.length,
              name: d.ticketName, coreName: s.tickets[0].name, queue: d.queueName, coreQueue: s.tickets[1].name,
              trayHint: d.trayHint, trayChips: d.trayChips};
    `);
    eq("change due is printed from the core's value", view.dueVal, "$" + (view.due / 100).toFixed(2));
    eq("one row per item", view.rows, view.items);
    eq("ticket names the core's customer", view.name, view.coreName);
    eq("up-next strip names the waiting customer", view.queue, view.coreQueue);
    check("empty tray shows its hint", /Tap bills/.test(view.trayHint), view.trayHint);
    eq("no tray chips before any tap", view.trayChips, 0);

    /* ---------------- tick the clock through the hook ---------------- */
    const ticked = await J(api, `
      const a = window.REGISTER.state().time;
      const s = window.REGISTER.tick(2);
      return {before: a, after: s.time, clock: document.getElementById('clock').textContent};
    `);
    check("tick(2) burns two seconds", Math.abs((ticked.before - ticked.after) - 2) < 0.05, ticked.before + " -> " + ticked.after);
    eq("the clock text follows the core", ticked.clock, "1:28");

    /* ---------------- build a change by clicking the real coin buttons ---------------- */
    const dealt = await J(api, `
      window.REGISTER.deal({due: 126, total: 374, bill: 500, patience: 999});
      const d = window.REGISTER.dom();
      return {dueVal: d.dueVal, rows: d.itemRows};
    `);
    eq("a dealt ticket shows its own due", dealt.dueVal, "$1.26");

    const oneCoin = await J(api, `
      document.querySelector('.btn[data-d="100"]').click();
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {tray: s.tray.join(','), total: s.trayTotal, shown: d.trayTotal, chips: d.trayChips};
    `);
    eq("clicking $1 puts a $1 coin in the tray", oneCoin.tray, "100");
    eq("tray total follows the core", oneCoin.total, 100);
    eq("tray total is printed", oneCoin.shown, "$1.00");
    eq("one chip is rendered", oneCoin.chips, 1);

    const removed = await J(api, `
      document.querySelector('#tray .tchip').click();
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {tray: s.tray.length, total: s.trayTotal, chips: d.trayChips};
    `);
    eq("clicking a chip removes that coin", removed.tray, 0);
    eq("tray total drops back to zero", removed.total, 0);
    eq("chip disappears", removed.chips, 0);

    /* ---------------- hint: with $1 already in the tray the next coin is 25c ---------------- */
    const hinted = await J(api, `
      document.querySelector('.btn[data-d="100"]').click();   // tray = 100, gap = 26
      document.getElementById('btnHint').click();
      const s = window.REGISTER.state();
      const b = document.querySelector('.btn[data-d="25"]');
      return {hinted: s.hinted, glow: b.classList.contains('hintpulse'), toast: document.getElementById('toast').textContent};
    `);
    eq("hint marks the till as hinted", hinted.hinted, true);
    eq("hint glows the next correct coin (25c)", hinted.glow, true);
    check("hint says which coin to add", /Next coin: 25/.test(hinted.toast), hinted.toast);

    /* ---------------- check gives a signed difference ---------------- */
    const checkedShort = await J(api, `
      document.getElementById('btnClear').click();
      document.querySelector('.btn[data-d="100"]').click();
      document.getElementById('btnCheck').click();
      const s = window.REGISTER.state();
      return {diff: s.tickets[0].due - s.trayTotal, toast: document.getElementById('toast').textContent, checked: s.checked};
    `);
    eq("check reports short by 26c", checkedShort.diff, 26);
    check("the toast says short", /Short by \$0\.26/.test(checkedShort.toast), checkedShort.toast);
    eq("checking marks the till as checked", checkedShort.checked, true);

    const cleared = await J(api, `
      document.getElementById('btnClear').click();
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {tray: s.tray.length, total: s.trayTotal, hint: d.trayHint};
    `);
    eq("Clear empties the tray", cleared.tray, 0);
    eq("Clear resets the printed total", cleared.total, 0);

    /* ---------------- a perfect till: exact coins, no hint/check ---------------- */
    const perfect = await J(api, `
      window.REGISTER.deal({due: 126, total: 374, bill: 500, patience: 999});
      const s0 = window.REGISTER.state();
      // 126 = $1 + 25c + 1c  (par 3)
      document.querySelector('.btn[data-d="100"]').click();
      document.querySelector('.btn[data-d="25"]').click();
      document.querySelector('.btn[data-d="1"]').click();
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {servedBefore: s0.served, served: s.served, tips: s.tips, perfect: s.perfect, combo: s.combo,
              tray: s.tray.length, tipsDom: d.tips, toast: d.toast, toastClass: d.toastClass,
              newId: s.tickets[0].id, oldId: s0.tickets[0].id, queue: s.tickets.length};
    `);
    eq("the ticket is served the instant the tray equals the due", perfect.served, perfect.servedBefore + 1);
    eq("a perfect till pays 50c", perfect.tips, 50);
    eq("perfect tills are counted", perfect.perfect, 1);
    eq("combo becomes 1", perfect.combo, 1);
    eq("tray is emptied for the next customer", perfect.tray, 0);
    eq("tips readout updates", perfect.tipsDom, "$0.50");
    check("toast announces the perfect till", /Perfect till/.test(perfect.toast), perfect.toast);
    check("toast carries the good class", /good/.test(perfect.toastClass), perfect.toastClass);
    check("a new ticket is now active", perfect.newId !== perfect.oldId);
    eq("queue stays topped up at two", perfect.queue, 2);

    /* ---------------- a non-perfect till: right money, too many coins ---------------- */
    const sloppy = await J(api, `
      window.REGISTER.deal({due: 50, total: 450, bill: 500, patience: 999});
      for (let i = 0; i < 5; i++) document.querySelector('.btn[data-d="10"]').click();   // 5 dimes = 50c, par 2
      const s = window.REGISTER.state();
      return {served: s.served, tips: s.tips, perfect: s.perfect, combo: s.combo, toast: document.getElementById('toast').textContent};
    `);
    eq("five dimes still serve the ticket", sloppy.served, 2);
    eq("a sloppy till does not count as perfect", sloppy.perfect, 1);
    eq("a sloppy till pays only the base 25c", sloppy.tips, 75);
    check("toast says change given, not perfect", /Change given/.test(sloppy.toast), sloppy.toast);
    eq("combo keeps going", sloppy.combo, 2);

    /* ---------------- overshoot, then Check says over ---------------- */
    const over = await J(api, `
      window.REGISTER.deal({due: 25, total: 475, bill: 500, patience: 999});
      document.querySelector('.btn[data-d="100"]').click();
      const s1 = window.REGISTER.state();
      document.getElementById('btnCheck').click();
      return {served: s1.served, total: s1.trayTotal, toast: document.getElementById('toast').textContent};
    `);
    eq("overshooting does not serve the ticket", over.served, 2);
    eq("the tray holds the overshoot", over.total, 100);
    check("check says over by 75c", /Over by \$0\.75/.test(over.toast), over.toast);

    /* ---------------- removing the overshoot completes it ---------------- */
    const fixed = await J(api, `
      document.querySelector('#tray .tchip').click();      // remove the $1 -> empty
      document.querySelector('.btn[data-d="25"]').click();  // 25c = exact
      const s = window.REGISTER.state();
      return {served: s.served, tray: s.tray.length};
    `);
    eq("clearing the overshoot and hitting par completes the ticket", fixed.served, 3);
    eq("tray is clean again", fixed.tray, 0);

    /* ---------------- multiplier climbs with the combo ---------------- */
    const mult = await J(api, `
      window.REGISTER.deal({due: 100, total: 400, bill: 500, patience: 999});
      const s0 = window.REGISTER.state();
      document.querySelector('.btn[data-d="100"]').click();
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {comboBefore: s0.combo, combo: s.combo, mult: s.mult, comboDom: d.combo, tips: s.tips, tipsBefore: s0.tips,
              want: s0.tips + window.REGISTER.Core.tipFor(true, s0.combo)};
    `);
    eq("the combo was 3 before this till", mult.comboBefore, 3);
    eq("after four serves the combo reads 4", mult.combo, 4);
    eq("the multiplier steps up at 3 (combo 3 -> x2)", mult.mult, 2);
    check("the HUD shows x2", /2/.test(mult.comboDom), mult.comboDom);
    eq("a perfect till at x2 pays the core's tip", mult.tips, mult.want);

    /* ---------------- a customer walks out ---------------- */
    const walk = await J(api, `
      window.REGISTER.deal({due: 500, total: 500, bill: 1000, patience: 0.05});
      window.REGISTER.tick(0.2);
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {hearts: s.hearts, combo: s.combo, heartsDom: d.hearts, toast: d.toast,
              phase: s.phase, tickets: s.tickets.length,
              p0: s.tickets[0].patience, p0max: s.tickets[0].patienceMax};
    `);
    eq("a walkout costs one heart", walk.hearts, 2);
    eq("a walkout resets the combo", walk.combo, 0);
    eq("the HUD shows two hearts", walk.heartsDom, 2);
    check("the toast names the walkout", /walked out/.test(walk.toast), walk.toast);
    eq("queue refills to two", walk.tickets, 2);
    check("the next customer has a fresh patience window", walk.p0 > 0.99, String(walk.p0));

    /* ---------------- two more walkouts end the shift ---------------- */
    const fired = await J(api, `
      window.REGISTER.deal({due: 500, total: 500, bill: 1000, patience: 0.05});
      window.REGISTER.tick(0.2);
      const s1 = window.REGISTER.state();
      window.REGISTER.deal({due: 500, total: 500, bill: 1000, patience: 0.05});
      window.REGISTER.tick(0.2);
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {heartsBefore: s1.hearts, phase: s.phase, reason: s.reason, overHidden: d.overHidden,
              expectedStars: window.REGISTER.Core.starsFor(s.tips),
              title: d.overTitle, stars: d.ovStars, tips: d.ovTips, served: d.ovServed,
              stateTips: s.tips, stateServed: s.served, best: document.getElementById('ovBest').textContent};
    `);
    eq("third walkout ends the shift", fired.phase, "over");
    eq("the reason is hearts", fired.reason, "hearts");
    eq("result overlay appears", fired.overHidden, false);
    check("the result title reacts to a fired shift", /fired|over/i.test(fired.title), fired.title);
    eq("result tips match the core", fired.tips, "$" + (fired.stateTips / 100).toFixed(2));
    eq("result served matches the core", fired.served, String(fired.stateServed));
    eq("result stars match the core's rating", fired.stars, fired.expectedStars);

    /* ---------------- best score persists ---------------- */
    const stored = await J(api, `
      let raw = null; try { raw = localStorage.getItem('kkr.best.v1'); } catch (e) {}
      return {raw};
    `);
    check("the best shift is written to localStorage", !!stored.raw && JSON.parse(stored.raw).tips > 0, String(stored.raw));

    /* ---------------- reload: the best line shows on the menu ---------------- */
    await api.reload(1400);
    const afterReload = await J(api, `
      return {menuHidden: document.getElementById('menu').hidden,
              best: document.getElementById('menuBest').textContent,
              hook: typeof window.REGISTER};
    `);
    eq("reload lands on the menu", afterReload.menuHidden, false);
    check("the menu shows the stored best shift", /Best shift: \$\d+\.\d\d/.test(afterReload.best) && /served/.test(afterReload.best), afterReload.best);
    eq("hook is back after reload", afterReload.hook, "object");
    check("no console errors after reload", api.errors.length === 0, api.errors.join(" | "));

    /* ---------------- restart from the result screen ---------------- */
    const again = await J(api, `
      window.REGISTER.start({mode: 'rush', seed: 5});
      window.REGISTER.pause();
      for (let i = 0; i < 3; i++) { window.REGISTER.deal({due: 100, total: 400, bill: 500, patience: 0.01}); window.REGISTER.tick(0.1); }
      const over = window.REGISTER.state();
      document.getElementById('btnAgain').click();
      window.REGISTER.pause();
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {overPhase: over.phase, phase: s.phase, tips: s.tips, served: s.served, hearts: s.hearts,
              time: s.time, overHidden: d.overHidden, menuHidden: d.menuHidden};
    `);
    eq("result screen reached", again.overPhase, "over");
    eq("Clock in again starts a fresh run", again.phase, "playing");
    eq("fresh run resets tips", again.tips, 0);
    eq("fresh run resets served", again.served, 0);
    eq("fresh run restores three hearts", again.hearts, 3);
    check("fresh run restores the clock", again.time > 85, String(again.time));
    eq("result overlay is dismissed", again.overHidden, true);
    eq("menu stays hidden", again.menuHidden, true);

    /* ---------------- Bubble Bass arrives on the 7th customer ---------------- */
    const boss = await J(api, `
      window.REGISTER.start({mode: 'rush', seed: 21});
      window.REGISTER.pause();
      let guard = 0;
      while (guard++ < 40) {
        const s = window.REGISTER.state();
        if (s.tickets[0].boss) break;
        const map = { '$10': 1000, '$5': 500, '$1': 100, '25\u00a2': 25, '10\u00a2': 10, '5\u00a2': 5, '1\u00a2': 1 };
        for (const c of s.tickets[0].par) {
          const n = parseInt(c, 10), sym = c.split('x')[1];
          for (let k = 0; k < n; k++) document.querySelector('.btn[data-d="' + map[sym] + '"]').click();
        }
        window.REGISTER.tick(0.05);
      }
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {boss: s.tickets[0].boss, name: s.tickets[0].name, bill: s.tickets[0].bill,
              due: s.tickets[0].due, dueVal: d.dueVal, rows: d.itemRows, par: s.tickets[0].parCount,
              served: s.served, guard};
    `);
    eq("Bubble Bass becomes the active customer", boss.boss, true);
    eq("the boss is Bubble Bass", boss.name, "Bubble Bass");
    eq("the boss pays with $50", boss.bill, 5000);
    eq("the boss ticket renders its six items", boss.rows, 6);
    eq("the boss ticket shows its own due", boss.dueVal, "$" + (boss.due / 100).toFixed(2));
    check("the boss order is a long build", boss.par >= 6, String(boss.par));

    const bossPaid = await J(api, `
      const s0 = window.REGISTER.state();
      const symMap = { '$10': 1000, '$5': 500, '$1': 100, '25\u00a2': 25, '10\u00a2': 10, '5\u00a2': 5, '1\u00a2': 1 };
      for (const c of s0.tickets[0].par) {
        const n = parseInt(c, 10), sym = c.split('x')[1];
        for (let k = 0; k < n; k++) document.querySelector('.btn[data-d="' + symMap[sym] + '"]').click();
      }
      const s = window.REGISTER.state(), d = window.REGISTER.dom();
      return {servedBefore: s0.served, served: s.served, tipsDelta: s.tips - s0.tips, toast: d.toast, perfectBefore: s0.perfect, perfect: s.perfect};
    `);
    eq("the boss ticket can be paid through the buttons", bossPaid.served, bossPaid.servedBefore + 1);
    check("the boss tip is fat", bossPaid.tipsDelta >= 100, "+" + bossPaid.tipsDelta);
    check("the boss toast names a perfect till", /Perfect till/.test(bossPaid.toast), bossPaid.toast);

    /* ---------------- hidden change due: the ticket shows a "?" ---------------- */
    const secret = await J(api, `
      window.REGISTER.start({mode: 'rush', seed: 9, showDue: false});
      window.REGISTER.pause();
      const d = window.REGISTER.dom();
      const box = document.querySelector('#ticket .due');
      return {dueVal: d.dueVal, secretClass: box.classList.contains('secret'),
              stateShow: window.REGISTER.state().showDue};
    `);
    eq("with 'Show change due' off the ticket prints ?", secret.dueVal, "?");
    eq("the due box takes its secret styling", secret.secretClass, true);
    eq("showDue is false in state", secret.stateShow, false);

    /* ---------------- practice mode: no clock, no patience drain, due always shown ---------------- */
    const practice = await J(api, `
      window.REGISTER.start({mode: 'practice', seed: 3, showDue: false});
      window.REGISTER.pause();
      const p0 = window.REGISTER.state().tickets[0].patience;
      const s = window.REGISTER.tick(500);
      const d = window.REGISTER.dom();
      return {phase: s.phase, time: s.time, patience0: p0, patience: s.tickets[0].patience,
              clock: d.clock, hearts: d.hearts, dueVal: d.dueVal, mode: s.mode};
    `);
    eq("practice mode never ends on the clock", practice.phase, "playing");
    eq("practice mode does not drain patience", practice.patience, practice.patience0);
    eq("practice clock shows the infinity glyph", practice.clock, "\u221E");
    eq("practice shows the change due even with showDue off", practice.dueVal === "?", false);
    eq("practice mode is flagged", practice.mode, "practice");

    /* ---------------- keyboard ---------------- */
    const keys = await J(api, `
      window.REGISTER.start({mode: 'rush', seed: 4});
      window.REGISTER.pause();
      window.REGISTER.deal({due: 400, total: 100, bill: 500, patience: 999});
      const fire = (k) => document.dispatchEvent(new KeyboardEvent('keydown', {key: k, bubbles: true}));
      fire('4'); fire('4'); fire('7');
      const a = window.REGISTER.state();
      fire('Backspace');
      const b = window.REGISTER.state();
      fire('c');
      const c = window.REGISTER.state();
      return {afterKeys: a.tray.join(','), afterBack: b.tray.join(','), afterC: c.tray.length};
    `);
    eq("keys 4,4,7 add 25c, 25c, 1c", keys.afterKeys, "25,25,1");
    eq("Backspace removes the last coin", keys.afterBack, "25,25");
    eq("C clears the tray", keys.afterC, 0);

    /* ---------------- mute + audio voice counter ---------------- */
    const audioCheck = await J(api, `
      const before = window.REGISTER.audio();
      document.getElementById('btnMute').click();
      const muted = window.REGISTER.audio();
      document.getElementById('btnMute').click();
      const unmuted = window.REGISTER.audio();
      const p0 = window.REGISTER.audio().plays;
      document.querySelector('.btn[data-d="25"]').click();
      document.querySelector('.btn[data-d="25"]').click();
      const p1 = window.REGISTER.audio().plays;
      return {ready: before.ready, state: before.state, playsBefore: before.plays,
              mutedMuted: muted.muted, mutedMuted2: unmuted.muted, p0, p1};
    `);
    eq("audio context is ready", audioCheck.ready, true);
    eq("mute button flips muted on", audioCheck.mutedMuted, true);
    eq("mute button flips muted off", audioCheck.mutedMuted2, false);
    check("unmuted coin taps schedule voices", audioCheck.p1 > audioCheck.p0, audioCheck.p0 + " -> " + audioCheck.p1);

    /* ---------------- responsive: 1280 / 768 / 390 / 320 ---------------- */
    await J(api, `
      window.REGISTER.start({mode: 'rush', seed: 8});
      window.REGISTER.pause();
      window.REGISTER.deal({due: 126, total: 374, bill: 500, patience: 999});
      document.querySelector('.btn[data-d="100"]').click();
      document.querySelector('.btn[data-d="25"]').click();
    `);
    const widths = [1280, 768, 390, 320];
    for (const w of widths) {
      await api.send("Emulation.setDeviceMetricsOverride", { width: w, height: w > 500 ? 900 : 780, deviceScaleFactor: 1, mobile: false });
      await sleep(220);
      const m = await J(api, `
        const iw = window.innerWidth;
        const bad = [];
        document.querySelectorAll('#app *').forEach(el => {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          if (r.right > iw + 1 || r.left < -1) bad.push((el.id || el.className || el.tagName) + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
        });
        const minBtn = Math.min(...[...document.querySelectorAll('.btn')].map(b => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)));
        const billH = Math.min(...[...document.querySelectorAll('.billbtn')].map(b => b.getBoundingClientRect().height));
        const appW = document.getElementById('app').getBoundingClientRect().width;
        return {iw, bad, minBtn, billH, appW, sw: document.documentElement.scrollWidth};
      `);
      eq("viewport " + w + "px really is " + w + "px", m.iw, w);
      check("nothing overflows horizontally at " + w + "px", m.bad.length === 0, m.bad.join(" | "));
      check("touch targets are at least 40px at " + w + "px", m.minBtn >= 40, m.minBtn.toFixed(1) + "px");
      check("bill buttons are at least 44px tall at " + w + "px", m.billH >= 44, m.billH.toFixed(1) + "px");
      check("no page-level horizontal scroll at " + w + "px", m.sw <= w + 1, m.sw + " vs " + w);
    }

    /* ---------------- screenshots for the human eye ---------------- */
    await api.send("Emulation.setDeviceMetricsOverride", { width: 430, height: 900, deviceScaleFactor: 2, mobile: false });
    await sleep(250);
    await api.screenshot(path.join(SHOTS, "phone.png"), { fullPage: true });
    await api.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    await api.screenshot(path.join(SHOTS, "desktop.png"), { fullPage: true });
    console.log("     screenshots written to screenshots/phone.png and screenshots/desktop.png");

    /* ---------------- console hygiene ---------------- */
    check("zero console errors across the whole session", api.errors.length === 0, api.errors.join(" | "));
  });

  console.log("\n" + pass + " passed, " + fail + " failed");
  if (fail) { console.log("failures:"); failures.forEach((f) => console.log("  - " + f)); process.exit(1); }
})().catch((e) => { console.error("GATE ERROR: " + e.message); process.exit(1); });

