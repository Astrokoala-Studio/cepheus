import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handleReturn } from "./refund.mjs";

const root = import.meta.dirname;
const query = { from: "objects", select: ["$id", "$type", "触发节点", "事件"] };
const snapshot = JSON.parse(execFileSync("cepheus", [
  "query", "--root", root, "--query", JSON.stringify(query), "--require-fresh", "--json",
], { encoding: "utf8" }));
if (snapshot.truncated) throw Error("The fixture query was truncated.");
const gate = snapshot.rows.find(([id, type]) => id === "退款条件" && type === "规则")?.[2]?.$ref;
const cases = snapshot.rows.filter(([, type]) => type === "回归用例");
if (!gate || !cases.length) throw Error("Missing refund rule or regression cases.");

const observations = [];
let failed = 0;
for (const [id, , , inputs] of cases) {
  const events = inputs.map(input => input.$ref);
  if (events.some(event => !event)) throw Error(`Invalid event in ${id}`);
  const expected = events.includes(gate) ? 1 : 0;
  let actual = 0;
  handleReturn(events, () => { actual++; });
  const passed = actual === expected;
  if (!passed) failed++;
  observations.push(`回归用例 ${id}\n  期望笔数: ${expected}\n  实退笔数: ${actual}`);
  console.log(`${passed ? "PASS" : "FAIL"} ${id}  expected ${expected}, got ${actual}`);
}

// Publish all observations together so the watcher's next revision contains a complete run.
const temp = join(root, `.refund-tests-${randomUUID()}.tmp`);
try {
  writeFileSync(temp, observations.join("\n\n") + "\n", "utf8");
  renameSync(temp, join(root, "运行结果.cep"));
} finally {
  rmSync(temp, { force: true });
}
process.exitCode = failed ? 1 : 0;
