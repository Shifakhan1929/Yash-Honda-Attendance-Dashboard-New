# Yash Honda Dealership — Dynamic QR Mobile Attendance Architecture
## Anti-Spoof, Zero-Biometric, Zero-Local-Network Attendance Specification

> **Target Environment:** Multi-Facility Automobile Dealership (*Showrooms, Workshops, PDI Hubs*)  
> **Key Constraints:** No Office Wi-Fi, No Selfie/Face Capture, No Bluetooth Beacons/NFC tags.  
> **Budget Target:** Under ₹3,000 INR per facility terminal.

---

## 1. Executive Summary & Problem Analysis

### 1.1 The Client Requirement
Enable smartphone-carrying employees to log their daily attendance upon entering the dealership premises by scanning an on-site screen, while preventing:
1. **Remote Punching:** Employees marking attendance from home, in traffic, or outside the branch.
2. **WhatsApp Proxying:** An on-site employee photographing a QR code and sending it to a late colleague.
3. **Buddy Punching:** One employee using a single phone to punch on behalf of several colleagues.
4. **GPS Spoofing:** Employees using Android "Fake GPS" or mock-location apps to spoof branch coordinates.

### 1.2 The Flaw in "Static QR + Geofence"
A static QR code (pointing to a static redirect URL or gateway) possesses zero proof of physical proximity. 
* Any employee can take a high-res photo or bookmark the URL once.
* Combining the bookmarked URL with an Android Mock Location app enables an employee to punch in from home with zero physical presence.

---

## 2. The "Triple-Lock" Foolproof Architecture

To guarantee authentic physical presence without relying on office Wi-Fi, facial recognition, or Bluetooth hardware, the system enforces three synchronized locks:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   PHYSICAL WALL DISPLAY TERMINAL                       │
│        (Mounted at entrance • Generates rolling QR every 15s)          │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │  Scanned via PWA Camera
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                      EMPLOYEE SMARTPHONE PWA                           │
│                                                                        │
│   [Lock 1] Dynamic TOTP Nonce (Expires in 15s • Burned on Scan)        │
│   [Lock 2] Hardware Device Binding (1 Phone = 1 Punch ID)              │
│   [Lock 3] Anti-Mock Geofencing (Accuracy & Telemetry Anomaly Check)   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │  Encrypted Payload via Cellular Data
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     CLOUD ATTENDANCE VALIDATOR                         │
│   1. Verifies cryptographic signature & timestamp (< 15 seconds)       │
│   2. Checks single-use cache (rejects if nonce already used)           │
│   3. Verifies GPS falls within facility geofence polygon (50m)         │
│   4. Validates hardware WebCrypto public key against Employee Master   │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. The 3 Security Pillars in Detail

### Pillar 1: 15-Second Rolling Cryptographic QR (Eliminates Remote Sharing)
* **How It Works:** The entrance screen runs a dedicated terminal view that calculates a Time-based One-Time Password (TOTP) or HMAC-SHA256 token derived from:
  $$\text{Token} = \text{HMAC-SHA256}(\text{Facility Secret Key}, \lfloor\text{Timestamp}/15\rfloor) + \text{Unique Nonce}$$
* **WhatsApp Resistance:** By the time an employee snaps a photo of the QR code, opens WhatsApp, sends it, and the recipient downloads and scans it on another screen, the 15-second window has expired.
* **Single-Use Burn:** The moment a token is scanned and verified by the server, its nonce is permanently blacklisted in a fast in-memory key-value cache (e.g. Cloudflare KV or Redis with a 60-second TTL). Two people scanning the exact same frame cannot both be validated.

### Pillar 2: WebCrypto Hardware Device Binding (Eliminates Buddy Punching)
* **How It Works:** When an employee first logs into the PWA with their mobile number, the browser generates an asymmetric cryptographic key pair using the standard **W3C WebCrypto API** (`window.crypto.subtle.generateKey` with ECDSA P-256).
* **Storage:** The private key is non-exportable and sealed inside the phone's hardware-backed `IndexedDB`. The public key is registered with the employee's profile in the Dealership Database.
* **Enforcement:** Every attendance punch is cryptographically signed by the device's private key.
* **Result:** **1 Phone = 1 Employee.** An employee cannot log out and punch for multiple coworkers on a single phone without triggering an administrative device unbinding authorization.

### Pillar 3: Anti-Mock Geofencing (Eliminates Fake GPS Apps)
Since employees use their personal cellular connections (Jio/Airtel/Vi), the client-side telemetry inspects native browser geolocation indicators that mock-location apps fail to fake:

1. **Accuracy Variance Inspection (`coords.accuracy`):**
   * Real indoor smartphone GPS under cellular towers exhibits physical variance (typically **8m – 35m**).
   * Mock GPS apps typically supply hardcoded static values (e.g. exactly `0.0m`, `1.0m`, or `5.0m`). Punches with zero variance or unnatural precision are automatically flagged or rejected.
2. **Altitude & Speed Sanity Check:**
   * Pune and Chakan dealerships sit at approximately **550m – 575m** above sea level. Fake GPS apps default altitude to `0`. A simple threshold check flags altitude discrepancies.
