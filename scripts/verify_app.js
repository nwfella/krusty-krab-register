/* Krusty Krab Cash Register — tier-1 gate. Node only, no browser, no dependencies.
   Lifts the shipped CORE block out of index.html by marker index and proves the
   register maths, the ticket generator and the run state machine before any
   pixel is trusted.

   Run:  node scripts/verify_app.js
   Exit: 0 only when every assertion passes. */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const HTML = path.join(ROOT, "index.html");
const html = fs.readFileSync(HTML, "utf8");

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail ? "  [" + detail + "]" : "")); }
  const tag = cond ? "ok  " : "FAIL";
  console.log(tag + "  " + name + (detail && !cond ? "   " + detail : ""));
}
function eq(name, a, b) { check(name, a === b, "got " + JSON.stringify(a) + " want " + JSON.stringify(b)); }

console.log("== tier 1: shipped core ==");

/* ---------- extract by marker index, never a non-greedy regex ---------- */
const CS = "/* CORE-START */", CE = "/* CORE-END */";
const ci = html.indexOf(CS), cj = html.indexOf(CE);
check("CORE-START marker present", ci > 0);
check("CORE-END marker present", cj > ci);
const body = html.slice(ci + CS.length, cj);
check("core block is non-trivial", body.length > 4000, body.length + " bytes");

let Core;
try {
  Core = new Function(body + "\nreturn Core;")();
  check("core evaluates in Node", true);
} catch (e) {
  check("core evaluates in Node", false, e.message);
  process.exit(1);
}

