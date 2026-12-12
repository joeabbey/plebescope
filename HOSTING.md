# Hosted sign-in

Plebescope runs as one Node.js process behind an HTTPS reverse proxy. Keep the existing proxy password enabled during setup. A deployment with no authentication configuration runs in unrestricted local mode.

## Configure the service

Set these environment variables in a private service configuration outside the checkout. Give only the service account access to the session directory. Keep the SQLite file separate from the disposable tile cache.

```ini
PLEBESCOPE_AUTH=members
PLEBESCOPE_ORIGIN=https://sky.example.org
PLEBESCOPE_SESSION_DB=/var/lib/plebescope/auth/sessions.sqlite
```

Replace the example origin with the exact public origin, without a trailing slash. For development only, an HTTP origin on localhost or 127.0.0.1 is allowed. Use the same hostname and port throughout the login flow.

Wallet sign-in is available immediately in members mode. The server issues a five-minute challenge tied to a browser cookie, domain, origin, chain, address and nonce. MetaMask signs an [Ethereum sign-in message](https://eips.ethereum.org/EIPS/eip-4361) with an externally owned account. Phantom signs a [Solana sign-in message](https://github.com/phantom/sign-in-with-solana) using its injected Solana provider. Contract wallets, remote wallet pairing and account linking are outside this implementation. No RPC, paid transaction, token approval or private key is required.

## Add social providers

Register each provider separately, using the exact same origin as the service. Configure both variables in each row to show the corresponding sign-in button.

| Registration | Callback URL | Service environment variables |
| --- | --- | --- |
| [GitHub OAuth App](https://github.com/settings/developers) | `https://sky.example.org/auth/github/callback` | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| [Google web application](https://console.cloud.google.com/auth/clients) | `https://sky.example.org/auth/google/callback` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

Keep client secrets on the server. For Google, set the audience and test users in the consent configuration. Move to the intended audience before rollout. The server uses the authorization code flow with PKCE and single-use state, retrieves the provider ID and discards the access token. See [GitHub’s OAuth flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) and [Google’s OpenID Connect guide](https://developers.google.com/identity/openid-connect/openid-connect).

## Access and storage

- All visitors can browse the library, Atlas, catalogs and comparisons. A signed-in member can upload, scan and reduce spikes. Each provider ID or wallet address is a separate account. There is no administrator role or invite list.
- Sessions last seven days. SQLite stores hashed session tokens, provider identifiers and expiration times. Cookies use HttpOnly, SameSite=Lax and Secure on HTTPS. Sign-out revokes the current session. Pending sign-in attempts expire on restart. To revoke all sessions, stop the service, remove its dedicated session database and restart.
- The browser keeps separate saved views, recent fields, scan reviews and Atlas positions for guests and each account. These stay in local browser storage, accessible to anyone with access to that browser profile. Use separate profiles for sensitive material. They do not sync across devices.
- Uploaded tiles require the owning account. Uploads expire after 24 hours or a service restart. Clean shutdown removes the temporary directory. Arrange OS cleanup of abandoned temporary files after a crash. Limit each upload to 128 MiB and 100 megapixels, with at most 32,768 pixels per side. The service accepts four live uploads per account and 16 overall.
- One upload, scan or reduction runs at a time. The process limits member job requests to 30 per minute per account, concurrent catalog and survey lookups to 12, and concurrent cache downloads to six. Apply rate limits at the proxy for sign-in, lookups, cutouts and processing. Allow tile bursts for normal panning. Set the proxy upload limit to 128 MiB or lower and allow time for scans.
- Preserve the browser Origin header. Forward requests only from the trusted proxy and keep the app port private. Disable proxy caching for auth, API and private tile responses. Omit query strings and cookies from access logs, especially the OAuth callback codes and state.

## Check before opening access

1. Run `npm ci --omit=dev` and `npm test`. Restart the service with the hosted configuration. Behind the existing proxy password, check that `GET /auth/session` returns `enabled: true` and the intended providers.
2. Check an anonymous browser can open the library, Atlas and shared links. Confirm unauthenticated `POST /api/image` and `POST /api/scan/roman` return 401 from the app.
3. Sign in with a real account. Open a small image, scan a region and sign out. Check the upload tile URL returns 404 after logout and in another account. Verify the OAuth callback and wallet login on the production origin.
4. Remove the proxy password only after these checks pass. Repeat the guest and member checks from outside the network. Keep the hosted environment file required at startup. Restore the proxy password before rolling back to any build without member access checks.