3. **Hardware Clock vs. GPS Epoch (`position.timestamp` vs `Date.now()`):**
   * Mock location apps inject simulated location fixes that introduce micro-second epoch discrepancies relative to system uptime.

---

## 4. Hardware Deployment Options (Target: ~₹3,000 INR per Facility)

For Yash Honda's 6 operational facilities, here is the hardware procurement matrix tailored to the sub-₹3,000 budget:

| Option | Hardware Model | Unit Cost (INR) | Connectivity | Pros & Suitability |
| :--- | :--- | :--- | :--- | :--- |
| **A. Refurbished 7" Tablet (Recommended)** | Lenovo Tab M7 / E7, Samsung Tab 3/4 Lite, Alcatel 1T 7 | **₹2,200 – ₹2,800** | Wi-Fi / Hotspot | **Best Overall:** Clean, standalone screen. Mounts on wall with an acrylic bracket. Zero coding; runs PWA directly in Chrome. |
| **B. Budget Android 4G Smartphone** | JioPhone Next, Itel A23 Pro, Lava Z21 *(Refurbished / Open Box)* | **₹2,500 – ₹3,100** | **Built-in 4G SIM** | **Best for No Wi-Fi:** Comes with its own 4G cellular slot. Completely self-sufficient at entrances with zero network infrastructure. |
| **C. Android TV Box + Old Monitor** | X96 Mini / MXQ Pro 4K TV Box | **₹1,800 – ₹2,300** | Wi-Fi / Hotspot | **Lowest Cost:** Ideal if the dealership has an older unused desktop monitor or reception screen lying in storage. |
| **D. ESP32-S3 Smart IoT Display** | Sunton ESP32-S3 3.5" IPS Display Module | **₹1,900 – ₹2,400** | Wi-Fi | **Dedicated Appliance:** No consumer OS. Microcontroller boots in 1 second, fetches rolling QR, and renders it on screen. |

### Dealership Procurement Budget for All 6 Facilities
* **6 × Refurbished 7" Tablets or JioPhone Next Units:** $6 \times ₹2,700 \approx \mathbf{₹16,200}$
* **6 × Wall Mount Brackets & 3M VHB Tape:** $6 \times ₹250 \approx \mathbf{₹1,500}$
* **6 × Continuous 5V USB Chargers & Cables:** $6 \times ₹200 \approx \mathbf{₹1,200}$
* **Total Enterprise Hardware Outlay:** **~₹18,900 INR total** *(for all 6 branches combined)*

---

## 5. Employee Experience Workflow

```
[Arrival] ──► [Open PWA] ──► [Tap "Mark Attendance"] ──► [Scan Screen QR] ──► [Instant Success]
  (0 sec)        (1 sec)              (0.5 sec)               (0.5 sec)          (Haptic + Green)
```

1. **Step 1:** Employee arrives at the entrance of Pune Main, Central Workshop, Chakan, Hadapsar, Pimpri, or PCMC.
2. **Step 2:** Opens the Yash Honda PWA on their smartphone.
3. **Step 3:** Taps the prominent **"Mark Attendance"** button. The camera viewfinder opens.
4. **Step 4:** Points camera at the wall-mounted screen displaying the current 15-second rolling QR code.
5. **Step 5:** Within 400 milliseconds:
   * The app reads the rolling token.
   * Grabs the device's native GPS coordinates.
   * Signs the payload with the device's hardware WebCrypto key.
   * Dispatches the payload to the attendance API over cellular data.
6. **Step 6:** Phone vibrates with a haptic chime and green badge:  
   *`"Punched In — 09:28 AM (On Time) • Pune Central Workshop"`*

---

## 6. Facility Geofence Coordinates Specification

Configured in `Setup -> Rules` for Yash Honda's 6 locations:

| Facility Code | Facility Name | Target Latitude | Target Longitude | Radius Allowed |
| :--- | :--- | :--- | :--- | :--- |
| `HON-PN-01` | Pune Main Showroom & HQ | 18.5314° N | 73.8298° E | 50 meters |
| `HON-PN-02` | Central Service Workshop (MIDC) | 18.6298° N | 73.8124° E | 60 meters |
| `HON-CK-03` | Chakan Two-Wheeler Hub | 18.7598° N | 73.8587° E | 50 meters |
| `HON-HD-04` | Hadapsar Express Outlet | 18.5089° N | 73.9259° E | 50 meters |
| `HON-PM-05` | Pimpri Modern Service Center | 18.6279° N | 73.8009° E | 50 meters |
| `HON-LG-06` | PCMC Logistics & Spares Hub | 18.6752° N | 73.8821° E | 75 meters |

---

## 7. Implementation Architecture in Existing Dashboard

To integrate this directly into `dashboard-v1.html`:
1. **Wall Terminal Route:** `dashboard-v1.html#terminal?loc=Workshop`
   * Displays full-screen dealership branding, branch name, live clock, and auto-refreshing QR canvas every 15 seconds.
2. **In-App Mobile Viewfinder:** `dashboard-v1.html#scanner`
   * Integrated HTML5 QR scanner (`html5-qrcode` or WebRTC camera stream) in the Employee Portal view.
3. **Attendance State Synchronization:**
   * Successful punch automatically updates the employee's status in `yashAttSuite`, recalculating the Day-wise view, Department Matrix, and Muster Roll live.
