# Yash Honda Attendance Dashboard - Cleanup & Migration Audit Report

**Date:** November 17, 2026  
**Auditor:** Senior React Engineer  
**Scope:** Frontend Codebase Audit (`frontend/src/`, `root`, build configuration, data dependencies)

---

## 1. Build & Compilation Status

### Current Status: **Passing**
- `npm run build` at root: **SUCCESS** (54 modules transformed, output in `frontend/build/`).
- `cd frontend && npm run build`: **SUCCESS** (Vite build completes in ~650ms, 0 errors, 0 warnings).
- Parity Test Suite (`npm run test`): **32 / 32 PASSING**.
- State Invariant Suite (`npm run verify`): **9 / 9 PASSING**.

### Potential Build & Configuration Risks Identified
1. **Duplicate Dependencies:** `react`, `react-dom`, `@vitejs/plugin-react`, and `vite` are declared identically in both the root `package.json` and `frontend/package.json`. Under npm workspaces, dependencies for the frontend should live cleanly in `frontend/package.json`.
2. **Missing Node Engine / NVM Configuration:** The repository lacks an `.nvmrc` file pinning Node to version 22, and root engines specify `>=20.0.0` without strict workspace alignment.
3. **External CDN Script Injection for Excel:** `frontend/src/utils/excelService.js` dynamically injects CDN script tags (`https://cdnjs.cloudflare.com/ajax/libs/exceljs/...` and `xlsx.full.min.js`) into the DOM at runtime. If the user is offline or the CDN is unreachable, Excel export falls back or fails silently.
4. **Build Script coupling:** Root `scripts/build.js` copies legacy files into `frontend/build/legacy/`. Since legacy is slated for removal, this coupling will be eliminated in Step 1.

---

## 2. Unused Files & Unused Exports

### Dead / Obsolete Files (Scheduled for Deletion in Step 1)
- `legacy/` (entire folder: `dashboard-v1.html`, `dashboard-consolas.html`, `audit_engine.js`, `archive/`, `Attendence Data/`, etc.)
- `scratch/` (temporary development scratch scripts)
- `frontend/build/` (build artifact folder, should not be committed)
- `.vercel/` (Vercel CLI cache folder)
- `.vercelignore` (Vercel-specific deployment ignore)
- `vercel.json` (Vercel-specific hosting configuration)
- `api/` (root Vercel Serverless Function bridges: `health.js`, `state.js`, `ingest.js`, `cron/lock-periods.js`, `users/reset-password.js`)
- `scripts/verify-hashes.js` (legacy SHA-256 verification script)
- `scripts/anonymize-demo-data.js` (one-off seed anonymizer script)

### Unused Exports within `frontend/src`
The following exports exist in utility files but are not imported or consumed by any React component in `frontend/src`:
- `computeDepartmentStats` in `src/utils/attendanceCalculations.js` (used only in test scripts)
- `SYSTEM_DATE` in `src/utils/constants.js`
- `YASH_APPROVER_CONFIG_KEY` in `src/utils/constants.js`
- `WHATSAPP_CONFIG_KEY` in `src/utils/constants.js`
- `LOGGED_IN_EMP_KEY` in `src/utils/constants.js`
- `formatMasterDate` in `src/utils/dateHelpers.js` (used only in test scripts)
- `parseDateRobust` in `src/utils/dateHelpers.js` (used only in test scripts)
- `getIstCutoffUtcMs` in `src/utils/dateHelpers.js` (used only in test scripts)
- `isDatePastLockWindowClient` in `src/utils/dateHelpers.js` (used only in test scripts)
- `calculateGraceTime` in `src/utils/dateHelpers.js` (used only in test scripts)
- `formatHoursToHoursMins` in `src/utils/dateHelpers.js` (used only in test scripts)
- `ensureExcelJs` in `src/utils/excelService.js`

*Note: These utility functions are preserved for test characterization and will not be deleted without explicit approval.*

---

## 3. Inventory of Globals, Storage, and Logging

### (a) `window.*` Globals (17 occurrences)
1. **`window.print()`**:
   - `src/components/ess/BankGradePayslipModal.jsx` (Line 40) - Native browser print trigger for payslip generation.
