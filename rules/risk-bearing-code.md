# Risk-bearing code — adversarial review before "done"

Aplica cuando el cambio toca auth, dinero, uploads/PII o datos guardados: carpetas
`auth/`, `login/`, `session/`, `token/`, `jwt/`, `oauth/`, `payments/`, `billing/`,
`checkout/`, `wallet/`, `ledger/`, `uploads/`, `storage/`, `media/`, `migrations/`, o
archivos con esas palabras en el nombre.

This path touches auth, money, uploads/PII, or stored data. A bug here is not a
bug report; it is an incident.

## Required before declaring done

Run an adversarial review — intensity proportional to the risk. `judgment-day` for
a real change to money, auth or real data, `/security-review` before anything
user-facing ships. These globs also match harness files with `session` or `token` in
the name: harness hooks and scripts never get `judgment-day`, one reviewer is enough.

## Verify every finding against the real file

A review that returns "critical" findings is a list of hypotheses, not facts. Open
the file, read the actual code, and confirm each one. Discard false positives with
evidence, and say which ones you discarded and why. Acting on an unverified
"critical" finding is how correct code gets broken.

## Non-negotiable in these paths

- No secret, key, or token in source. Not in a comment, not in a test fixture.
- Authorisation is checked server-side. A hidden UI control is not a permission.
- Money is integer minor units. Never a float.
- A migration is reversible, or it states in one line why it cannot be.
