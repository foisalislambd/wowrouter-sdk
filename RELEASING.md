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
2. Build the npm package and the Python sdist and wheel.
3. Publish `@wowrouter/sdk` to npm with provenance.
4. Publish the same tarball contents to GitHub Packages as `@foisalislambd/wowrouter-sdk`.
5. Upload the Python distributions to PyPI.
6. Create git tags `vX.Y.Z` and `go/vX.Y.Z` (skip a tag that already exists).
7. Create or update the GitHub Release for `vX.Y.Z` with generated notes and the Python artifacts attached.

Go has no separate registry upload. `go get github.com/foisalislambd/wowrouter-sdk/go@vX.Y.Z` resolves the `go/vX.Y.Z` tag.

npm and PyPI are separate jobs. A GitHub Actions job has one OIDC subject. npm's trusted publisher has no environment, so the npm job must not set `environment:`. PyPI's trusted publisher expects the `pypi` environment, so only that job sets `environment: pypi`. Tags and the GitHub Release run after the PyPI upload succeeds. If either publish fails, the workflow fails and does not create tags.

## Trusted publishing

No registry tokens are required. To release, bump `VERSION.md` and merge to `main`.

### npm

Publishing uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) (OIDC) for `@wowrouter/sdk`:

- Owner: `foisalislambd`
- Repository: `wowrouter-sdk`
- Workflow filename: `release.yml`
- Environment: none

The npm job uses Node 22 and installs `npm@latest` before publishing. Trusted publishing needs npm 11.5.1 or newer and Node 22.14.0 or newer. Node 22's bundled npm is older than that, so the job upgrades npm and refuses to publish if the installed CLI is still too old.

The publish command is `npm publish --provenance --access public` against `https://registry.npmjs.org`. The step does not set an auth token. `actions/setup-node` is not given `registry-url`, because that option writes an `_authToken` line. An empty token makes npm skip OIDC and fail authentication.

### GitHub Packages

No extra secret. The workflow uses the built-in `GITHUB_TOKEN` with `packages: write` to publish `@foisalislambd/wowrouter-sdk` to `npm.pkg.github.com`.

After the first publish, the package appears under the repository Packages tab. Consumers authenticate to GitHub Packages with a `read:packages` token:

```bash
npm config set @foisalislambd:registry https://npm.pkg.github.com
```

### PyPI

Publishing uses [PyPI trusted publishing](https://docs.pypi.org/trusted-publishers/) for `wowrouter`:

- Owner: `foisalislambd`
- Repository: `wowrouter-sdk`
- Workflow name: `release.yml`
- Environment name: `pypi`

Create a GitHub Environment named `pypi` (Settings → Environments) if it does not already exist. Leave required reviewers off unless you want a manual gate. The PyPI job sets `environment: pypi` so the OIDC subject stays stable.

The workflow requests `id-token: write` and calls `pypa/gh-action-pypi-publish` with `skip-existing: true`. A failed upload fails the job. There is no token fallback.

### Tags and releases

`GITHUB_TOKEN` with `contents: write` pushes `vX.Y.Z` and `go/vX.Y.Z` and opens the GitHub Release. No personal access token is required.

## Cutting a release

1. Update `VERSION.md` to a version strictly greater than what is already published.
2. `node scripts/sync-version.mjs`
3. Add a section to `CHANGELOG.md`.
4. Open a pull request. CI must pass.
5. Merge to `main`. The release workflow publishes, tags, and attaches the Python wheel and sdist to the GitHub Release.

Do not force-push `main`, and do not move an existing `v*` or `go/v*` tag.
