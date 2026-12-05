# Vendored first-party packages

`gradiated-auth-<commit>.tgz` is `@gradiated/auth` (Gradiated/grad
`auth/typescript`) at that grad commit, as `pnpm pack` builds it. The product
API and MCP depend on it by file (`file:../../vendor/…`), so installs need
neither GitHub nor a build step, and the lockfile pins its integrity
(docs/AUTH_TOKENS.md §6.1).

To move to another grad commit (after its review, a commit on grad `main`):

```sh
gradctl deps gradiated-auth -- --commit <full grad commit>
(cd product && pnpm install)
```

CI runs `python3 tools/vendor/gradiated-auth.py --check`, which packs the
pinned commit again and requires the same files, modes and contents. (The gzip
bytes depend on Node's zlib, so they are not compared; the lockfile pins the
vendored file's integrity.)
