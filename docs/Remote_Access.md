# Opening the dashboard from anywhere (optional)

By default the dashboard only answers on this PC (`http://localhost:3000`). To open it from your phone
or another place, put it behind a **tunnel**: a small program on this PC that connects out to a
service, which then serves your dashboard at an address of yours. Nothing on your router changes.

**Never forward a port on your router to the dashboard.** The dashboard only listens on this PC on
purpose.

Your dashboard password protects it either way. Player links (`/p/...`) open without a password, by
design: share them only with the people they're for.

## Option A: your own domain with Cloudflare Tunnel (free)

What you need: a domain whose DNS is managed by Cloudflare (a free Cloudflare account).

1. In the Cloudflare dashboard open **Zero Trust → Networks → Tunnels** and **create a tunnel**
   (type *Cloudflared*). Give it a name.
2. Choose **Windows**, and run the install command it shows in an administrator Command Prompt on
   this PC. It installs `cloudflared` as a Windows service that starts with the PC.
3. Add a **public hostname**: for example `dashboard` on your domain, service type **HTTP**, URL
   `localhost:3000` (or your port from `.env`).
4. Open `https://dashboard.<your domain>` and sign in.

Optionally, Cloudflare Access can add a second sign-in in front of it.

## Option B: Tailscale (no domain needed)

Install Tailscale on this PC and on your phone, signed in to the same account. On this PC, in an
administrator Command Prompt, run `tailscale serve --bg 3000` (your port from `.env`); it prints an
`https://...ts.net` address. Open that on your phone. Only devices in your Tailscale account can reach it.
