# MyAtt — Parked Roadmap & Future Optimizations

**Last Updated:** 2026-12-25  
**Status:** Parked (analysis complete — do **not** implement until approved)

---

## 1. Frontend & Speed (Web App)
- [ ] **Auto-generated Tailwind CSS on `npm run build`**
  - Replace the static pre-built `frontend/src/assets/styles/tailwind.min.css` subset so classes like `bg-red-600`, `z-[9999]`, `sm:grid-cols-2`, `lg:grid-cols-3`, `bg-[#eff6ff]` are never missing again.
- [ ] **Lazy-load Admin Panel sub-tabs**
  - Split `AdminPanelPage` (`~569 kB`) so tabs (`GeofenceTab`, `WhatsAppTab`, `NotificationCentreTab`, `DeviceStatusTab`, `ShiftManagementTab`, etc.) load on demand for much faster 4G mobile startup.
- [ ] **Shared `<ActionButton>` & `<ModalShell>` primitives**
  - Reuse shared components (same pattern as `YesNoPill`) so every modal gets guaranteed `z-index`, backdrop, mobile scroll lock, and high-contrast button colors automatically.

---

## 2. 2-Spot Shift Setup (Approved Design — Yash Honda Compact Single-Line Standard)
- [ ] **Per-Employee View (`Employee Master → Edit Employee → Shifts` tab) — `Mock 1`**
  - 3 compact single-line strips:
    1. **Default Pool (Max 3)** clickable chips (auto-match by closest IN punch)
    2. **Day Override** (`Sun–Sat` pills → shift dropdown + `+ Add Override`)
    3. **Weekly Result** preview strip
- [ ] **Bulk Management View (`Setup → Shifts & Timings → Bulk Assignment` sub-tab) — `Mock 4`**
  - Single-row table across all employees with Branch/Dept/Search filters, checkboxes, `Default Pool`, `Day Override`, and `Apply to Selected`.
- [ ] **Shared DB source:** Both views read/write `employee_shifts.applicable_days` (zero extra tables).
- Mockups:
  - [shifts-tab-compact-mocks.html](file:///d:/Downloads/Open%20code/Attendance%20Dashboard%20-%20Shifa/docs/shifts-tab-compact-mocks.html)
  - [shifts-tab-complete-mockup.html](file:///d:/Downloads/Open%20code/Attendance%20Dashboard%20-%20Shifa/docs/shifts-tab-complete-mockup.html)

---

## 3. PagarGuru Reference (Keep for Future Ideas)
- Reference doc: [pagarguru_feature_comparison.md](file:///d:/Downloads/Open%20code/Attendance%20Dashboard%20-%20Shifa/docs/pagarguru_feature_comparison.md)
- Candidates for later:
  - [ ] Named Rule Profiles (`Rule 1`, `Rule 2`, ...) assigned per employee
  - [ ] `2nd & 4th Saturday` weekly off occurrences & `Working HalfDay = Full Salary`
  - [ ] Leave accrual & carry-forward / encashment templates
  - [ ] Optional Selfie + Manager Approval toggle on `Geofenced login & logout`

---

## 4. Infrastructure & Polish (Optional Later)
- [x] Nightly automatic Lightsail `pg_dump` backup to Google Drive (`rclone`, 2:00 AM IST, 30-day retention, verified live 2026-12-25)
- [ ] Optional: Lightsail Automatic Snapshots (full server image)
- [ ] PM2 log rotation (`pm2-logrotate`) + free uptime monitor on `https://15.206.246.11/api/health`
- [ ] Unify `Employee` badge colors inside `frontend/src/components/admin/WhatsAppTab.jsx` to match `NotificationCentreTab.jsx`
- [ ] Small automated tests covering geofencing, duplicate phone checks, and shift resolution

---

## Design Rule (All Yash Honda Products)
- Always prefer **compact, single-line** rows and strips — avoid bulky multi-row cards.
