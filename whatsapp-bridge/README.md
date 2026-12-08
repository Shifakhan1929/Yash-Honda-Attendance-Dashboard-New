# Yash Honda WhatsApp Web Bridge (Render Free Tier)

Standalone `@whiskeysockets/baileys` Node.js bridge with anti-ban paced queuing (15–25s random intervals + typing simulation + daily quota cap) and PostgreSQL remote session persistence via the main backend API.

Designed to run on **Render Free Tier** so zero WhatsApp dependencies or session storage consume space on the AWS backend server.

## 1. Deploy on Render (Free Tier)

1. Push this repository to GitHub.
2. In Render Dashboard, create a **New Web Service** (or **New Blueprint Instance** using root `render.yaml`):
   - **Root Directory:** `whatsapp-bridge`
   - **Runtime:** `Node`
   - **Plan:** `Free`
   - **Region:** `Singapore` (closest to India / AWS Mumbai)
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. Set a shared secret (`openssl rand -hex 32`) as `WHATSAPP_BRIDGE_SECRET` on **both**:
   - Render service (`WHATSAPP_BRIDGE_SECRET`)
   - AWS backend (`backend/.env` -> `WHATSAPP_BRIDGE_SECRET=...` and `WA_BRIDGE_URL=https://<your-service>.onrender.com`)
4. Confirm `BACKEND_BASE_URL` on Render points to `https://15.206.246.11` (your AWS backend) so linked-device credentials are backed up in PostgreSQL and survive Render restarts/redeploys.

## 2. Connect AWS Backend

Add these to `backend/.env` on AWS (no extra npm packages needed on AWS):

```env
WA_BRIDGE_URL=https://yash-honda-whatsapp-bridge.onrender.com
WHATSAPP_BRIDGE_SECRET=<same-secret-as-render>
```

The AWS backend automatically pings `${WA_BRIDGE_URL}/health` every 10 minutes so the Render free-tier service stays warm while active.

## 3. Link WhatsApp

Open **Setup → WhatsApp Triggers** in the dashboard and click **Link WhatsApp (QR)**, then scan with **WhatsApp → Settings → Linked Devices → Link a Device**.
