# Security

## Supported versions

Security fixes go out in the current minor line published from `VERSION.md`.

## Reporting a vulnerability

Please report security issues privately through [GitHub Security Advisories](https://github.com/foisalislambd/wowrouter-sdk/security/advisories/new) for this repository.

Do not open a public issue for a vulnerability, and do not include API keys, request payloads that contain personal data, or customer generation ids in the report. If you need to refer to a failing call, the `X-Request-Id` header is enough.

WowRouter API keys are bearer secrets. The SDKs read `WOWROUTER_API_KEY` and send it as `Authorization: Bearer`. Do not embed a key in a browser app, mobile binary, or committed example. Rotate a key from the WowRouter dashboard if it leaks.

We will acknowledge a report within a few days and coordinate a fix before any public write-up.