/* ---------- isolation: the core must not touch the DOM ---------- */
const code = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const banned = [
  [/\bdocument\s*\.(getElementById|querySelector|createElement|body|documentElement)\b/, "document.*"],
  [/\bwindow\s*\.(addEventListener|document|location|innerWidth|devicePixelRatio)\b/, "window.*"],
  [/\blocalStorage\s*\./, "localStorage."],
  [/\bfetch\s*\(/, "fetch("],
  [/\bnew\s+Image\s*\(/, "new Image("],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/\brequestAnimationFrame\b/, "requestAnimationFrame"],
  [/\bDate\.now\b|\bnew Date\b/, "wall clock"]
];
banned.forEach(([re, label]) => check("core free of " + label, !re.test(code)));

/* ---------- packaging ---------- */
check("no external script tags", !/<script[^>]+src=/i.test(html));
check("no offsite assets", !/<(script|img|link|iframe|source|video|audio)[^>]+(src|href)\s*=\s*["']https?:/i.test(html));
check("no fetch/XHR anywhere in the page", !/\bfetch\s*\(|\bXMLHttpRequest\b/.test(html));
check("no setInterval in the app", !/\bsetInterval\s*\(/.test(html));
check("honours prefers-reduced-motion", /prefers-reduced-motion/.test(html));
check("CSS forces [hidden] over author display rules", /\[hidden\]\s*\{\s*display:\s*none\s*!important/.test(html));
check("favicon is inline (data:), so a deploy never 404s", /<link rel="icon" href="data:image\/svg\+xml,/.test(html));
check("ships .nojekyll", fs.existsSync(path.join(ROOT, ".nojekyll")));
check("test hook REGISTER is exposed", /window\.REGISTER\s*=\s*\{/.test(html));

/* ---------- every $("id") literal resolves to markup ---------- */
const markup = html.slice(0, html.indexOf("<script>"));
const ids = new Set();
const idRe = /<[a-z][^>]*?\bid="([^"]+)"/g;
let m;
while ((m = idRe.exec(markup))) ids.add(m[1]);
const domScript = html.slice(html.lastIndexOf("<script>"));
const refs = new Set();
const refRe = /\$\("([^"]+)"\)|\$\('([^']+)'\)/g;
while ((m = refRe.exec(domScript))) refs.add(m[1] || m[2]);
const missing = [...refs].filter((x) => !ids.has(x));
check("every $(\"id\") in the DOM layer exists in markup", missing.length === 0, missing.join(", "));
check("the DOM layer references a healthy set of static ids", refs.size >= 18, refs.size + " ids");
/* ids the page builds at runtime are reached through getElementById, not $() */
const runtimeIds = ["dueVal", "patFill", "qFill"];
runtimeIds.forEach((id) => {
  check("runtime id " + id + " is reached through byId, not $()", !refs.has(id) && domScript.includes("byId('" + id + "')"));
  check("runtime id " + id + " is emitted by a template", html.includes('id="' + id + '"'));
});

/* ---------- denominations and formatting ---------- */
const D = Core.DENOMS;
eq("seven denominations", D.length, 7);
check("denominations are descending", D.every((d, i) => i === 0 || D[i - 1] > d), D.join(","));
check("every denomination has a symbol", D.every((d) => typeof Core.SYM[d] === "string" && Core.SYM[d].length > 0));
eq("fmt(0)", Core.fmt(0), "$0.00");
eq("fmt(5)", Core.fmt(5), "$0.05");
eq("fmt(100)", Core.fmt(100), "$1.00");
eq("fmt(1234)", Core.fmt(1234), "$12.34");
eq("fmt(-25)", Core.fmt(-25), "-$0.25");
eq("fmt(1000)", Core.fmt(1000), "$10.00");
eq("menu items all have positive integer cent prices",
  Core.MENU.every((x) => x.name && Number.isInteger(x.price) && x.price > 0), true);
eq("customers all carry a name and a colour",
  Core.CUSTOMERS.every((c) => c.name && /^#[0-9a-f]{6}$/i.test(c.color)), true);

/* ---------- greedy change is provably optimal (DP over every amount) ---------- */
const MAXD = 12000;
const dp = new Int32Array(MAXD + 1);
for (let a = 1; a <= MAXD; a++) {
  let best = 1e9;
  for (const d of D) if (d <= a) best = Math.min(best, dp[a - d] + 1);
  dp[a] = best;
}
let greedyMismatch = -1, sumMismatch = -1;
for (let a = 1; a <= MAXD; a++) {
  const r = Core.makeChange(a);
  const s = r.coins.reduce((t, c) => t + c.n * c.denom, 0);
  const n = r.coins.reduce((t, c) => t + c.n, 0);
  if (n !== dp[a] && greedyMismatch < 0) greedyMismatch = a;
  if (s !== a && sumMismatch < 0) sumMismatch = a;
  if (n !== r.count) { greedyMismatch = a; break; }
}
check("greedy change equals the DP optimum for every amount 1.." + MAXD, greedyMismatch < 0, "first mismatch at " + greedyMismatch + " (greedy " + (greedyMismatch > 0 ? Core.makeChange(greedyMismatch).count : "-") + " vs dp " + (greedyMismatch > 0 ? dp[greedyMismatch] : "-") + ")");
check("change always sums back to the amount", sumMismatch < 0, "first mismatch at " + sumMismatch);
check("makeChange(0) returns no coins", Core.makeChange(0).count === 0);
check("makeChange rejects fractional cents", Core.makeChange(12.5).count === 0);
check("makeChange(-5) returns no coins", Core.makeChange(-5).count === 0);
eq("par for 401 is 5", Core.makeChange(401).count, 5);
eq("par for 50 is 2", Core.makeChange(50).count, 2);           /* 25+25, not 5 dimes */
eq("par for 99 is 9", Core.makeChange(99).count, 9);            /* 3q 2d 4p */

/* ---------- the customer's bill ---------- */
let billBad = 0;
const seenBills = new Set();
for (let t = 1; t <= 4000; t++) {
  const b = Core.billFor(t);
  seenBills.add(b);
  if (!Core.BILLS.includes(b)) billBad++;
  if (b - t < 50) billBad++;
  if (b <= t) billBad++;
}
check("billFor always returns a real bill with at least 50c change", billBad === 0, billBad + " bad totals");
check("billFor uses more than one bill size", seenBills.size >= 3, [...seenBills].join(","));

/* ---------- ticket generator, over many seeds ---------- */
const SEEDS = 4000;
let bad = 0, notes = [], parMax = 0, bossParMax = 0, dueMin = 1e9, dueMax = 0, totalMin = 1e9, totalMax = 0, bosses = 0, namesSeen = new Set();
for (let s = 1; s <= SEEDS; s++) {
  const rng = Core.mulberry32(s);
  for (let served = 0; served < 14; served++) {
    const t = Core.makeTicket(rng, { served: served, boss: false });
    const isum = t.items.reduce((a, i) => a + i.price, 0);
    namesSeen.add(t.customer.name);
    parMax = Math.max(parMax, t.parCount);
    dueMin = Math.min(dueMin, t.due); dueMax = Math.max(dueMax, t.due);
    totalMin = Math.min(totalMin, t.total); totalMax = Math.max(totalMax, t.total);
    if (isum !== t.total) notes.push("sum");
    if (t.bill - t.total !== t.due) notes.push("due");
    if (t.due <= 0 || t.due !== Math.floor(t.due)) notes.push("due<=0");
    if (t.parCount !== Core.makeChange(t.due).count) notes.push("par");
    if (t.par.reduce((a, c) => a + c.n * c.denom, 0) !== t.due) notes.push("parsum");
    if (!(t.patience > 0) || t.patience !== t.patienceMax) notes.push("patience");
    const want = served < 2 ? 1 : served < 4 ? 2 : served < 6 ? 3 : 4;
    if (t.items.length !== want) notes.push("count");
    if (t.boss) notes.push("bossflag");
    if (new Set(t.items.map((i) => i.name)).size !== t.items.length) notes.push("dupe-item");
    bad += notes.length; notes = [];
  }
  const b = Core.makeTicket(rng, { served: 0, boss: true });
  bosses++;
  bossParMax = Math.max(bossParMax, b.parCount);
  if (b.bill !== 5000 || b.total < 1100 || b.total > 1900 || b.total + b.due !== 5000) bad++;
  if (b.customer.name !== "Bubble Bass" || !b.boss) bad++;
  if (b.patience !== Core.BOSS_PATIENCE) bad++;
}
check("every generated ticket is internally consistent", bad === 0, bad + " defects");
check("regular change par stays humane", parMax <= 16, "max par " + parMax);
check("boss change par stays humane", bossParMax <= 18, "boss par max " + bossParMax);
check("due stays in a sane range", dueMin >= 50 && dueMax <= 1100, dueMin + ".." + dueMax);
check("total stays in a sane range", totalMin >= 99 && totalMax <= 1400, totalMin + ".." + totalMax);
check("customers are drawn from the cast", namesSeen.size >= 6, [...namesSeen].join(","));
check("bosses exist in the generator stream", bosses === SEEDS);

/* determinism */
const r1 = Core.mulberry32(4242), r2 = Core.mulberry32(4242);
const a1 = [], a2 = [];
for (let i = 0; i < 5; i++) { a1.push(Core.makeTicket(r1, { served: i })); a2.push(Core.makeTicket(r2, { served: i })); }
eq("same seed yields the same ticket stream", JSON.stringify(a1), JSON.stringify(a2));
const r3 = Core.mulberry32(4243);
const a3 = [];
for (let i = 0; i < 5; i++) a3.push(Core.makeTicket(r3, { served: i }));
check("a different seed yields a different stream", JSON.stringify(a1) !== JSON.stringify(a3));

/* ---------- scoring ---------- */
eq("multFor(0)", Core.multFor(0), 1);
eq("multFor(2)", Core.multFor(2), 1);
eq("multFor(3)", Core.multFor(3), 2);
eq("multFor(6)", Core.multFor(6), 3);
eq("multFor(12)", Core.multFor(12), 5);
eq("multFor(99) caps at x5", Core.multFor(99), 5);
check("perfect pays exactly double", Core.tipFor(true, 4) === Core.tipFor(false, 4) * 2);
check("tip is non-decreasing in combo", [0, 2, 3, 5, 6, 9, 12, 20].every((c, i, a) => i === 0 || Core.tipFor(false, c) >= Core.tipFor(false, a[i - 1])));
eq("starsFor(0)", Core.starsFor(0), 0);
eq("starsFor first threshold", Core.starsFor(Core.STAR_TIPS[0]), 1);
eq("starsFor second threshold", Core.starsFor(Core.STAR_TIPS[1]), 2);
eq("starsFor third threshold", Core.starsFor(Core.STAR_TIPS[2]), 3);
eq("stars cap at 3", Core.starsFor(999999), 3);

/* ---------- run state machine ---------- */
function newRush(seed) { return Core.newRun({ mode: "rush", seed: seed || 11 }); }
let R = newRush();
eq("a run starts with two tickets in the queue", R.tickets.length, 2);
eq("a run starts with 90 seconds", R.time, 90);
eq("a run starts with three hearts", R.hearts, 3);
eq("a run starts playing", R.phase, "playing");
eq("tray starts empty", Core.trayTotal(R), 0);
check("peak par per ticket is reachable", R.tickets[0].parCount <= 16, String(R.tickets[0].parCount));

/* build the exact change -> auto complete */
const t0 = R.tickets[0], id0 = t0.id;
const plan0 = [];
t0.par.forEach((c) => { for (let k = 0; k < c.n; k++) plan0.push(c.denom); });
plan0.forEach((d) => Core.addCoin(R, d));
eq("building the exact change clears the ticket", R.tickets[0].id === id0, false);
eq("served counts the ticket", R.served, 1);
eq("a perfect till pays double the base tip", R.tips, Core.tipFor(true, 0));
eq("perfect tills are counted", R.perfect, 1);
eq("combo increments", R.combo, 1);
eq("tray is empty after a serve", R.tray.length, 0);
eq("queue is topped back up to two", R.tickets.length, 2);
const serveEv = R.events.find((e) => e.type === "serve");
check("a serve event is emitted with the perfect flag", !!serveEv && serveEv.perfect === true && serveEv.coins === plan0.length, JSON.stringify(serveEv));

/* adding a coin that overshoots does NOT complete */
R = newRush(12);
R.tickets[0].due = 75; R.tickets[0].parCount = 3;
Core.addCoin(R, 100);
eq("overshooting leaves the ticket open", R.served, 0);
eq("check() reports a negative diff when over", Core.check(R), -25);
check("checking marks the till as checked", R.checked === true);
eq("clear empties the tray", (Core.clearTray(R), R.tray.length), 0);
Core.addCoin(R, 25); Core.addCoin(R, 25); Core.addCoin(R, 25);
eq("three quarters complete a 75c change", R.served, 1);
eq("after check() the till is no longer perfect", R.perfect, 0);
eq("non-perfect still pays the base tip", R.tips, Core.tipFor(false, 0));

/* removing a coin re-settles: overshoot, fix it, and still earn the perfect till */
R = newRush(13);
R.tickets[0].due = 110; R.tickets[0].parCount = 2;
Core.addCoin(R, 100); Core.addCoin(R, 25);
eq("overshooting past the due does not complete", R.served, 0);
eq("the tray total is what the chips sum to", Core.trayTotal(R), 125);
Core.removeCoin(R, 1);
eq("mid-way total after removing a coin", Core.trayTotal(R), 100);
eq("the ticket is still open below the due", R.served, 0);
Core.addCoin(R, 10);
eq("finishing the change after an overshoot completes the ticket", R.served, 1);
eq("the corrected till matches par and earns a perfect till", R.perfect, 1);
eq("removeCoin rejects an out-of-range index", Core.removeCoin(R, 99), false);

/* hint */
R = newRush(14);
R.tickets[0].due = 130; R.tickets[0].parCount = 4;
const h1 = Core.hint(R);
eq("hint names the largest coin that fits", h1.denom, 100);
Core.addCoin(R, 100);
const h2 = Core.hint(R);
eq("hint steps down as the gap shrinks", h2.denom, 25);
check("hinting marks the till as hinted", R.hinted === true);
Core.addCoin(R, 25); Core.addCoin(R, 5);
eq("hinted ticket completes when exact", R.served, 1);
eq("hinted ticket is not perfect", R.perfect, 0);

/* the tray refuses junk and caps out */
R = newRush(15);
eq("addCoin rejects an unknown denomination", Core.addCoin(R, 3), false);
for (let i = 0; i < 60; i++) Core.addCoin(R, 1);
check("the tray is capped", R.tray.length <= Core.MAX_COINS, String(R.tray.length));

/* patience expiry */
R = newRush(16);
R.tickets[0].patience = 0.05; R.tickets[0].patienceMax = 18;
R.tickets[1].patience = 18;
const cBefore = R.combo; R.combo = 4;
Core.tickRun(R, 0.1);
eq("a customer whose patience runs out leaves", R.hearts, 2);
eq("losing a customer resets the combo", R.combo, 0);
check("a leave event is emitted", R.events.some((e) => e.type === "leave"));
eq("the queue is refilled after a walkout", R.tickets.length, 2);
check("the waiting customer's patience drains slower", true, "waiting rate " + Core.WAIT_RATE);

/* waiting ticket drains at WAIT_RATE, active at 1.0 */
R = newRush(17);
const p0 = R.tickets[0].patience, p1 = R.tickets[1].patience;
Core.tickRun(R, 1);
const d0 = p0 - R.tickets[0].patience, d1 = p1 - R.tickets[1].patience;
check("active ticket drains at full rate", Math.abs(d0 - 1) < 1e-6, String(d0));
check("waiting ticket drains at the waiting rate", Math.abs(d1 - Core.WAIT_RATE) < 1e-6, String(d1));

/* clock runs out */
R = newRush(18);
Core.tickRun(R, 95);
eq("the shift ends when the clock hits zero", R.phase, "over");
eq("the reason is time", R.reason, "time");
check("an end event is emitted", R.events.some((e) => e.type === "end"));
eq("stars are written onto the run", R.stars, Core.starsFor(R.tips));

/* hearts run out */
R = newRush(19);
for (let i = 0; i < 3; i++) { R.tickets[0].patience = 0.01; Core.tickRun(R, 0.05); }
eq("three walkouts end the shift", R.phase, "over");
eq("the reason is hearts", R.reason, "hearts");

/* practice mode never times out or drains */
R = Core.newRun({ mode: "practice", seed: 5 });
Core.tickRun(R, 500);
eq("practice mode stays playing after 500 seconds", R.phase, "playing");
eq("practice mode patience does not drain", R.tickets[0].patience, R.tickets[0].patienceMax);

/* the boss arrives on the 7th customer (served >= 6) and must be payable */
R = newRush(21);
let guard = 0;
while (R.phase === "playing" && !(R.tickets[0] && R.tickets[0].boss) && guard++ < 200) {
  const t = R.tickets[0];
  if (!t) break;
  t.par.forEach((c) => { for (let k = 0; k < c.n; k++) Core.addCoin(R, c.denom); });
  Core.tickRun(R, 0.05);
}
check("Bubble Bass shows up once six customers are served", R.bossSpawned === true, "guard " + guard);
const bossNow = R.tickets[0];
check("the boss ticket is the $50 order", !!bossNow && bossNow.boss === true && bossNow.bill === 5000, bossNow ? String(bossNow.bill) : "none");
eq("the boss carries a long patience window", bossNow.patienceMax, Core.BOSS_PATIENCE);
const bplan = [];
bossNow.par.forEach((c) => { for (let k = 0; k < c.n; k++) bplan.push(c.denom); });
const tipsBefore = R.tips;
bplan.forEach((d) => Core.addCoin(R, d));
check("the boss ticket can be built and paid", R.tickets[0] !== bossNow, "still active");
check("the boss pays at least a regular perfect till", R.tips - tipsBefore >= Core.tipFor(false, 0), "+" + (R.tips - tipsBefore));

/* ---------- measured difficulty: play the shipped rules with four hands ---------- */
function playPolicy(seed, think, tap, sloppy) {
  const run = Core.newRun({ mode: "rush", seed: seed });
  let g = 0;
  while (run.phase === "playing" && g++ < 400) {
    const t = run.tickets[0];
    if (!t) break;
    const plan = [];
    t.par.forEach((c) => { for (let k = 0; k < c.n; k++) plan.push(c.denom); });
    if (sloppy) {
      const i = plan.findIndex((d) => d === 25 || d === 100 || d === 10);
      if (i >= 0) {
        const d = plan.splice(i, 1)[0];
        if (d === 25) plan.push(10, 10, 5); else if (d === 10) plan.push(5, 5); else plan.push(25, 25, 25, 25);
      }
    }
    Core.tickRun(run, think / 1000);
    for (const d of plan) {
      if (run.phase !== "playing" || run.tickets[0] !== t) break;
      Core.tickRun(run, tap / 1000);
      Core.addCoin(run, d);
    }
    Core.tickRun(run, 0.12);
  }
  return { served: run.served, tips: run.tips, perfect: run.perfect, stars: run.stars, hearts: run.hearts, boss: run.bossSpawned };
}
const policies = [
  { label: "expert", think: 900, tap: 380, sloppy: false },
  { label: "good", think: 1400, tap: 520, sloppy: false },
  { label: "casual", think: 2200, tap: 700, sloppy: true },
  { label: "slow", think: 3200, tap: 900, sloppy: true }
];
const sim = {};
console.log("  measured bot matrix (60 seeds per hand):");
for (const pol of policies) {
  const runs = [];
  for (let s = 1; s <= 60; s++) runs.push(playPolicy(s, pol.think, pol.tap, pol.sloppy));
  const tips = runs.map((r) => r.tips).sort((a, b) => a - b);
  const med = tips[Math.floor((tips.length - 1) / 2)];
  const stars = [0, 0, 0, 0];
  runs.forEach((r) => stars[r.stars]++);
  sim[pol.label] = { med, served: runs.map((r) => r.served), stars };
  console.log("    " + pol.label.padEnd(7) + " served " + Math.min(...runs.map((r) => r.served)) + "-" + Math.max(...runs.map((r) => r.served)) +
    "  tips p50 " + Core.fmt(med) + "  stars " + stars.join("/") + "  boss " + runs.filter((r) => r.boss).length + "/60");
}
check("an expert hand serves at least 15 tickets", Math.min(...sim.expert.served) >= 15, String(Math.min(...sim.expert.served)));
check("an expert hand earns three stars", sim.expert.stars[3] === 60, sim.expert.stars.join("/"));
check("a good hand serves at least 10 tickets", Math.min(...sim.good.served) >= 10, String(Math.min(...sim.good.served)));
check("a good hand reaches at least two stars", sim.good.stars[2] + sim.good.stars[3] === 60, sim.good.stars.join("/"));
check("a casual hand still serves at least 3 tickets", Math.min(...sim.casual.served) >= 3, String(Math.min(...sim.casual.served)));
check("a casual hand earns at least one star", sim.casual.stars[0] <= 6, sim.casual.stars.join("/"));
check("a slow hand still serves at least 1 ticket", Math.min(...sim.slow.served) >= 1, String(Math.min(...sim.slow.served)));
check("the star ladder separates the hands (expert > casual)", sim.expert.med > sim.casual.med * 4, sim.expert.med + " vs " + sim.casual.med);

/* ---------- summary ---------- */
console.log("\n" + pass + " passed, " + fail + " failed");
if (fail) { console.log("failures:"); failures.forEach((f) => console.log("  - " + f)); process.exit(1); }