2. **`window.DEFAULT_YASH_DEPARTMENTS`**:
   - `src/context/OrgStoreContext.jsx` (Lines 22, 23, 66) - Fallback initialization when localStorage is empty.
3. **`window.DEFAULT_HAIRPORT_DEPARTMENTS`**:
   - `src/context/OrgStoreContext.jsx` (Lines 25, 26) - Fallback initialization for Hairport brand.
4. **`window.orgStore`**:
   - `src/context/OrgStoreContext.jsx` (Lines 103, 106) - Exposes org state globally for iframe communication (`ceo-bento-glance.html`).
5. **`window.addEventListener` / `window.removeEventListener`**:
   - `src/layouts/MainLayout.jsx` (Lines 61, 62) - Global keyboard shortcut listeners (e.g., `Cmd+K` / `Ctrl+K`).
6. **`window.ExcelJS` / `window.XLSX`**:
   - `src/utils/excelService.js` (Lines 7, 8, 13, 20, 21, 26) - Resolves runtime CDN script handles.

### (b) `localStorage` Access (34 occurrences across 7 files)
Direct reads/writes to `localStorage` currently bypass any service abstraction:

| Key Name / Constant | File Location | Purpose |
|---|---|---|
| `YASH_DEPT_MATRIX_REQUESTS_KEY` (`yashAttSuite.v1.deptMatrixRequests`) | `RegularizationModal.jsx`, `ApprovalQueueModal.jsx`, `ChangeRequestModal.jsx` | Attendance change and regularization request queue |
| `PROVISIONED_USERS_KEY` (`yash_provisioned_users_v2`) | `AuthContext.jsx` | List of credentialed user accounts & hashed/plain passwords |
| `CURRENT_USER_KEY` (`yash_active_user_v2`) | `AuthContext.jsx` | Currently logged-in user profile & role |
| `RBAC_CONFIG_KEY` (`yash_rbac_config_v2`) | `AuthContext.jsx` | Dynamic role-permission matrix overrides |
| `ORG_STORE_KEY` (`yashAttSuite.v5.orgs`) | `OrgStoreContext.jsx` | Master multi-brand organization state |
| `yashAttSuite.v4.orgs` / `yashAttSuite.v3.orgs` | `OrgStoreContext.jsx` | Migration fallback for previous schema versions |
| `SELECTED_MONTH_KEY` (`yash_selected_month_idx`) | `OrgStoreContext.jsx` | Active month index (0 = Jan, 9 = Oct) |
| `ORG_SEL_KEY` (`yash_active_org_key`) | `OrgStoreContext.jsx` | Active organization identifier (`yashhonda`, `hairport`, `investment`) |
| `READABILITY_MODE_KEY` (`yash_readability_mode`) | `PreferencesContext.jsx` | Visual display size (`small`, `standard`, `comfort`, `large`) |
| `DARK_MODE_KEY` (`yash_theme_dark`) | `PreferencesContext.jsx` | Theme mode (`dark`, `light`) |
| `yash_pref_mom_expanded` | `PreferencesContext.jsx` | Header Month-over-Month dropdown state |
| `yash_pref_topmovers_expanded` | `PreferencesContext.jsx` | Header Top Movers dropdown state |
| `ATTENDANCE_RULES_KEY` (`yash_attendance_rules_v2`) | `RulesContext.jsx` | Shift rules, grace minutes, late thresholds |

### (c) `console.*` Calls (17 occurrences)
- `src/api/apiClient.js` (5 warnings: health, state fetch, state sync, ingest, password reset)
- `src/context/AuthContext.jsx` (2 warnings: loading & saving provisioned users)
- `src/context/OrgStoreContext.jsx` (2 warnings: loading & saving org store)
- `src/context/RulesContext.jsx` (1 warning, 1 error: parse and save rules)
- `src/layouts/Header.jsx` (1 error: export payroll failure)
- `src/pages/AdminPanelPage.jsx` (3 errors: file ingest, rules save, password reset)
- `src/pages/MusterMatrixPage.jsx` (1 error: payroll export)
- `src/utils/excelService.js` (1 warning: fallback from ExcelJS to XLSX)

