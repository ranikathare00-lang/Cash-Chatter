---
name: Workspace TypeScript tests
description: Node test-runner compatibility with source TypeScript and pnpm workspace imports.
---

When a Node test directly imports a TypeScript module that depends on workspace packages, Node's source TypeScript support may fail to resolve extensionless package imports. For API-server integration tests, bundle the test entry with the server package's local esbuild executable before running it with `node --test`; keep pure helpers standalone when direct tests are sufficient.

When the bundle includes CommonJS dependencies such as Express, use `--format=cjs`. An ESM bundle can fail at runtime when bundled CommonJS code dynamically requires Node built-ins.

After a merge that adds workspace schema or generated API exports, rebuild TypeScript project references with `pnpm -w run typecheck:libs` before diagnosing missing-export errors in dependent artifacts.

**Why:** The workspace does not provide a general TypeScript-aware test runner, and direct Node tests can fail before executing tests that import generated workspace packages.

**Why:** A merged workspace package can have correct source exports while dependent artifacts still see stale project-reference output, making valid imports appear missing until the references are rebuilt.

**How to apply:** Run API-server source integration tests by bundling the test entry with `pnpm --filter @workspace/api-server exec esbuild ... --bundle --platform=node --format=cjs`, then pass the bundle to `node --test`. Don't interpret a loader-resolution failure as an application behavior failure. Rebuild project references after schema/API package merges before checking consumers.
