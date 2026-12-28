# Maintainer guide

## Reviewing changes

- Anything touching `gates.ts`, `auth.ts`, `delivery.ts`, or `llm.ts` needs a test for the unsafe case, not only the normal one.
- Never edit a migration that has shipped.
- Check that docs, `openapi.json`, and the changelog match the change.

## Issues and reports

- Answer security reports privately, as described in [SECURITY.md](../SECURITY.md).
- Ask for the version, provider, and steps to reproduce before investigating a bug.

## Dependencies

Dependabot opens update pull requests. Merge them when CI passes. TypeScript stays on 6 until typescript-eslint supports 7.

## Releasing

Follow [Releasing](../CONTRIBUTING.md#releasing).
