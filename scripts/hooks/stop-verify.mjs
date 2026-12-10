// Claude Code Stop hook.
//
// Before the agent is allowed to finish a turn, this checks whether the engine,
// the page or the Kane tests changed since the last full verification. If they
// did, it runs both layers (bash scripts/verify.sh), which replays every saved
// Kane test in a real browser.
//
//   both layers pass   -> the agent may stop
//   a test fails       -> exit 2: the failing Kane tests and Kane's own
//                         explanation go back to the agent, which keeps working
//   Kane did not start -> the agent may stop, with a warning (sign-in expired,
//                         browser could not launch): not something code fixes
//
// If the same failing state is seen twice with no change in between, the agent
// is let through with a warning rather than held in a loop.
//
// A verification run by hand records its own pass (verified-state.mjs), so
// the hook does not replay the whole Kane suite again on unchanged files.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { digest as fingerprint, readState, saveState } from "./verified-state.mjs";

const root = resolve(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
const digest = fingerprint(root);
const state = readState(root);
const say = (systemMessage) => console.log(JSON.stringify({ systemMessage }));

if (state.passed === digest) process.exit(0); // nothing changed since the last pass
if (state.failed === digest) {
  say("Verification is still failing and nothing has changed since it last ran. Run `bash scripts/verify.sh` to see why.");
  process.exit(0);
}

const r = spawnSync("bash", ["scripts/verify.sh"], { cwd: root, encoding: "utf8", timeout: 28 * 60 * 1000 });
const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
const save = (next) => saveState(root, next);

if (r.status === 0) {
  save({ passed: digest, failed: null });
  say(out.split(/\r?\n/).find((l) => l.startsWith("BOTH LAYERS PASSED")) ?? "Both layers passed.");
  process.exit(0);
}
if (r.status === 1) {
  save({ failed: digest });
  const lines = out.split(/\r?\n/).filter((l) => !/^\s+pass {2}/.test(l) && l.trim() !== "");
  process.stderr.write(
    `VERIFICATION FAILED. Fix the code (never the answer keys or the Kane tests), then finish again.\n${lines.slice(-45).join("\n")}\n`,
  );
  process.exit(2);
}
if (r.status === 3) {
  say("A verification is already running, so this one was skipped. The agent's turn ends without a fresh result.");
  process.exit(0);
}
say(`Verification could not run (exit ${r.status ?? "timeout"}):${out.split(/\r?\n/).filter(Boolean).slice(-2).join(" | ")}`);
process.exit(0);
