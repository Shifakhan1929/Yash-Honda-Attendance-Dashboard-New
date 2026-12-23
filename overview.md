# Project Integrations & Accounts Overview

**Last Updated:** 2026-12-18  
**Project:** Yash Honda & Hairport Attendance Dashboard (`MyAtt`)

This document tracks all **Frontend** and **Backend** integrations, hosting providers, links, server details, device IDs, and owner/admin accounts so you always have a clear picture of what is connected and which ID/email/phone each service runs on.

---

## 1. Code & Frontend Integrations

### GitHub (Source Code & Version Control)
- **Repository Link:** https://github.com/Shifakhan1929/Yash-Honda-Attendance-Dashboard-New
- **Account / Owner ID:** `Shifakhan1929`
- **Active Branches:**
  - `main` — Production branch (auto-deploys to Vercel)
  - `attendance-dashboard-ankur` — Active development branch

### Vercel (Frontend Hosting)
- **Live Custom Domain:** https://yhhpams.swaniki.com
- **Vercel App Link:** https://yash-honda-attendance-dashboard-new.vercel.app
- **Config File:** `frontend/vercel.json`
- **API Rewrite / Proxy:** All `/api/*` requests are forwarded to `https://15.206.246.11/api/*`

### Real-Time Live Updates (WebSocket)
- **WebSocket Endpoint:** `wss://15.206.246.11`
- **Config File:** `frontend/src/hooks/useAttendanceSocket.js`

### PWA & Android App Wrapper (TWA / Bubblewrap)
- **Web App Manifest:** `frontend/public/manifest.webmanifest`
- **Service Worker:** `frontend/public/sw.js`
- **Android TWA Config:** `android-twa/twa-manifest.json`
- **Android Package ID:** `com.yashhonda.attendance`
- **App Name:** `MyAtt`

---

## 2. Backend & Infrastructure Integrations

### AWS EC2 (Main Backend API Server)
- **Server IP / Endpoint:** `https://15.206.246.11`
- **SSH Username:** `ubuntu`
- **Private Key File:** `yash-honda-key.pem` (in project root)
- **Backend Directory on Server:** `/home/ubuntu/backend`
- **PM2 Process Name:** `yash-honda-backend`

### PostgreSQL Database
- **Production (AWS EC2):**
  - **Host & Port:** `127.0.0.1:5432`
  - **Database Name:** `attendance_db`
  - **Database User ID:** `yash_admin`
- **Local Development (`.env.local`):**
  - **Host & Port:** `localhost:5433`
  - **Database Name:** `yash_honda_attendance`
  - **Database User ID:** `postgres`

### Render (WhatsApp Bridge Service — Baileys)
- **Live Render URL:** https://yash-honda-attendance-dashboard-new.onrender.com
- **Render Service Name:** `yash-honda-whatsapp-bridge` (Region: Singapore)
- **Config File:** `render.yaml` (`whatsapp-bridge/` folder)
- **WhatsApp Session Key:** `default`
- **Connected WhatsApp Number:** `917019996099` (Display Name: `Swaniki`, Status: `WORKING`)

### PWA Web Push Notifications (VAPID)
- **VAPID Subject / Contact Email:** `mailto:admin@yashhonda.com`
- **Keys Location:** Stored in `/home/ubuntu/backend/.env.local` (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`)

### Biometric Machine Integration (eSSL / ADMS Cloud Push)
- **Push Endpoints:** `/iclock/cdata` and `https://15.206.246.11/api/biometrics/push` (`backend/api/biometrics/push.js`)
- **Registered Biometric Devices:**
  - **Device ID:** `DEV-BKU7192160271`
  - **Serial Number:** `BKU7192160271`
  - **Device Name:** `HAIRPORT`
  - **Type:** `essl`
  - **Branch Location:** `Hairport Salunke Vihar`
  - **Status:** `active`

---

## 3. Platform Organizations & Admin User IDs

### Organization Keys (`organizations` table)
- `yashhonda`
- `hairport`
- `investment`

### Privileged Accounts (`provisioned_users` table)
| Role | Name | User ID (`user_key`) | Phone / Login | Location |
| :--- | :--- | :--- | :--- | :--- |
| `SUPER_ADMIN` | Shifa Khan | `superadmin_7898300973` | `7898300973` | HQ |
| `SUPER_ADMIN` | Ankur Jaiswal | `superadmin_9686663717` | `9686663717` | HQ |
| `Owner` | Sheel Gupta | `ADMIN-9822000002-5479` | `9822023934` | All Branches |
| `Admin` | Swati Kalaskar | `phone_9730066215` | `9730066215` | Hairport Salunke Vihar |
| `Manager` | Meilan Sm Sv | `phone_9890336703` | `7767955245` | Hairport Salunke Vihar |

### Employee Accounts
- Employees log in using their registered mobile number.
- User ID format: `phone_<mobile>` (linked to `punc_<machine_id>`).

---

> **Security Note:** Passwords, JWT secrets, private SSH/VAPID keys, and bridge shared secrets are stored only in server environment files and are intentionally omitted from this document.
