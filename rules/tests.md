# Test files — green is not the bar

Aplica cuando escribes o tocas tests (`*.test.*`, `*.spec.*`, `test_*`, `*_test`.go, `tests/`).

Strict TDD Mode is enabled. A test is written first and SEEN failing first.

## A valid test is mutation-catching

It FAILS when you revert the fix. If it passes against broken code, it is not a
test — it is decoration. Before accepting any new test, ask: what change to the
source would make this fail? If the answer is "nothing", rewrite it.

## Reject these three shapes

- **Tautological** — mocks the unit under test, so it asserts the mock.
- **Softened** — rewritten to accommodate a behaviour that is actually broken.
- **DB-mocked** — hides a missing column or a broken contract behind a fake.

## When a test fails during a change

Fix the code, not the test. Changing the assertion to match broken output is the
single most expensive habit in this repo's history. If the test itself is genuinely
wrong, say so explicitly and explain why before touching it.

## Cómo correrlos

Los tests del repo se corren con `node --test <archivo>` o el runner que declare el
proyecto. La suite completa corre una sola vez, antes de un deploy: el plugin del
harness bloquea la corrida completa en cualquier otro momento.
