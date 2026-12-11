# Releasing

`VERSION.md` is the single version for `@wowrouter/sdk`, PyPI `wowrouter`, and the Go module. The [release workflow](.github/workflows/release.yml) runs on every push to `main`.

## When a push publishes

The workflow reads `VERSION.md` and compares it with:

- the latest version of `[@wowrouter/sdk](https://www.npmjs.com/package/@wowrouter/sdk)` on npm
- the latest version of [`wowrouter`](https://pypi.org/project/wowrouter/) on PyPI
- the highest `vX.Y.Z` git tag in this repository

A missing package or tag counts as `0.0.0`.

Publishing runs only when `VERSION.md` is **strictly greater** than at least one of those three and **not lower** than any of them. If the version is equal to all three, or lower than any of them, the job succeeds and prints a notice. Nothing is tagged or uploaded.

When a publish does run, each destination is checked on its own. A destination that already has that exact version is skipped. The others still publish. That makes a rerun safe after one registry succeeded and another failed.

Order of operations:

1. Write `VERSION.md` into `js/package.json` and `python/src/wowrouter/_version.py`.
2. Build the npm package, then publish `@wowrouter/sdk` to npm with provenance.
3. Publish the same tarball contents to GitHub Packages as `@foisalislambd/wowrouter-sdk`.
4. Build the Python sdist and wheel and upload them to PyPI.
5. Create git tags `vX.Y.Z` and `go/vX.Y.Z` (skip a tag that already exists).
6. Create or update the GitHub Release for `vX.Y.Z` with generated notes and the Python artifacts attached.

Go has no separate registry upload. `go get github.com/foisalislambd/wowrouter-sdk/go@vX.Y.Z` resolves the `go/vX.Y.Z` tag.

## Secrets and one-time setup

### npm (`NPM_TOKEN`)

The npm org `wowrouter` already exists. Create a granular access token (or an automation token) that can publish `@wowrouter/sdk`.

1. npm → Access Tokens → Granular Access Token.
2. Packages and scopes: read and write for `@wowrouter/sdk`.
3. In this GitHub repository → Settings → Secrets and variables → Actions, create a repository secret named `NPM_TOKEN`.

The workflow runs `npm publish --provenance --access public`. Provenance requires the public GitHub Actions workflow; no extra secret is required for that. The token is not used for GitHub Packages.

### GitHub Packages

No extra secret. The workflow uses the built-in `GITHUB_TOKEN` with `packages: write` to publish `@foisalislambd/wowrouter-sdk` to `npm.pkg.github.com`.

After the first publish, the package appears under the repository Packages tab. Consumers authenticate to GitHub Packages with a `read:packages` token:

```bash
npm config set @foisalislambd:registry https://npm.pkg.github.com
```

### PyPI (trusted publishing, token fallback)

Preferred: [PyPI Trusted Publishing](https://docs.pypi.org/trusted-publishers/).

1. Create a GitHub Environment named `pypi` on this repository (Settings → Environments). Leave required reviewers off unless you want a manual gate. The release job targets that environment so the OIDC subject is stable.
2. On PyPI, add a pending publisher (the project does not need to exist yet) or a publisher on the existing `wowrouter` project:
   - Owner: `foisalislambd`
   - Repository: `wowrouter-sdk`
   - Workflow name: `release.yml`
   - Environment name: `pypi`
3. The workflow requests `id-token: write` and calls `pypa/gh-action-pypi-publish` with `skip-existing: true`.

Fallback: if trusted publishing fails, the job uploads with Twine when the repository secret `PYPI_API_TOKEN` is set (`TWINE_USERNAME=__token__`). Create that token on PyPI → Account settings → API tokens, scoped to the `wowrouter` project once it exists. If trusted publishing fails and `PYPI_API_TOKEN` is empty, the release job fails.

You do not need `PYPI_API_TOKEN` when the trusted publisher is configured.

### Tags and releases

`GITHUB_TOKEN` with `contents: write` pushes `vX.Y.Z` and `go/vX.Y.Z` and opens the GitHub Release. No personal access token is required.

## Cutting a release

1. Update `VERSION.md` to a version strictly greater than what is already published.
2. `node scripts/sync-version.mjs`
3. Add a section to `CHANGELOG.md`.
4. Open a pull request. CI must pass.
5. Merge to `main`. The release workflow publishes, tags, and attaches the Python wheel and sdist to the GitHub Release.

Do not force-push `main`, and do not move an existing `v*` or `go/v*` tag.
