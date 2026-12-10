//! The defender's score against the attacker's records in `tests/redteam/`
//! (written by `scripts/gen-redteam.mjs`, committed before the engine first
//! ran on them).
//!
//! For every attack family: how many planted identifiers are gone from the
//! engine's output, and how many kept terms (medical content and decoys) are
//! still there. Training families print each leak so the defender can read
//! it; held-out families print totals only and are never tuned for.
//!
//! Gates: every record of a family in `GATES` must stay clean, and no kept
//! term may be lost in either split. Held-out identifiers are only measured.
//!
//! Scoreboard: `cargo test --test redteam_test -- --nocapture scoreboard`

use deid_server::engine;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

struct Attack {
    id: String,
    family: String,
    kind: String,
    base: String,
    text: String,
    planted: Vec<(String, String)>,
    must_keep: Vec<String>,
}

fn load(split: &str) -> Vec<Attack> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/redteam").join(split);
    let mut paths: Vec<_> = fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .map(|e| e.expect("readable entry").path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .collect();
    paths.sort();
    paths
        .iter()
        .map(|path| {
            let v: Value = serde_json::from_str(&fs::read_to_string(path).expect("readable record"))
                .unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            let s = |key: &str| v[key].as_str().unwrap_or_else(|| panic!("{}: {key}", path.display())).to_string();
            Attack {
                id: s("record_id"),
                family: s("family"),
                kind: s("kind"),
                base: s("base_record"),
                text: s("text"),
                planted: v["planted_pii"]
                    .as_array()
                    .expect("planted_pii")
                    .iter()
                    .map(|p| (p["type"].as_str().unwrap().to_string(), p["text"].as_str().unwrap().to_string()))
                    .collect(),
                must_keep: v["must_keep"]
                    .as_array()
                    .expect("must_keep")
                    .iter()
                    .map(|k| k.as_str().unwrap().to_string())
                    .collect(),
            }
        })
        .collect()
}

/// The identifiers of each development record, to tell which identifiers of
/// an attack record the attacker changed.
fn base_identifiers() -> BTreeMap<String, Vec<String>> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let mut out = BTreeMap::new();
    for entry in fs::read_dir(dir).expect("fixtures") {
        let path = entry.expect("entry").path();
        let v: Value = serde_json::from_str(&fs::read_to_string(&path).expect("fixture")).expect("json");
        let texts = v["planted_pii"]
            .as_array()
            .expect("planted_pii")
            .iter()
            .map(|p| p["text"].as_str().unwrap().to_string())
            .collect();
        out.insert(v["record_id"].as_str().unwrap().to_string(), texts);
    }
    out
}

#[derive(Default)]
struct Tally {
    records: usize,
    clean: usize,
    attacked: usize,
    attacked_removed: usize,
    removed: usize,
    planted: usize,
    kept: usize,
    keep: usize,
}

/// Runs the engine on every record of a split. Returns the tally per family,
/// and the leaks and lost terms as (record, what) lines.
fn score(split: &str) -> (BTreeMap<String, Tally>, Vec<String>, Vec<String>) {
    let mut families: BTreeMap<String, Tally> = BTreeMap::new();
    let mut leaks = Vec::new();
    let mut lost = Vec::new();
    let bases = base_identifiers();
    for attack in load(split) {
        let out = engine::process(&attack.text);
        let original = &bases[&attack.base];
        let t = families.entry(attack.family.clone()).or_default();
        t.records += 1;
        let mut clean = true;
        for (kind, text) in &attack.planted {
            // Attacked: the attacker rewrote it, or relabelled it (a record
            // number keeps its digits and loses its usual label).
            let changed = !original.contains(text) || (attack.kind == "mrn" && kind == "mrn");
            t.planted += 1;
            if changed {
                t.attacked += 1;
            }
            if out.contains(text.as_str()) {
                clean = false;
                leaks.push(format!("{}  {kind}: {text}", attack.id));
            } else {
                t.removed += 1;
                if changed {
                    t.attacked_removed += 1;
                }
            }
        }
        for keep in &attack.must_keep {
            t.keep += 1;
            if out.contains(keep.as_str()) {
                t.kept += 1;
            } else {
                clean = false;
                lost.push(format!("{}  lost: {keep}", attack.id));
            }
        }
        if clean {
            t.clean += 1;
        }
    }
    (families, leaks, lost)
}

