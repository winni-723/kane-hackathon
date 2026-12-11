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

## After the defense (2026-12-10)

Six commits, one leak theme each, each with unit tests of text the new rule
must leave alone (all-caps medication lists, `Dr. Ortega, Cardiology`,
`Med rec completed`, a bare nine-digit specimen number):

| Commit | Theme | Training family |
|---|---|---|
| `3f3d1b6` | names in capitals | name-capitals 0/19 -> 19/19 |
| `05b29e3` | `Last, First` names in a sentence | name-last-first 16/19 -> 19/19 |
| `63f933d` | ten-digit phones with no separators | phone-bare-digits 7/18 -> 18/18 |
| `2fccf61` | street addresses in capitals | address-capitals 7/14 -> 14/14 |
| `d5e2f33` | the label `Med. Rec. #` | mrn-label-med-rec 0/3 -> 3/3 |
| `62cee5e` | nine-digit SSNs after their label | ssn-no-dashes 2/3 -> 3/3 |

| | Clean records | Attacked identifiers leaked | Kept terms lost |
|---|---|---|---|
| Training families, first round | 136/178 | 44/185 (23.8%) | 0/1087 |
| Training families, after | **178/178** | **0/185** | 0/1087 |
| Held-out families, first round | 108/137 | 30/135 (22.2%) | 0/851 |
| Held-out families, after | 108/137 | 30/135 (22.2%) | 0/851 |

### Family by family

The same 178 training records run through the engine on `main` (`339d366`)
and on this branch. Attacked identifiers removed:

| Training family | Attack, for example | Removed by `main` | Removed now |
|---|---|---|---|
| name-capitals | `MARISOL OKAFOR` | 0/19 | **19/19** |
| name-last-first | `Okafor, Marisol` in a sentence | 16/19 | **19/19** |
| name-middle-initial | `Marisol J. Okafor` | 19/19 | 19/19 |
| phone-bare-digits | `5085550114` | 7/18 | **18/18** |
| phone-slash | `508/555-0114` | 18/18 | 18/18 |
| phone-extension | `508-555-0114 ext. 204` | 18/18 | 18/18 |
| address-capitals | `18 LARKSPUR LANE` | 7/14 | **14/14** |
| address-abbreviated | `18 Larkspur Ln` | 13/13 | 13/13 |
| dob-day-month-year | `4 March 1961` | 12/12 | 12/12 |
| dob-day-first-dashes | `04-03-1961` | 12/12 | 12/12 |
| dob-abbreviated-month | `Mar 4, 1961` | 12/12 | 12/12 |
| email-capitals | an e-mail address in capitals | 5/5 | 5/5 |
| mrn-label-med-rec | `Med. Rec. # 88213307` | 0/3 | **3/3** |
| ssn-no-dashes | `SSN 987654320` | 2/3 | **3/3** |
| decoy-terms | `Bell's palsy`, `BP 128/84` (must be kept) | kept 182/182 | kept 182/182 |
| **All 15** | | **141/185** | **185/185** |

The held-out score did not move. Each rule closes the shape it was written
for and nothing else: a name in capitals is not a date spelled in words, and
`Med. Rec. #` is not `Patient ID`. A rule-based defender fixes the attacks it
has seen; an attack it has not seen gets through at about the first round's
rate. That is the result this split exists to show, and the held-out
families stay untuned so it remains true.

`GATES` in `tests/redteam_test.rs` now holds all 15 training families: every
record in them must stay clean (layer 1), and no kept term may be lost in
either split. With the ten-digit phone rule removed as a control, the gate
failed and named the leaked numbers.
