# Maintainer guide

## Reviewing changes

- Anything touching `gates.ts`, `auth.ts`, `delivery.ts`, or `llm.ts` needs a test for the unsafe case, not only the normal one.
- Until the first release, change `migrations/0001_init.sql` directly. Afterwards, never edit a released file; add a new one ([rules](../CONTRIBUTING.md#changing-the-schema-or-seed-data)).
- Check that docs, `openapi.json`, and the changelog match the change.

## Issues and reports

- Answer security reports privately, as described in [SECURITY.md](../SECURITY.md).
- Ask for the version, provider, and steps to reproduce before investigating a bug.

## Dependencies

Dependabot opens update pull requests. Merge them when CI passes. TypeScript stays on 6 until typescript-eslint supports 7, so `.github/dependabot.yml` skips new major versions of it. Remove that rule when support arrives. It also skips new major versions of `@types/node`, which should match the oldest supported Node.js.

## Releasing

Follow [Releasing](../CONTRIBUTING.md#releasing).

## Before making the repository public

These are set on GitHub, not in the code:

- [ ] Add a description and topics, such as `ai-agents`, `cloudflare-workers`, and `human-in-the-loop`.
- [ ] Turn on **Settings → Security → Private vulnerability reporting**, which [SECURITY.md](../SECURITY.md) relies on.
- [ ] Put a private contact on the maintainer profile, for [conduct reports](../CODE_OF_CONDUCT.md).
- [ ] Publish the first release ([Releasing](../CONTRIBUTING.md#releasing)). From then on, `0001_init.sql` is frozen.
- [ ] Check that the Security workflow's code scanning runs. It is skipped while the repository is private.

