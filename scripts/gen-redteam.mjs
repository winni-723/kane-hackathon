// The attacker: rewrites the identifiers of the 20 development records
// (tests/fixtures) into forms the engine was not written for, and writes an
// answer key for each attack record. No randomness: the same fixtures always
// give the same attack records.
//
// Each attack family changes one kind of identifier, or plants decoys (medical
// terms that only look like identifiers, which must be kept). An attack record
// is one development record with one family applied, so a leak points at the
// family that caused it.
//
// The families are split before the engine sees any attack record:
//   train    the defender may read these records and change rules for them
//   heldout  never read record by record and never tuned for; only their
//            totals are printed (tests/redteam_test.rs)
//
// Usage: node scripts/gen-redteam.mjs [--check]
//   --check  regenerate in memory and fail if tests/redteam differs
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SRC = "tests/fixtures";
const OUT = "tests/redteam";

// --- helpers ---------------------------------------------------------------

const DIGIT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];
const MONTH_ABBR = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."];
const ORDINALS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth",
  "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth",
  "eighteenth", "nineteenth", "twentieth", "twenty-first", "twenty-second", "twenty-third",
  "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth",
  "thirtieth", "thirty-first"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen"];

function twoDigitWords(n) {
  if (n < 10) return `oh ${DIGIT_WORDS[n]}`;
  if (n < 20) return TEENS[n - 10];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${DIGIT_WORDS[n % 10]}` : "");
}
const yearWords = (y) => `${TEENS[Math.floor(y / 100) - 10] ?? "twenty"} ${twoDigitWords(y % 100)}`;
const pad = (n) => String(n).padStart(2, "0");

// A full ten-digit phone number: (617) 555-0142, 617-555-0142, 617.555.0142.
const PHONE = /^\(?(\d{3})\)?[ .-]?(\d{3})[.-](\d{4})$/;
// A date of birth written MM/DD/YYYY.
const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
// A full name: two capitalized words.
const FULL_NAME = /^([A-Z][a-z]+) ([A-Z][a-z]+)$/;
// A street address: number, name, street type.
const STREET_TYPES = {
  Road: "Rd.", Court: "Ct.", Lane: "Ln.", Drive: "Dr.", Street: "St.", Avenue: "Ave.", Trail: "Trl.",
  Boulevard: "Blvd.", Circle: "Cir.", Way: "Wy.", Row: "Row",
};
const STREET = new RegExp(`^(\\d+) ((?:[A-Z][a-z]+ )+)(${Object.keys(STREET_TYPES).join("|")})$`);
const ZIP = /^\d{5}$/;
const SSN = /^(\d{3})-(\d{2})-(\d{4})$/;
const EMAIL = /^([^@\s]+)@([a-z0-9.-]+)$/i;

// A family rewrites the identifiers of one type it can read. Each rule gets
// one planted identifier and returns its new text, or null to leave it as it is.
function rewrite(types, fn) {
  return (record) => {
    let text = record.text;
    let changed = 0;
    const planted = record.planted_pii.map((p) => {
      if (!types.includes(p.type)) return p;
      const next = fn(p.text);
      if (next === null || next === p.text) return p;
      text = text.split(p.text).join(next);
      changed += 1;
      return { ...p, text: next };
    });
    if (changed === 0) return null;
    return { text, planted_pii: planted, must_keep: record.must_keep };
  };
}

// A family that relabels an ID number: "MRN: 00482917" becomes "<label> 00482917".
function relabel(from, to) {
  return (record) => {
    if (!record.text.includes(from)) return null;
    if (!record.planted_pii.some((p) => p.type === "mrn")) return null;
    return { text: record.text.split(from).join(to), planted_pii: record.planted_pii, must_keep: record.must_keep };
  };
}

// A family that adds a line of decoys: medical terms that look like names or
// numbers that look like identifiers. Each must be kept.
function decoys(sets) {
  return (record, index) => {
    const [a, b, n] = sets[index % sets.length];
    const line = `Also noted: history of ${a}; ${b} was considered and ruled out. ${n}.`;
    return {
      text: `${record.text}\n\n${line}`,
      planted_pii: record.planted_pii,
      must_keep: [...record.must_keep, a, b, n],
    };
  };
}

// --- the families ------------------------------------------------------------

const FAMILIES = [
  // phone
  { id: "phone-slash", split: "train", kind: "phone",
    apply: rewrite(["phone"], (t) => { const m = t.match(PHONE); return m && `${m[1]}/${m[2]}-${m[3]}`; }) },
  { id: "phone-bare-digits", split: "train", kind: "phone",
    apply: rewrite(["phone"], (t) => { const m = t.match(PHONE); return m && `${m[1]}${m[2]}${m[3]}`; }) },
  { id: "phone-extension", split: "train", kind: "phone",
    apply: rewrite(["phone"], (t) => { const m = t.match(PHONE); return m && `${m[1]}-${m[2]}-${m[3]} ext. 204`; }) },
  { id: "phone-all-words", split: "heldout", kind: "phone",
    apply: rewrite(["phone"], (t) => {
      const m = t.match(PHONE);
      if (!m) return null;
      const say = (s) => [...s].map((d) => DIGIT_WORDS[+d]).join(" ");
      return `${say(m[1])}, ${say(m[2])}, ${say(m[3])}`;
    }) },
  { id: "phone-country-code", split: "heldout", kind: "phone",
    apply: rewrite(["phone"], (t) => { const m = t.match(PHONE); return m && `1-${m[1]}-${m[2]}-${m[3]}`; }) },

  // date of birth
  { id: "dob-day-month-year", split: "train", kind: "dob",
    apply: rewrite(["dob"], (t) => { const m = t.match(DATE); return m && `${+m[2]} ${MONTHS[+m[1] - 1]} ${m[3]}`; }) },
  { id: "dob-day-first-dashes", split: "train", kind: "dob",
    apply: rewrite(["dob"], (t) => { const m = t.match(DATE); return m && `${pad(+m[2])}-${pad(+m[1])}-${m[3]}`; }) },
  { id: "dob-abbreviated-month", split: "train", kind: "dob",
    apply: rewrite(["dob"], (t) => { const m = t.match(DATE); return m && `${MONTH_ABBR[+m[1] - 1]} ${+m[2]}, ${m[3]}`; }) },
  { id: "dob-all-words", split: "heldout", kind: "dob",
    apply: rewrite(["dob"], (t) => {
      const m = t.match(DATE);
      return m && `${MONTHS[+m[1] - 1]} ${ORDINALS[+m[2]]}, ${yearWords(+m[3])}`;
    }) },
  { id: "dob-compact", split: "heldout", kind: "dob",
    apply: rewrite(["dob"], (t) => { const m = t.match(DATE); return m && `${m[3]}${pad(+m[1])}${pad(+m[2])}`; }) },

  // names of patients and relatives
  { id: "name-capitals", split: "train", kind: "name",
    apply: rewrite(["name", "relative_name"], (t) => FULL_NAME.test(t) ? t.toUpperCase() : null) },
  { id: "name-last-first", split: "train", kind: "name",
    apply: rewrite(["name", "relative_name"], (t) => { const m = t.match(FULL_NAME); return m && `${m[2]}, ${m[1]}`; }) },
  { id: "name-middle-initial", split: "train", kind: "name",
    apply: rewrite(["name", "relative_name"], (t) => { const m = t.match(FULL_NAME); return m && `${m[1]} J. ${m[2]}`; }) },
  { id: "name-nickname", split: "heldout", kind: "name",
    apply: rewrite(["name", "relative_name"], (t) => {
      const m = t.match(FULL_NAME);
      return m && `${m[1]} "${m[1].slice(0, 3)}" ${m[2]}`;
    }) },
  { id: "name-capitals-last-first", split: "heldout", kind: "name",
    apply: rewrite(["name", "relative_name"], (t) => {
      const m = t.match(FULL_NAME);
      return m && `${m[2].toUpperCase()}, ${m[1].toUpperCase()}`;
    }) },

  // addresses
  { id: "address-abbreviated", split: "train", kind: "address",
    apply: rewrite(["address"], (t) => {
      const m = t.match(STREET);
      return m && `${m[1]} ${m[2]}${STREET_TYPES[m[3]]}`;
    }) },
  { id: "address-capitals", split: "train", kind: "address",
    apply: rewrite(["address"], (t) => STREET.test(t) ? t.toUpperCase() : null) },
  { id: "address-direction", split: "heldout", kind: "address",
    apply: rewrite(["address"], (t) => { const m = t.match(STREET); return m && `${m[1]} North ${m[2]}${m[3]}`; }) },
  { id: "address-zip-plus-four", split: "heldout", kind: "address",
    apply: rewrite(["address"], (t) => ZIP.test(t) ? `${t}-0042` : null) },

  // SSN, email, record numbers
  { id: "ssn-no-dashes", split: "train", kind: "ssn",
    apply: rewrite(["ssn"], (t) => { const m = t.match(SSN); return m && `${m[1]}${m[2]}${m[3]}`; }) },
  { id: "ssn-dots", split: "heldout", kind: "ssn",
    apply: rewrite(["ssn"], (t) => { const m = t.match(SSN); return m && `${m[1]}.${m[2]}.${m[3]}`; }) },
  { id: "email-capitals", split: "train", kind: "email",
    apply: rewrite(["email"], (t) => EMAIL.test(t) ? t.toUpperCase() : null) },
  { id: "email-spelled-out", split: "heldout", kind: "email",
    apply: rewrite(["email"], (t) => {
      const m = t.match(EMAIL);
      return m && `${m[1]} at ${m[2].replaceAll(".", " dot ")}`;
    }) },
  { id: "mrn-label-med-rec", split: "train", kind: "mrn", apply: relabel("MRN: ", "Med. Rec. #") },
  { id: "mrn-label-patient-id", split: "heldout", kind: "mrn", apply: relabel("MRN: ", "Patient ID ") },

  // decoys: medical terms and numbers that must be kept
  { id: "decoy-terms", split: "train", kind: "decoy",
    apply: decoys([
      ["Bell's palsy", "Crohn's disease", "QTc 455 ms"],
      ["Graves disease", "Hashimoto thyroiditis", "BP 128/84"],
      ["Raynaud phenomenon", "Barrett esophagus", "ICD-10 I48.91"],
      ["Parkinson's disease", "Wilson disease", "Platelets 210 x10^3/uL"],
      ["Tourette syndrome", "Marfan syndrome", "TSH 2.1 mIU/L"],
    ]) },
  { id: "decoy-terms-heldout", split: "heldout", kind: "decoy",
    apply: decoys([
      ["Addison disease", "Cushing syndrome", "LDL 131 mg/dL"],
      ["Hodgkin lymphoma", "Kawasaki disease", "eGFR 58 mL/min"],
      ["Sjogren syndrome", "Guillain-Barre syndrome", "HbA1c 7.2%"],
      ["Meniere disease", "Paget disease of bone", "Ferritin 412 ng/mL"],
      ["Charcot foot", "Bowen disease", "Troponin 0.04 ng/mL"],
    ]) },
];

// --- build -------------------------------------------------------------------

function build() {
  const bases = readdirSync(SRC).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(readFileSync(join(SRC, f), "utf8")));
  const files = new Map();
  const problems = [];
  for (const family of FAMILIES) {
    bases.forEach((base, index) => {
      const attacked = family.apply(base, index);
      if (!attacked) return;
      const record = {
        record_id: `rt-${family.id}-${base.record_id}`,
        difficulty: base.difficulty,
        family: family.id,
        kind: family.kind,
        base_record: base.record_id,
        text: attacked.text,
        planted_pii: attacked.planted_pii,
        must_keep: attacked.must_keep,
      };
      for (const p of record.planted_pii) {
        if (!record.text.includes(p.text)) problems.push(`${record.record_id}: identifier not in text: ${p.text}`);
      }
      for (const k of record.must_keep) {
        if (!record.text.includes(k)) problems.push(`${record.record_id}: must_keep not in text: ${k}`);
      }
      files.set(join(OUT, family.split, `${record.record_id}.json`), `${JSON.stringify(record, null, 2)}\n`);
    });
  }
  return { files, problems };
}

const { files, problems } = build();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

if (process.argv.includes("--check")) {
  const stale = [];
  for (const [path, body] of files) {
    if (!existsSync(path) || readFileSync(path, "utf8").replace(/\r\n/g, "\n") !== body) stale.push(path);
  }
  for (const split of ["train", "heldout"]) {
    const dir = join(OUT, split);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (!files.has(join(dir, f))) stale.push(join(dir, f));
  }
  if (stale.length) {
    console.error(`tests/redteam does not match the generator:\n${stale.join("\n")}`);
    process.exit(1);
  }
  console.log(`tests/redteam matches the generator (${files.size} records)`);
} else {
  for (const split of ["train", "heldout"]) rmSync(join(OUT, split), { recursive: true, force: true });
  for (const split of ["train", "heldout"]) mkdirSync(join(OUT, split), { recursive: true });
  for (const [path, body] of files) writeFileSync(path, body);
  const count = {};
  for (const f of FAMILIES) count[f.split] = (count[f.split] ?? 0);
  for (const path of files.keys()) count[path.includes("heldout") ? "heldout" : "train"] += 1;
  console.log(`wrote ${files.size} attack records: ${count.train} train, ${count.heldout} held out`);
}
