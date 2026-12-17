# Repdoc Shared Browser

One Chrome on FlyNode, shared by the owner (remote view) and the assistant
(CDP behind a token). Persistent profile at `/data/profile`: logins,
cookies and extensions stay in the profile.

## Access

- Remote view: app URL, noVNC, password = `VNC_PASSWORD` env.
- CDP: `https://<app>/cdp/json/list` with header `X-CDP-Token: <CDP_TOKEN>`.
  Without `CDP_TOKEN` set, CDP is closed.
- Secrets are set only through the FlyNode private env link, never in chat
  or in this repo.

## Notes

- Google Chrome (not Chromium) so the Chrome Web Store and Google sign-in
  behave normally. Owner signs in to Cloudflare/Gmail/GSC himself.
- `/healthz` reports boot count, used to verify profile persistence
  across redeploys.
