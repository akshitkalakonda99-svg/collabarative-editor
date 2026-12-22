/**
 * How fast is our RGA, and how much memory does it use per character?
 * Run: npm run bench:crdt -w @collab/server
 *
 * Numbers depend on the machine; run it yourself before quoting them.
 */
import { RGA } from "@collab/crdt";

function heapMB(): number {
  global.gc?.();
  return process.memoryUsage().heapUsed / 1024 / 1024;
}

function bench(label: string, n: number, pick: (len: number, i: number) => number) {
  const before = heapMB();
  const doc = new RGA("bench");
  const t0 = performance.now();
  for (let i = 0; i < n; i++) doc.insert(pick(i, i), "x"); // i = current length
  const ms = performance.now() - t0;
  const after = heapMB();
  console.log(
    `${label.padEnd(28)} n=${String(n).padStart(6)}  total ${ms.toFixed(0).padStart(6)} ms  ` +
      `per op ${((ms / n) * 1000).toFixed(1).padStart(7)} µs  ` +
      `memory ~${(((after - before) * 1024 * 1024) / n).toFixed(0)} bytes/char`,
  );
  return doc;
}

// Typing at the end, like writing a document.
for (const n of [1_000, 10_000, 50_000, 200_000]) bench("append (typing at end)", n, (len) => len);

// Typing at random places.
let seed = 1;
const rand = (m: number) => ((seed = (seed * 16807) % 2147483647), seed % (m + 1));
for (const n of [1_000, 10_000, 50_000]) bench("insert at random positions", n, (len) => rand(len));

// Typing in bursts near one spot, then jumping elsewhere (realistic editing).
let cursor = 0;
for (const n of [10_000, 50_000, 200_000]) {
  cursor = 0;
  bench("typing in bursts", n, (len, i) => (i % 40 === 0 ? (cursor = rand(len)) : ++cursor > len ? (cursor = len) : cursor));
}

// Merging a remote snapshot (what a client does on first load).
for (const n of [10_000, 50_000, 200_000]) {
  const src = new RGA("src");
  for (let i = 0; i < n; i++) src.insert(i, "x");
  const ops = src.toOps();
  const t0 = performance.now();
  RGA.fromOps(ops, "dst");
  console.log(`${"load snapshot".padEnd(28)} n=${String(n).padStart(6)}  total ${(performance.now() - t0).toFixed(0).padStart(6)} ms`);
  console.log(`${"snapshot JSON size".padEnd(28)} n=${String(n).padStart(6)}  ${(JSON.stringify(ops).length / 1024).toFixed(0)} KB (${(JSON.stringify(ops).length / n).toFixed(0)} bytes/char)`);
}
