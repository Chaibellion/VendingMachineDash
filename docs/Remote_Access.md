# Put your dashboard online

This gives your dashboard its own web address, like `https://dashboard.yourname.xyz`. Then you can open it on your
phone, and your players can open their links.

You don't need a website or any technical knowledge. Do the steps **in order**.

**Before you start**

- **http://localhost:3000** must already open your dashboard. If it doesn't, do the [install guide](Install.md) first.
- Do everything on the PC where the dashboard is installed.
- **Time:** about 30 minutes of clicking, plus a wait in the middle.
- **Cost:** the web address, often around $2 for the first year and $15 a year after that. Everything else is free.

| Part | What you do | Where |
|---|---|---|
| [1](#part-1-buy-a-web-address) | Buy a web address | Porkbun |
| [2](#part-2-make-a-cloudflare-account) | Make a free account | Cloudflare |
| [3](#part-3-connect-the-two) | Connect the two, then wait | Porkbun |
| [4](#part-4-connect-your-pc) | Connect your PC | Cloudflare and your PC |
| [5](#part-5-open-it-on-your-phone) | Open it on your phone | Your phone |

> **Start with Part 1, even if you already have Cloudflare open.** Cloudflare gives confusing errors if you don't own a
> web address yet.

**Words you'll see**

| Word | What it means |
|---|---|
| **Domain** | Your web address, like `yourname.xyz`. You pay for it by the year |
| **Zone** | Cloudflare's word for your domain |
| **Nameservers** | Two names that tell the internet Cloudflare looks after your domain |
| **Tunnel** | A small program on your PC that connects your dashboard to Cloudflare |
| **Route** | The setting that says "this address opens my dashboard" |

You'll end up with three passwords: Porkbun, Cloudflare and your dashboard. Make them different, and write them down.

---

## Part 1. Buy a web address

**You don't have to use Porkbun.** You can buy a domain from anywhere. This guide shows Porkbun because it's what I use
myself.

Already own a domain? Skip to [Part 2](#part-2-make-a-cloudflare-account). If you bought it somewhere other than Porkbun, use
[the manual way](#the-manual-way) for Part 3, and change the nameservers on that company's website.

### Step 1. Make a Porkbun account

1. Go to **https://porkbun.com/account** and create a new account.
2. Use your **real** name, address, email and phone number. The rules for domains require it. For most domains, Porkbun
   hides these details from the public for free.
3. Check your email, and click the link if Porkbun sent you one.

### Step 2. Choose a domain

1. Click the Porkbun logo to go to the home page. Type a short name in the big search box and search.
2. Pick a cheap one from the list. Any ending works, and `.xyz` is usually one of the cheapest.
3. **Check the small "renews at" price.** That's what you pay every year after the first.
4. Click the red **+** next to the one you want.

![Porkbun's search results, with the first-year price, the "renews at" price and the + button circled](images/porkbun-search-results.png)

### Step 3. Pay for it

1. Click **Checkout**.
2. **Check the spelling.** You can't change it after you pay.
3. Don't add email hosting, web hosting or anything under **Upsell Me**.
4. Click **Continue to Billing** and pay.
5. Watch your email. If Porkbun asks you to **verify your contact details**, click the link. If you don't, your domain can
   stop working after about two weeks.

![Porkbun's cart, with the renewal price circled](images/porkbun-cart.png)

---

## Part 2. Make a Cloudflare account

### Step 4. Sign up

1. Go to **https://dash.cloudflare.com/sign-up** and sign up with your email and a new password.
2. **Open the email from Cloudflare and click the link to verify your address.** Check your spam folder too. Some later
   steps fail if you skip this.

**Don't add your domain in Cloudflare yet.** The next part does it for you.

---

## Part 3. Connect the two

### Step 5. Check your domain's settings

1. In Porkbun, go to **https://porkbun.com/account/domainsSpeedy**
2. Click **Details** on the right of your domain. A grey panel opens.

![Porkbun's list of domains, with the Details button circled](images/porkbun-domain-list.png)

3. Check these three things:

   | In the panel | It should say | If it doesn't |
   |---|---|---|
   | **AUTO RENEW** | **ON** | Click the switch |
   | **CONTACT PRIVACY** | **Using Privacy** | Click **Change** and choose privacy |
   | **REGISTRY DNSSEC** | **0 records** | Click the pencil next to it and delete every record |

The red boxes show where they are. You'll use the **blue box** in Step 6.

![The Details panel, with red boxes around auto renew, contact privacy, nameservers and DNSSEC, and a blue box around Your Cloudflare](images/porkbun-domain-details.png)

### Step 6. Connect it to Cloudflare

This is the easy way. The buttons may be named slightly differently from what's written here.

1. In the same grey panel, find **YOUR CLOUDFLARE** (the **blue box** in the picture above) and click the link under it.
   Yours won't say **Connected** yet. You can also go straight to **https://porkbun.com/account/connectCloudflare**
2. Sign in to Cloudflare if it asks you to, then **allow** Porkbun to connect.
3. If Porkbun asks which domain to move, choose yours and confirm.
4. Wait a few minutes, refresh the page and open **Details** again.

**It worked** if **NAMESERVERS** now shows two names ending in `.ns.cloudflare.com`. Go to [Step 7](#step-7-wait-for-active).

**It didn't work** if you got an error, your domain was skipped, or you still see `.ns.porkbun.com` names after an hour.
Use [the manual way](#the-manual-way) at the end of this guide, then come back to Step 7.

### Step 7. Wait for Active

1. In Cloudflare, click **Domains** in the left menu.
2. Wait until your domain says **Active**. Cloudflare also emails you.

This usually takes less than an hour, but it can take a day or two. You can do Steps 8 and 9 while you wait.
**Don't start Step 10 until it says Active.**

---

## Part 4. Connect your PC

Stuck, or does Cloudflare look different? Check
[Cloudflare's own guide](https://developers.cloudflare.com/tunnel/get-started/).

### Step 8. Create a tunnel

1. In Cloudflare's left menu, click **Networking**, then **Tunnels**.
   (No **Networking**? Click **Zero Trust**, then **Networks**, then **Tunnels**. Choose the **Free** plan if it asks.)
2. Click **Create Tunnel**. If it asks for a type, choose **Cloudflared**.
3. Give it any name, like `dashboard`, and click **Create Tunnel**.

### Step 9. Install the tunnel on your PC

1. On the next page, choose **Windows** and **64-bit**.
2. Download **cloudflared**, Cloudflare's program, with
   [this link](https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.msi). Open the
   file, and click **Yes** or **Next** if it asks.
3. Back on the Cloudflare page, find the command that starts with `cloudflared.exe service install`. Click the **copy**
   button next to it.

   > **Keep this command secret.** The long code in it is the key to your tunnel. Don't send it to anyone or put it in a
   > screenshot.

4. Click the Windows **Start** button and type `cmd`.
5. **Right-click Command Prompt**, choose **Run as administrator**, then click **Yes**. A black window opens.
6. Right-click inside the black window to paste the command. Press **Enter**.
7. Wait until it says **cloudflared agent service is installed** or **installed successfully**. Then close the black window.
8. Go back to the Cloudflare page. When it says your tunnel is connected, click **Continue**.

Under **Networking**, then **Tunnels**, your tunnel should now say **Healthy**. It starts by itself whenever your PC starts.

| It says | Do this |
|---|---|
| `'cloudflared.exe' is not recognized` | Do item 2 again. Then open a **new** black window and paste again |
| `Access is denied` | Close the black window. Open it again with **Run as administrator** |
| `service already exists` or `already installed` | Type `cloudflared.exe service uninstall`, press **Enter**, then paste the command again |

### Step 10. Point your address at the dashboard

> **Is your domain Active?** Check under **Domains** in Cloudflare. If it isn't, the **Domain** box below will be empty.

1. Click **Networking**, then **Tunnels**, then **the name of your tunnel**.
2. Open the **Routes** tab on that page and click **Add route**.
3. Choose **Published application**.
4. Fill it in like this:

   | Box | What to put |
   |---|---|
   | **Subdomain** | `dashboard` |
   | **Domain** | Choose your domain from the list |
   | **Path** | Leave it empty |
   | **Service URL** | `http://localhost:3000` (or the other number, if your dashboard uses one) |

5. Click **Add route**. You don't need to add any DNS records yourself.

![The Add published application form, filled in](images/cloudflare-route.png)

**Does your screen look different?**

| You see | Do this |
|---|---|
| **Private hostname**, or "Enter a valid hostname (e.g. wiki.internal.local)" | That's the wrong type. Click **Cancel** and choose **Published application**. If you already saved it, delete it: find its row in the **Routes** table, scroll right, click **⋯**, then **Delete** |
| **Tunnel CIDR**, **Mesh CIDR** or **Mesh Hostname** | You're on the **Routes** page from the left menu. Go back to item 1 and click your tunnel's name first |
| An empty **Domain** list | Your domain isn't **Active** yet. Go back to [Step 7](#step-7-wait-for-active) |
| "A record with that host already exists" | Use another word for **Subdomain**, like `farms` |

---

## Part 5. Open it on your phone

### Step 11. Try it

1. Turn **Wi-Fi off** on your phone, so you know it works from anywhere.
2. Open `https://dashboard.yourname.xyz`, with your own domain in it.
3. Sign in with your **dashboard** password, not your Porkbun or Cloudflare one.
4. Bookmark it, or use **Add to Home Screen**.

An error in the first 15 minutes is normal. Wait a little and try again.

### Step 12. Share it with your players

1. Open the dashboard at your **new web address**, not at `localhost`. Links you copy from `localhost` only work on your PC.
2. Open **Players & farms** and click **Add player**.
3. In the **Unassigned** row, click the number of farms. Next to each of their farms, pick their name under **Assign to…**
4. Click the copy button next to their link, and send it to them.

Players don't need a password, and they only see their own farms. Anyone who has the link can open it, so send it only to
that player.

**That's it.** Your dashboard stays online as long as your PC is on.

---

## It doesn't work

| You see | Do this |
|---|---|
| **This site can't be reached** or `DNS_PROBE_FINISHED_NXDOMAIN` | Check the spelling. Then check that your domain says **Active** ([Step 7](#step-7-wait-for-active)) and that your route says **Published application** ([Step 10](#step-10-point-your-address-at-the-dashboard)). If both are right, wait an hour |
| **Error 1033** | The tunnel isn't running. Check that your PC is on and online, then restart it. Still there? Do [Step 9](#step-9-install-the-tunnel-on-your-pc) again |
| **Bad gateway** or **Error 502** | Open **http://localhost:3000** on the PC. If it doesn't open, see [Troubleshooting](Troubleshooting.md). If it does, check the **Service URL** in [Step 10](#step-10-point-your-address-at-the-dashboard) |
| **Your connection is not private** | Wait 15 minutes. Check that there's only one word in front of your domain |
| **Incorrect password** | Use your dashboard password. Forgot it? Double-click **Set-Password.cmd** on the PC |
| It opens, but the information is old | See [Troubleshooting](Troubleshooting.md#it-opens-but-the-information-is-old) |

Asking someone for help? Send them the step number and the error. **Never** send the command from Step 9, your passwords or
your `.env` file.

## Keep it safe

- Your dashboard password now protects it on the internet, so make it a long one. **Set-Password.cmd** changes it.
- Turn on two-step sign-in for Porkbun and Cloudflare.
- If another guide tells you to "open a port" on your router, don't. You don't need to, and it's less safe.

## Turn it off

1. Open a black window as in [Step 9](#step-9-install-the-tunnel-on-your-pc), type `cloudflared.exe service uninstall` and
   press **Enter**.
2. In Cloudflare, open **Networking**, then **Tunnels**, and delete your tunnel.
3. In Porkbun, switch **AUTO RENEW** off if you don't want to keep the domain.

The dashboard still works on your PC.

---

## The manual way

**Only if Step 6 didn't work.** You add your domain in Cloudflare, then copy two names into Porkbun.

### A. Add your domain in Cloudflare

1. In Cloudflare's left menu, click **Domains**, then **Onboard a domain**. Is your domain already in the list? Click it and
   go to item 5.
2. Type your domain, like `yourname.xyz`, with nothing in front of it. Click **Continue**.
3. Scroll down and choose the **Free** plan.
4. It shows a list of DNS records, which may be empty. Don't change anything. Click **Continue**, and **Confirm** if it
   warns you.
5. You now see **two names** ending in `.ns.cloudflare.com`. Keep this page open.

**Continue gives an error?** Check these in order:

1. You've bought the domain, and it's in your Porkbun list.
2. You've clicked the link in Cloudflare's email.
3. The spelling is right, with no `www.` or `https://`.
4. You bought it more than 15 minutes ago.
5. It still says you need a record? Click **Add record**, choose **TXT**, type `@` as the name and `placeholder` as the
   content, then **Save** and **Continue**. This record does nothing.

### B. Put the two names in Porkbun

1. In Porkbun, open **Details** for your domain, as in [Step 5](#step-5-check-your-domains-settings).
2. Click the pencil next to **NAMESERVERS**.
3. Delete everything in the white box.
4. Copy the two names from Cloudflare into the box, one on each line.
5. Click **Save Nameservers**.
6. Go back to the Cloudflare page and click **Continue** or **Check nameservers now**.

![Porkbun's nameserver window, with two Cloudflare names filled in](images/porkbun-nameservers-box.png)

Now go back to [Step 7](#step-7-wait-for-active).
