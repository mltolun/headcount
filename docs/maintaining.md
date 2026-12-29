# Maintainer guide

## Reviewing changes

- Anything touching `gates.ts`, `auth.ts`, `products.ts`, or `llm.ts` needs a test for the unsafe case, not only the normal one.
- Never edit a released migration file; add a new one ([rules](../CONTRIBUTING.md#changing-the-schema-or-seed-data)).
- Check that docs, `openapi.json`, and the changelog match the change.

## Issues and reports

- Answer security reports privately, as described in [SECURITY.md](../SECURITY.md).
- Ask for the version, provider, and steps to reproduce before investigating a bug.

## Dependencies

Dependabot opens update pull requests. Merge them when CI passes. TypeScript stays on 6 until typescript-eslint supports 7, so `.github/dependabot.yml` skips new major versions of it. Remove that rule when support arrives. It also skips new major versions of `@types/node`, which should match the oldest supported Node.js.

## Releasing

Follow [Releasing](../CONTRIBUTING.md#releasing).

## Still to do

- [ ] Publish a dedicated private conduct email or form, if the project needs one beyond the GitHub contact in [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md).

