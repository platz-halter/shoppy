# Authentik setup

shoppy signs users in with the OpenID Connect authorization-code flow (with PKCE). The backend
talks to Authentik; the browser only ever holds shoppy's own session cookie.

## 1. Create the application and provider

In the Authentik admin interface: **Applications → Applications → Create with Provider**.

| Field | Value |
| --- | --- |
| Name | `shoppy` |
| Slug | `shoppy` (it becomes part of the issuer URL) |
| Provider type | **OAuth2/OpenID Provider** |
| Client type | **Confidential** |
| Redirect URIs/Origins | **Strict** `https://shoppy.example.com/api/auth/callback` (your real public URL) |
| Signing key | **Pick a certificate**, e.g. "authentik Self-signed Certificate" (RS256) |
| Scopes | `openid`, `profile`, `email` (the defaults) |
| Issuer mode | "Each provider has a different issuer" (default) |

**The signing key matters.** Without one, Authentik signs ID tokens with HS256 and shoppy cannot
verify them through the JWKS endpoint. Leave the redirect URI exactly as shown; it must match the
`SHOPPY_PUBLIC_URL` you configure, character for character (scheme, host, no extra slash).

Everything else can stay at its default.

## 2. Who may log in

Authentik decides. On the application, open **Policy / Group / User Bindings** and bind the group
(or users) that may use shoppy. Everyone else gets "access denied", and shoppy shows a message
telling them to ask an admin. shoppy itself has no allow-list.

## 3. Copy the values into `.env`

After saving, open the provider and copy:

- **Client ID** → `SHOPPY_OIDC_CLIENT_ID`
- **Client Secret** → `SHOPPY_OIDC_CLIENT_SECRET`
- **OpenID Configuration Issuer** → `SHOPPY_OIDC_ISSUER`, e.g. `https://auth.example.com/application/o/shoppy/` (keep the trailing slash)

Check the issuer: `curl https://auth.example.com/application/o/shoppy/.well-known/openid-configuration`
must return JSON.

## How users are matched

Users are identified by the OIDC `sub` claim. Username, display name and e-mail are refreshed at
every login. A user appears in the "share with" picker after their first login, so ask everybody
to sign in once before you share lists.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Container exits at start with "Invalid shoppy configuration" | A required variable is missing or still `change-me`. The message lists them. |
| Authentik says "Redirect URI Error" | The strict redirect URI does not equal `SHOPPY_PUBLIC_URL` + `/api/auth/callback`. |
| After login: "Authentik could not complete the sign-in" | shoppy cannot reach the issuer from inside the container (DNS/firewall) or the signing key is missing. `docker compose logs shoppy` shows the cause. |
| "Die Anmeldung ist abgelaufen oder ungültig" | The login took longer than 10 minutes, cookies are blocked, or `SHOPPY_PUBLIC_URL` differs from the address in the browser. |
| Login loops back to the login screen | The browser rejected the session cookie: open shoppy only through the HTTPS `SHOPPY_PUBLIC_URL`. |
