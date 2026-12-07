# Red team: attack records

An attacker and a defender. The attacker, `scripts/gen-redteam.mjs`, rewrites
the identifiers of the 20 development records (`tests/fixtures`) into forms
the engine was not written for, one attack family per record, and writes each
record's answer key. The defender is the engine. `tests/redteam_test.rs`
scores it:

```bash
cargo test --test redteam_test -- --nocapture scoreboard
```

| Folder | Records | Families | Use |
|---|---|---|---|
| `train/` | 178 | 15 | The defender may read these records and change rules for them |
| `heldout/` | 137 | 11 | Never read record by record and never tuned for; only totals are printed |

Two families are decoys: they add medical terms and values that only look
like identifiers (`Bell's palsy`, `Hodgkin lymphoma`, `BP 128/84`), which
must be kept. A defender that masked everything would fail them.

The records and keys were committed (`86c182a`) before the engine ran on any
of them, and are not edited to make a test pass. `node scripts/gen-redteam.mjs
--check` (layer 1) fails if the committed records differ from the generator.

## How it is measured

- **Clean records**: no identifier left and no kept term lost.
- **Attacked identifiers**: the identifiers the attacker rewrote (or, for a
  record number, relabelled). Untouched identifiers in the same record are
  counted separately under "all identifiers".
- **Kept terms**: medical content and decoys that must survive.

## First round (2026-12-07)

The engine as it was on `main` at `339d366`, before any rule was written for
these attacks. These numbers are not overwritten.

| | Clean records | Attacked identifiers leaked | Kept terms lost |
|---|---|---|---|
| Training families | 136/178 (23.6% not clean) | 44/185 (23.8%) | 0/1087 |
| Held-out families | 108/137 (21.2% not clean) | 30/135 (22.2%) | 0/851 |

Where it leaked on the training families: names in capitals (0/19 removed),
ten-digit phone numbers with no separators (7/18), street addresses in
capitals inside a sentence (7/14), record numbers under the label
`Med. Rec. #` (0/3), `Last, First` names at the start of a sentence (16/19),
and an SSN with no dashes after `social security number` (2/3). Every decoy
was kept.