---

## 4. The 10 Largest Components

| # | Component / File | Lines | Size | Core Responsibility |
|---|---|---|---|---|
| 1 | `AdminPanelPage.jsx` | 900 | 47.2 KB | System governance dashboard: shift rules, grace policies, RBAC permission matrix, user account management, and database status indicators. |
| 2 | `ExecutiveMusterPage.jsx` | 812 | 39.9 KB | Executive Day-wise 31-day operational matrix with synchronized horizontal scrolling (`h-sync-scroll`), consolidated company metric cards, and department grids. |
| 3 | `MusterMatrixPage.jsx` | 721 | 39.6 KB | Monthly muster grid view featuring department accordion headers, employee attendance markers, summary counts (P, A, HD, WO, Late, TPD), and Excel export triggers. |
| 4 | `CompanyProfileModals.jsx` | 507 | 25.4 KB | Multiple company administrative dialogs: Company Profile configuration, Facility / Branch location editor, and Executive Overview preferences. |
| 5 | `EmployeePortalPage.jsx` | 432 | 24.8 KB | Employee Self-Service (ESS) portal: individual monthly attendance ledger, shift time punch details, and regularization request submissions. |
| 6 | `FullScreenLoginScreen.jsx` | 392 | 14.4 KB | User authentication portal: quick demo persona switcher (Owner, CEO, Admin, HR, Ops, Auditor, Employee) and mobile/PIN login with mandatory password reset prompt. |
| 7 | `OrgStoreContext.jsx` | 343 | 11.2 KB | Central state store managing multi-organization datasets, month selection, active organization switching, and bidirectional iframe sync for the CEO Bento page. |
| 8 | `StaffMasterModal.jsx` | 281 | 14.2 KB | Employee directory modal: searchable and paginated employee list, salary display, credential management, and quick editing links. |
| 9 | `Header.jsx` | 270 | 12.8 KB | Top application navigation bar: organization switcher, month selector, search/command palette trigger, text zoom controls, role pills, and live IST clock. |
| 10 | `excelService.js` | 266 | 10.9 KB | Client-side spreadsheet generation and ingestion utility: builds stylized Excel muster workbooks with color-coded status badges and Sunday columns. |

---

## 5. Potential Bugs / Architectural Debt to Monitor

1. **Client-side Password Storage:** `AuthContext.jsx` stores all user passwords in plain or mock string format in `localStorage`. This is intentional for demo/offline mode, but must be replaced by a secure auth server later.
2. **Dynamic Script Tag Injection:** `excelService.js` loads third-party CDN scripts via DOM manipulation. If network connectivity is lost, styled export can fail.
3. **Iframe State Coupling:** `OrgStoreContext.jsx` updates `window.orgStore` on every render for `ceo-bento-glance.html`. In Step 5, this will be encapsulated inside `services/orgService.js`.

---

## 6. Execution Plan (Step-by-Step)

```
[Step 0: Audit & Plan] -> (CURRENT TURN - No code changes)
        │
[Step 1: Remove Dead Weight] -> Delete legacy/, scratch/, .vercel*, api/ bridges, etc.
        │
[Step 2: Green Build] -> Unify dependencies in frontend/, add .nvmrc (Node 22) & engines
        │
[Step 3: Tooling] -> Add ESLint flat config + Prettier, fix lint errors, add lint/format/test scripts
        │
[Step 4: Safety Net] -> Vitest setup + convert existing tests + add characterization tests
        │
[Step 5: Data Access Layer] -> Create src/services/ and replace window/localStorage globals with imports
        │
[Step 6: Split Big Files] -> Incrementally split AdminPanelPage, ExecutiveMusterPage, MusterMatrixPage, CompanyProfileModals (1 per commit)
        │
[Step 7: Final] -> Update README, finalize CLEANUP_REPORT.md with security issues for backend phase
```

Each step will be verified with `npm install` (if needed), `npm run build`, and test suite execution, followed by a dedicated git commit and stopping for user confirmation.
