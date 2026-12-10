// What the Stop hook (stop-verify.mjs) knows about the last full verification:
// a fingerprint of the engine, the page and the Kane tests, and whether
// scripts/verify.sh passed or failed on exactly those files.
//
// Both the hook and verify.sh use this file, so they agree on the fingerprint.
// verify.sh records a pass only when both layers passed and the files did not
// change while it ran; the hook then has nothing left to verify and does not
// replay the whole Kane suite a second time.
//
//   node scripts/hooks/verified-state.mjs digest              prints the fingerprint
//   node scripts/hooks/verified-state.mjs record-pass <digest>  records a pass
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function stateFile(root) {
  return join(root, ".kane-logs", "verified.json");
}

/** The fingerprint of every file whose change calls for a new verification. */
export function digest(root) {
  const files = (dir, keep) => {
    const abs = join(root, dir);
    if (!existsSync(abs)) return [];
    return readdirSync(abs).flatMap((name) => {
      const rel = `${dir}/${name}`;
      if (statSync(join(root, rel)).isDirectory()) return files(rel, keep);
      return keep(rel) ? [rel] : [];
    });
  };
  const tracked = [
    ...files("src", () => true),
    // web/src/engine-wasm/ is built from src/ by verify.sh itself.
    ...files("web/src", (f) => !f.startsWith("web/src/engine-wasm/")),
    ...files("vendor", (f) => /\.(rs|toml)$/.test(f)),
    ...files("tests/kane", (f) => /^tests\/kane\/[^/]+_test\.md$/.test(f)),
    ...["web/index.html", "Cargo.toml", "tests/fixtures_test.rs", "tests/extraction_test.rs", "tests/documents_test.rs", "tests/pdf_test.rs"].filter((f) => existsSync(join(root, f))),
  ].sort();
  const hash = createHash("sha256");
  for (const f of tracked) hash.update(f).update(readFileSync(join(root, f)));
  return hash.digest("hex");
}

export function readState(root) {
  try {
    return JSON.parse(readFileSync(stateFile(root), "utf8"));
  } catch {
    return {}; // first run
  }
}

export function saveState(root, next) {
  mkdirSync(join(root, ".kane-logs"), { recursive: true });
  writeFileSync(stateFile(root), JSON.stringify({ ...readState(root), ...next, at: new Date().toISOString() }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const [command, started] = process.argv.slice(2);
  if (command === "digest") {
    console.log(digest(root));
  } else if (command === "record-pass") {
    // A pass counts only for the files it ran on.
    if (started && started === digest(root)) {
      saveState(root, { passed: started, failed: null });
      console.log("  recorded for the Stop hook: these files passed");
    } else {
      console.log("  files changed while verifying: the pass is not recorded");
    }
  } else {
    console.error("usage: verified-state.mjs digest | record-pass <digest>");
    process.exit(64);
  }
}
