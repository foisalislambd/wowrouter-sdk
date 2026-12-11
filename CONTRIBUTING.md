# Contributing

Thanks for helping with the WowRouter SDKs. The JavaScript, Python, and Go clients are meant to stay aligned: the same resources, the same error classes, and the same request fields.

## Setup

- Node.js 18 or newer, npm
- Python 3.9 or newer
- Go 1.21 or newer

```bash
node scripts/check-version.mjs
cd js && npm ci && npm test && npm run lint && npm run typecheck
python -m pip install -e "./python[dev]"
ruff check python && ruff format --check python && pytest python/tests
python -m build python
cd go && go test ./... && go vet ./...
```

Unit tests use a local mock HTTP server. Do not put a real API key in tests.

## Version

`VERSION.md` is the only version. `js/package.json` and `python/src/wowrouter/_version.py` must match it. After editing `VERSION.md`, run:

```bash
node scripts/sync-version.mjs
```

Do not tag or publish by hand unless you are following [RELEASING.md](RELEASING.md). The release workflow reads `VERSION.md` when changes land on `main`.

## API changes

Derive behavior from the public docs at <https://wowrouter.org/docs> and the live `GET https://api.wowrouter.org/v1/models` payload. Keep request bodies in the OpenAI / OpenRouter shape so extra fields pass through. Add the same method to all three languages, plus a mock-server test and a short README note.

## Pull requests

Open a pull request against `main`. CI lints, typechecks, tests, and builds all three packages. Fill in the pull request template.
