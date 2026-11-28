# Yash Honda Attendance — PWA & Android TWA (Bubblewrap) Guide

## 1. Overview
The Android app (`com.yashhonda.attendance`) packages the existing **Yash Honda Attendance** PWA as a **Trusted Web Activity (TWA)** using Google's Bubblewrap CLI. It shares the exact same production HTTPS URL, backend APIs, authentication, and RBAC rules—no separate Android backend is used.

Location delegation (`features.locationDelegation.enabled: true`) is configured in `android-twa/twa-manifest.json` so Virtual Attendance GPS permission prompts work seamlessly inside the TWA.

---

## 2. Prerequisites (Verified Locally)
- **Java JDK**: Installed (`java -version` -> Java 24.0.1, includes `keytool`)
- **Android SDK**: Installed at `%LOCALAPPDATA%\Android\Sdk`
- **Bubblewrap CLI**: Install globally once on your build machine:
  ```bash
  npm install -g @bubblewrap/cli
  ```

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

---

## 4. Configure Production Domain & Digital Asset Links
1. Replace `YOUR_PRODUCTION_DOMAIN_HERE` in `android-twa/twa-manifest.json` with your production HTTPS domain (for example, `attendance.yashhonda.com`).
2. Update `frontend/public/.well-known/assetlinks.json`:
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
3. Deploy the frontend so `https://<your-domain>/.well-known/assetlinks.json` returns `200 OK` with `Content-Type: application/json`.
4. Verify Digital Asset Links using Google's statement list tester or:
   `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://<your-domain>&relation=delegate_permission/common.handle_all_urls`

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

---

## 6. Physical Android Device Verification Checklist
- [ ] Install APK on Android device (`adb install`)
- [ ] Launch app: verify zero Chrome address bar (Digital Asset Links verified)
- [ ] Test Login, Admin Dashboard, Employee Portal, Setup subtabs, Device Status, and Attendance Matrices
- [ ] Test Virtual Attendance GPS permission prompt inside TWA
- [ ] Test hardware/gesture Back button navigation and Logout/session expiry
- [ ] Test Offline fallback page (`/offline.html`) and offline mutation guard
