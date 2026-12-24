import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { accountTokens, simulateDynamicMultiRequestJS, solveModeAJS } from "../src/utils/clientSim.js";

const goldenPath = path.resolve("..", "tests", "golden", "vectors.json");
const golden = JSON.parse(fs.readFileSync(goldenPath, "utf-8"));

for (const c of golden.mode_a) {
  const res = solveModeAJS(c.jobs);
  assert.equal(res.status, c.expected_status, `Mode A status mismatch on ${c.name}`);
  assert.equal(res.c_min_aes, c.expected_c_min_aes, `Mode A c_min mismatch on ${c.name}`);
}

for (const p of golden.provider_accounting) {
  const got = accountTokens(p.request, p.profile_id);
  assert.equal(got, p.expected_tokens, `Accounting mismatch on ${p.name}`);
}

const cx = golden.multi_request_counterexample;
const r80 = simulateDynamicMultiRequestJS(cx.jobs, cx.aes_count, cx.provider_profile, 80, cx.fixed_rpm, cx.window_ms);
const r90 = simulateDynamicMultiRequestJS(cx.jobs, cx.aes_count, cx.provider_profile, 90, cx.fixed_rpm, cx.window_ms);
assert.equal(r80.feasible, cx.expected_q80.feasible);
assert.deepEqual(r80.job_finishes, cx.expected_q80.job_finishes);
assert.equal(r90.feasible, cx.expected_q90.feasible);
assert.deepEqual(r90.job_finishes, cx.expected_q90.job_finishes);

console.log("GOLDEN PARITY PASSED: Mode A, provider accounting, and Q=80/Q=90 multi-request counterexample match Python!");