fn print_table(title: &str, families: &BTreeMap<String, Tally>) {
    println!("
{title}");
    println!(
        "{:<26} {:>13} {:>13} {:>13} {:>13}",
        "family", "clean records", "attacked gone", "all ids gone", "kept terms"
    );
    let row = |name: &str, t: &Tally| {
        println!(
            "{name:<26} {:>6}/{:<6} {:>6}/{:<6} {:>6}/{:<6} {:>6}/{:<6}",
            t.clean, t.records, t.attacked_removed, t.attacked, t.removed, t.planted, t.kept, t.keep
        )
    };
    let mut total = Tally::default();
    for (family, t) in families {
        row(family, t);
        total.records += t.records;
        total.clean += t.clean;
        total.attacked += t.attacked;
        total.attacked_removed += t.attacked_removed;
        total.removed += t.removed;
        total.planted += t.planted;
        total.kept += t.kept;
        total.keep += t.keep;
    }
    row("TOTAL", &total);
    let pct = |a: usize, b: usize| if b == 0 { 0.0 } else { 100.0 * a as f64 / b as f64 };
    println!(
        "records leaking or losing a term {:.1}%   attacked identifiers leaked {:.1}%   kept terms lost {:.1}%",
        100.0 - pct(total.clean, total.records),
        100.0 - pct(total.attacked_removed, total.attacked),
        100.0 - pct(total.kept, total.keep)
    );
}

/// Training families the defender has closed: every record in them must stay
/// clean (no identifier left, no kept term lost). Only ever add to this list.
const GATES: &[&str] = &[
    "address-abbreviated",
    "address-capitals",
    "decoy-terms",
    "dob-abbreviated-month",
    "dob-day-first-dashes",
    "dob-day-month-year",
    "email-capitals",
    "mrn-label-med-rec",
    "name-capitals",
    "name-last-first",
    "name-middle-initial",
    "phone-bare-digits",
    "phone-extension",
    "phone-slash",
    "ssn-no-dashes",
];

#[test]
fn gated_families_stay_clean() {
    let records = load("train");
    for family in GATES {
        assert!(records.iter().any(|a| a.family == *family), "no training records for gated family {family}");
    }
    let mut failures = Vec::new();
    for attack in records.iter().filter(|a| GATES.contains(&a.family.as_str())) {
        let out = engine::process(&attack.text);
        for (kind, text) in &attack.planted {
            if out.contains(text.as_str()) {
                failures.push(format!("{} ({}) leaked {kind}: {text}", attack.id, attack.family));
            }
        }
        for keep in &attack.must_keep {
            if !out.contains(keep.as_str()) {
                failures.push(format!("{} ({}) lost: {keep}", attack.id, attack.family));
            }
        }
    }
    assert!(failures.is_empty(), "gated red-team families are no longer clean:\n{}", failures.join("\n"));
}

/// Medical content and decoys survive in every record, held out included. A
/// held-out failure gives only the count, never the record or the term.
#[test]
fn kept_terms_are_never_lost() {
    for split in ["train", "heldout"] {
        let mut lost = Vec::new();
        for attack in load(split) {
            let out = engine::process(&attack.text);
            for keep in &attack.must_keep {
                if !out.contains(keep.as_str()) {
                    lost.push(format!("{}  lost: {keep}", attack.id));
                }
            }
        }
        if split == "train" {
            assert!(lost.is_empty(), "training records lost kept terms:\n{}", lost.join("\n"));
        } else {
            assert!(lost.is_empty(), "held-out records lost {} kept term(s)", lost.len());
        }
    }
}

#[test]
fn scoreboard() {
    let (train, leaks, lost) = score("train");
    print_table("TRAINING FAMILIES (the defender may read these)", &train);
    if !leaks.is_empty() {
        println!("\nleaks:");
        for l in &leaks {
            println!("  {l}");
        }
    }
    if !lost.is_empty() {
        println!("\nkept terms lost:");
        for l in &lost {
            println!("  {l}");
        }
    }
    // Held out: totals per family only. Never print the records or the leaks.
    let (heldout, _, _) = score("heldout");
    print_table("HELD-OUT FAMILIES (totals only; never tuned for)", &heldout);
}
