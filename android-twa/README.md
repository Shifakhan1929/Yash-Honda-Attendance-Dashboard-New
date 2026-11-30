# Yash Honda Attendance — PWA & Android TWA (Bubblewrap) Guide

## 1. Overview
The Android app (`com.yashhonda.attendance`) packages the existing **Yash Honda Attendance** PWA as a **Trusted Web Activity (TWA)** using Google's Bubblewrap CLI. It shares the exact same production HTTPS URL, backend APIs, authentication, and RBAC rules — no separate Android backend is used.

`android-twa/twa-manifest.json` is the **only** app file this repository contains. It is Bubblewrap's input config; the Android Gradle project, the signing keystore and the APK/AAB are generated on a build machine and are deliberately **not** committed (see `.gitignore`).

> **Before the first Play Store release:** `host`, `iconUrl`, `maskableIconUrl`, `webManifestUrl` and `fullScopeUrl` currently
> point at the Vercel domain `yash-honda-attendance-dashboard-new.vercel.app`. That is fine for testing, but a published
> app must be verified against a domain **the client owns** (for example `attendance.yashhonda.com`). If the app ships
> against a Vercel project you control and that project is later transferred or deleted, Digital Asset Links verification
> breaks permanently and every installed copy shows a Chrome address bar. Change those 5 values, redeploy the frontend,
> then re-run `bubblewrap update` before release.

Location delegation (`features.locationDelegation`) is **disabled on purpose**: the web app never calls
`navigator.geolocation`, so enabling it would only add an unnecessary Android location permission prompt and a
Play Console declared-permissions review.

---

## 2. Build Machine Prerequisites

| Requirement | State on this machine | Action needed |
|---|---|---|
| **JDK 17 or 21** | Java **24.0.1** is installed | Android Gradle Plugin does **not** support JDK 24 and `bubblewrap build` will fail — install JDK 17 or 21 and point `JAVA_HOME` at it |
| **Android SDK** | Present at `%LOCALAPPDATA%\Android\Sdk` | none |
| **Bubblewrap CLI** | **Not installed** | `npm install -g @bubblewrap/cli` |

`keytool` ships with the JDK, so the keystore step below works as soon as a supported JDK is in place.

---

## 3. Generate Release Signing Keystore (One-Time, Keep Private)
**Never commit `.keystore` / `.jks` files or passwords to GitHub.** (They are already excluded in `.gitignore`.)

```powershell
cd android-twa
keytool -genkey -v -keystore release.keystore -alias yash-honda-release -keyalg RSA -keysize 2048 -validity 10000
```

Extract your **SHA-256 certificate fingerprint**:
```powershell
keytool -list -v -keystore release.keystore -alias yash-honda-release
```
Copy the `SHA256:` fingerprint (format: `AA:BB:CC:...`).

> **Back up `release.keystore` and its passwords** to a password manager *and* an offline copy.
> If this file is lost you can never publish an update to that Play Store listing again — you would have to ship a new app
> under a new package id and every existing user has to reinstall. It must never enter git (`*.keystore` / `*.jks` are
> already ignored).

---

## 4. Configure the Production Domain & Digital Asset Links
1. Set `host` in `android-twa/twa-manifest.json` to the **client-owned** HTTPS domain, then update `iconUrl`,
   `maskableIconUrl`, `webManifestUrl` and `fullScopeUrl` to the same host (Bubblewrap uses them to download the app
   icon and your web manifest).
2. Paste the SHA-256 fingerprint from section 3 into `frontend/public/.well-known/assetlinks.json`. The file is already
   in the repo and is copied into the build verbatim — it holds a placeholder today, so verification currently fails
   by design:
   ```json
   [
     {
       "relation": ["delegate_permission/common.handle_all_urls"],
       "target": {
         "namespace": "android_app",
         "package_name": "com.yashhonda.attendance",
         "sha256_cert_fingerprints": [
           "<PASTE_YOUR_ACTUAL_SHA256_FINGERPRINT_HERE>"
         ]
       }
     }
   ]
   ```
3. Deploy the frontend, then confirm the file is really served — `frontend/vercel.json` rewrites `/` to `index.html`,
   and static files normally win, but verify rather than assume:
   ```powershell
   curl.exe -sI https://<domain>/.well-known/assetlinks.json
   ```
   Expect `200` and `content-type: application/json`. If you get `text/html`, the SPA fallback is intercepting it and
   needs an explicit exception.
4. Verify the statement list:
   `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://<domain>&relation=delegate_permission/common.handle_all_urls`
   It must return your `package_name` and fingerprint.

> If you enable **Play App Signing** (Play Console re-signs your bundle), Google's certificate fingerprint differs from
> your upload key. Add Google's SHA-256 as a **second entry** in `sha256_cert_fingerprints`, otherwise the released app
> shows a Chrome address bar even though your local debug build looks correct.

---

## 5. Initialize, Update & Build APK / AAB with Bubblewrap
```powershell
cd android-twa

# 1. Generate / update Android Gradle project from twa-manifest.json
bubblewrap update

# 2. Build Release APK & Google Play Android App Bundle (AAB)
bubblewrap build

# 3. Optional: Build Debug APK for local USB testing via Gradle
.\gradlew.bat assembleDebug
```
Outputs:
- Signed Release APK: `android-twa/app-release-signed.apk`
- Signed Release AAB: `android-twa/app-release-bundle.aab`
- Debug APK: `android-twa/app/build/outputs/apk/debug/app-debug.apk`

Install on a connected Android device:
```powershell
adb install android-twa/app-release-signed.apk
```

### Play Console requirements (2026)
Publishing is not just an AAB upload:
- One-time **$25** developer registration fee; identity verification takes 1–3 days.
- **Personal** accounts must run a closed test with **at least 12 testers for 14 continuous days** before applying for
  production access. Registering as an **organisation** avoids this gate.
- The build must target Play's current required API level — always use an up-to-date Bubblewrap, which generates the
  `targetSdkVersion` in `app/build.gradle`.
- A **privacy policy URL** is mandatory for an app that handles employee and attendance data.

---

## 6. Physical Android Device Verification Checklist
- [ ] `adb install` the signed APK on a **physical** device (asset-link verification is unreliable on emulators)
- [ ] Launch: **no Chrome address bar** anywhere on screen — this is the single proof that Digital Asset Links passed
- [ ] No location permission prompt appears (delegation is intentionally disabled)
- [ ] Login → Admin Dashboard → Employee Portal → Setup subtabs → Device Status → attendance matrices all render
- [ ] Lock the screen for 30+ minutes, then resume: session expiry / `token_version` invalidation behaves correctly
- [ ] Hardware and gesture **Back** match browser Back; Back from the login screen exits cleanly
- [ ] Airplane mode: `/offline.html` appears and queued mutations are not silently lost
- [ ] Rotate to landscape at a narrow width: the header does not overflow or clip
