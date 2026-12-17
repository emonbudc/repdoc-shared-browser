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

## Mobile / Desktop view

Open the app root URL and choose Mobile or Desktop view (password =
`VNC_PASSWORD`). Mobile mode sets a 412x915 touch viewport with a mobile
user agent and resizes the window/framebuffer to phone shape; Desktop
restores 1440x900.

## Persistence

FlyNode containers have no persistent volume, so the Chrome profile is
backed up encrypted (AES-256-GCM, key derived from `CDP_TOKEN`) to the
app's PostgreSQL database every 5 minutes and on shutdown, and restored
on boot before Chrome starts. `/healthz` reports the persistent boot
count, whether a profile was restored, and the last backup time.
Changing `CDP_TOKEN` makes old backups unreadable.

## CPU-light settings

Desktop framebuffer 1280x800x16, animations/smooth scrolling off
(reduced-motion forced), renderer processes limited, VNC quality 4 /
compression 9 with 40ms update defer, and Chrome is frozen (SIGSTOP)
after 10 idle minutes with no viewer; any view/VNC/CDP request wakes it.
