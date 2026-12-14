# forge-wb-auth

The forge CLI and `forge mcp` on the devbox, signed in as Luan through wb's Microsoft session.
`devbox/install` links this folder to `~/.local/share/forge-wb-auth`.

forge gets its token from `az account get-access-token --scope <Forge scope>`, but `az` can't
sign in here: Conditional Access blocks its device-code sign-in in BETA's tenant. So `forge`
in this folder runs the real forge (`~/.local/bin/forge`, from `@beta/forge`) with `bin/` first
on its PATH. `bin/az` answers only that one call: it opens Forge in wb, under its own tab owner,
and prints the token Forge's page keeps in localStorage (`forge-id-token`, good for 60 to 90 minutes). It
asks the page for a new token when the stored one has less than 45 minutes left, since a CLI
command keeps the token it starts with (`forge publish` can poll for 30 minutes). The token is
never written to disk or logged.

```sh
~/.local/share/forge-wb-auth/forge status       # any forge command
```

pi runs it as the `forge` MCP server (`~/.pi/agent/mcp.json`):

```json
"forge": { "command": "~/.local/share/forge-wb-auth/forge", "args": ["mcp"] }
```

## Rules

- It never signs in, enters a device code or accepts a consent prompt. If Forge's page isn't
  signed in, it fails and says to run `wb sync devbox` on the Mac, which copies the Microsoft
  sign-in to the box's wb. forge itself swallows that message, so the wrapper checks the sign-in
  before starting forge; in a `forge mcp` that's already running, the failure shows as forge's
  own "Run: az login" advice instead (ignore it; `/mcp reconnect forge` shows the real reason).
- Keep `bin/` off the global PATH: its `az` is only for forge.

## How long it lasts

The page renews its token from MSAL's refresh token for a day. After that, wb's Microsoft cookies
sign it in again on their own, until the Microsoft session ends (`ESTSAUTHPERSISTENT`, up to 90
days, or sooner if a Conditional Access sign-in frequency applies, the password changes, or the
sessions are revoked).

## Revoking

Anything on the box that can drive wb's Chrome can already act as Luan wherever his Microsoft
session works; this adds no credential of its own. To end it, use "Sign out everywhere" on
https://mysignins.microsoft.com/security-info (or have an Entra admin revoke his sessions), or
clear wb's `login.microsoftonline.com` cookies on the box. Tokens already issued keep working for
up to about 90 minutes.
