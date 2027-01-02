# change-checks Specification

## Purpose
Which tests and which coverage gate a change to the repository goes through, in `make pre-pr`, on its pull request, in the merge queue and on main.

## Requirements

### Requirement: A change runs the tests of what it touches
The checks SHALL run, for each path a change touches, the unit tests and the E2E specs `test-map.json` names for it, and the smoke set (start, music, scene and Administración), and no other test. A path the map does not have, or one that decides what runs, SHALL run every suite. The log SHALL name each chosen test with the path that chose it, or the path that ran every suite.

#### Scenario: The bottom band's text size changes
- **WHEN** a change touches only the scene's styles and its type scale
- **THEN** the band's, the type scale's and the smoke tests run, and the control center's, the composer's and the site's do not
- **TEST** tests/test-selection.test.mts::C1: a change to the bottom band's text size runs the band's, the type scale's and the smoke tests, not the control center's, the composer's or the site's

#### Scenario: A path is not in the map
- **WHEN** a change touches a path no entry of the map matches
- **THEN** every suite runs and the log names that path
- **TEST** tests/test-selection.test.mts::C2: a path the map does not have runs every suite, and the log names that path

#### Scenario: A test is deleted
- **WHEN** a change deletes a test
- **THEN** every suite runs while the map still names it, and the smoke set once it does not
- **TEST** tests/test-selection.test.mts::C2: a deleted test the map still names runs every suite, and one it does not name runs the smoke set

### Requirement: The map covers every source file and names only tests that exist
The unit tests SHALL fail when a file of `controller/`, `scene/`, `admin/`, `site/`, `schema/`, `prompts/` or `presets/` is in no entry of the map, and when the map names a test that does not exist.

#### Scenario: The repository's own files
- **WHEN** the unit tests read the tracked files and the map
- **THEN** each file of those folders has an entry, and each test the map names is there
- **TEST** tests/test-map.test.mts::C3: every tracked file of the seven folders is in the map, and every test it names exists

#### Scenario: A file or a test is missing
- **WHEN** a file of those folders has no entry, or an entry names a test that is not there
- **THEN** the check names it and fails
- **TEST** tests/test-map.test.mts::C3: a file of the folders missing from the map, or a test the map names that does not exist, fails it

### Requirement: The same change gets the same tests everywhere
`make pre-pr`, the pull request and the merge queue SHALL choose the same tests for the same change, with one selector: the first from the merge base with `origin/main` and the working tree, the second from the merge base with its base, the third from its group's base.

#### Scenario: One change, three callers
- **WHEN** each of the three chooses the tests of one change
- **THEN** the three choices are equal
- **TEST** tests/test-selection.test.mts::C4: make pre-pr, the pull request and the merge queue choose the same tests for the same change
- **TEST** tests/test-selection.test.mts::C4: make pre-pr, the pull request and the merge queue call the selector with those bases

### Requirement: Documentation runs only the unit tests that read it
A change only to documentation (Markdown, the prompts aside) SHALL run the unit tests that read the changed documents and nothing else: not the whole unit suite, not the smoke set, no E2E spec. The checks `test` and `coverage` SHALL pass when those tests do, and when there are none.

#### Scenario: A document some tests read
- **WHEN** a change touches only documents that unit tests read
- **THEN** only those tests run, and `test` and `coverage` pass
- **TEST** tests/ci-verdict.test.mts::C5: a change only to documentation runs no suite: not the whole unit suite, not the smoke set, no E2E spec, only the tests that read the document; test and coverage pass

#### Scenario: A document no test reads
- **WHEN** a change touches only documents no test reads
- **THEN** no test runs, and `test` and `coverage` pass
- **TEST** tests/ci-verdict.test.mts::C5: a change to documentation no test reads runs no suite, and test and coverage pass

### Requirement: The chosen tests are shared among the parts of each suite
Each part of CI's unit and E2E jobs SHALL run its own share of the chosen tests, so that together they run each one once. A part left with no test SHALL pass and say so.

#### Scenario: Fewer tests than parts
- **WHEN** a change chooses fewer tests than a suite has parts
- **THEN** each chosen test runs in one part, and a part with none passes and says so
- **TEST** tests/run-selected.test.mts::the unit job's parts run each chosen test once; a part left with none passes, says so and leaves its marker
- **TEST** tests/run-selected.test.mts::with fewer specs than parts, a part with nothing to run passes and says so

### Requirement: The check test fails with any chosen test and with a selection that cannot be made
The check `test` SHALL fail when a suite the change chose does not succeed, and when the selection itself fails.

#### Scenario: A failed suite or selection
- **WHEN** a chosen suite fails, is cancelled or is skipped, or the tests cannot be chosen
- **THEN** the check `test` fails
- **TEST** tests/ci-verdict.test.mts::C6: a chosen suite that fails, or a selection that cannot be made, fails test

### Requirement: A change's own lines are held to the coverage targets
On a pull request, in the merge queue and in `make pre-pr`, the coverage gate SHALL hold the executable lines the change adds or modifies to the targets of `coverage.config.json`, measured with the tests that ran: lines always, branches when those lines hold any. It SHALL name each uncovered line when it fails, and pass saying so when the change has no executable line or ran no test.

#### Scenario: New lines no chosen test runs
- **WHEN** the lines a change adds are covered under the targets
- **THEN** the check fails and names those lines
- **TEST** tests/changed-coverage.test.mts::C7: changed lines the tests did not run fail the check, which names them

#### Scenario: New lines the tests run
- **WHEN** the lines a change adds are covered at the targets
- **THEN** the check passes, and the branches count only when those lines hold any
- **TEST** tests/changed-coverage.test.mts::C7: covered lines pass; branches count when the changed lines hold any, else only the lines target

#### Scenario: Nothing to measure
- **WHEN** the change has no executable line, or chose no test
- **THEN** the check passes and says why
- **TEST** tests/changed-coverage.test.mts::C7: with no executable changed line (a CSS-only change) the check passes and says so
- **TEST** tests/changed-coverage.test.mts::C7: coverage-report.mjs --scope changed passes saying no test ran when the selection chose none

### Requirement: Main runs the whole regression
Every push to main SHALL run every suite and hold the repository's total coverage to the targets. CI SHALL have no nightly run, and SHALL open no issue about a failure.

#### Scenario: A push to main
- **WHEN** a commit reaches main
- **THEN** every suite runs, and no job writes an issue
- **TEST** tests/nightly-issue.test.mts::C8: until the nightly run exists, ci.yml keeps main's push run and writes no issue
- **TEST** tests/ci-workflow.test.mts::coverage needs both suites, merges both raw coverages and applies the same gate (C1)

### Requirement: The nightly report keeps one issue for the failures
The script `scripts/nightly-issue.mjs`, which no run calls yet, SHALL open one issue labelled `nightly-regression` with the failed tests and the coverage under its targets, and SHALL comment on that issue while it is open when a later run fails.

#### Scenario: Two failures in a row
- **WHEN** the script reads a failed run, and then another
- **THEN** the first opens the issue with what failed, and the second comments on it
- **TEST** tests/nightly-issue.test.mts::C8: the first failure opens one issue with what failed, the next one comments on it
- **TEST** tests/nightly-issue.test.mts::C8: the script, with gh on its PATH, opens the issue once and then comments on it
