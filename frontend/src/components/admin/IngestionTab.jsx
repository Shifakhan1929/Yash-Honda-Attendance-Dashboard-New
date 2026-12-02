// Sub-tab 2: Data Ingestion
// Exact UI & interaction replication matching dashboard-v1.html lines 294636-311375 and 509388-512000

import React, { useState, useRef, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../lib/queryClient';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { ORG_OPTIONS, MONTHS, CURRENT_YEAR } from '../../utils/constants';
import { ensureXlsx, ensurePdf, downloadSampleTemplate } from '../../utils/excelService';
import { isCellLockedForEdit, getEmployeeKey } from '../../utils/dateHelpers';
import { postIngest, postState, reconcileBiometrics, importBiometricDat, fetchDatImportBatches, deleteDatImportBatch } from '../../api/apiClient';

export default function IngestionTab() {
  const {
    currentOrgKey,
    switchOrg,
    orgStore,
    setOrgStore,
    activeDepartments,
    selectedMonthIdx,
    selectedYear,
    reloadFromCloud,
    cloudSyncState
  } = useOrgStore();

  const { rules } = useRules();
  const { currentUser } = useAuth();
  const { toast } = useModal();

  // Organization info
  const currentOrgOption = ORG_OPTIONS.find(o => o.key === currentOrgKey) || ORG_OPTIONS[0];
  const orgLabel = currentOrgOption?.label || 'Yash Honda';

  // Ingestion File & Parser State
  const [ingestFile, setIngestFile] = useState(null);
  const [workbook, setWorkbook] = useState(null);
  const [sheetNames, setSheetNames] = useState([]);
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [rawAoa, setRawAoa] = useState([]);
  const [headers, setHeaders] = useState([]);
  const [dayCols, setDayCols] = useState([]);
  const [dayMap, setDayMap] = useState({});
  const [metaCols, setMetaCols] = useState([]);
  const [headerRowIdx, setHeaderRowIdx] = useState(0);

  // Column Mapping State
  const [colMap, setColMap] = useState({
    name: -1,
    punc: -1,
    desig: -1,
    loc: -1,
    dept: -1,
    doj: -1
  });
  const [targetMonthIdx, setTargetMonthIdx] = useState(selectedMonthIdx);
  const [detectedMonthName, setDetectedMonthName] = useState('');

  // Mode: 'delta' | 'replace' | 'append'
  const [importMode, setImportMode] = useState('delta');

  // PDF Preview State
  const [pdfText, setPdfText] = useState('');
  const [pdfAccordionOpen, setPdfAccordionOpen] = useState(false);

  // Hardware Biometric Terminal State (.dat import & reconcile)
  const datFileInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const [datUploading, setDatUploading] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState(null);
  const [deletingBatchId, setDeletingBatchId] = useState(null);
  const [committing, setCommitting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const queryClient = useQueryClient();

  const { data: datBatchesData, isLoading: loadingBatches } = useQuery({
    queryKey: ['datBatches', currentOrgKey],
    queryFn: async () => {
      const res = await fetchDatImportBatches(currentOrgKey);
      return (res && res.ok && Array.isArray(res.batches)) ? res.batches : [];
    },
    staleTime: 60 * 1000
  });
  const datBatches = datBatchesData || [];

  // Parse a day header string into 1..31
  const parseDayHeader = (v) => {
    const s = String(v ?? '').trim();
    const m = s.match(/^(\d{1,2})(?=\s|$)/);
    if (!m) return NaN;
    const n = Number(m[1]);
    return n >= 1 && n <= 31 ? n : NaN;
  };

  // Automated Structure & Day Column Detection
  const detectStructure = (aoa) => {
    const nonEmptyCount = r => (r || []).filter(c => String(c ?? '').trim() !== '').length;

    let foundHeaderRowIdx = -1;
    let bestDayCols = [];
    let bestRun = 0;
    const scanTop = Math.min(aoa.length, 12);

    for (let i = 0; i < scanTop; i++) {
      const run = [];
      (aoa[i] || []).forEach((cell, idx) => {
        if (!isNaN(parseDayHeader(cell))) run.push(idx);
      });
      if (run.length >= 5 && run.length > bestRun) {
        bestRun = run.length;
        bestDayCols = run;
        foundHeaderRowIdx = i;
      }
    }

    if (foundHeaderRowIdx < 0) {
      let best = -1;
      const scanEnd = Math.min(aoa.length, 15);
      for (let i = 0; i < scanEnd; i++) {
        const row = aoa[i] || [];
        const texts = row.filter(c => typeof c === 'string' && c.trim() !== '' && isNaN(Number(c))).length;
        const score = nonEmptyCount(row) + texts;
        if (score > best) {
          best = score;
          foundHeaderRowIdx = i;
        }
      }
    }

    if (foundHeaderRowIdx < 0) foundHeaderRowIdx = 0;

    const detectedHeaders = (aoa[foundHeaderRowIdx] || []).map(c => String(c ?? '').trim());
    const dataRows = aoa.slice(foundHeaderRowIdx + 1).filter(r => nonEmptyCount(r) >= 2);

    let detectedDayCols = bestDayCols.slice();
    if (!detectedDayCols.length) {
      detectedHeaders.forEach((h, idx) => {
        if (!isNaN(parseDayHeader(h))) detectedDayCols.push(idx);
      });
    }

    const daySet = new Set(detectedDayCols);
    const metaIndices = [];
    detectedHeaders.forEach((h, idx) => {
      if (!daySet.has(idx) && h !== '') metaIndices.push(idx);
    });

    const detectedDayMap = {};
    detectedDayCols.forEach((colIdx, i) => {
      const n = parseDayHeader(detectedHeaders[colIdx]);
      detectedDayMap[colIdx] = !isNaN(n) ? n : i + 1;
    });
    detectedDayCols.sort((a, b) => detectedDayMap[a] - detectedDayMap[b]);

    // Score-based autoMap
    const find = (patterns) => {
      let best = -1;
      let bestScore = 1e9;
      for (const idx of metaIndices) {
        const raw = String(detectedHeaders[idx] || '');
        const h = raw.trim().toLowerCase();
        if (!h) continue;
        for (let pi = 0; pi < patterns.length; pi++) {
          if (patterns[pi].test(h)) {
            const score = pi * 100 + raw.length;
            if (score < bestScore) {
              bestScore = score;
              best = idx;
            }
            break;
          }
        }
      }
      return best;
    };

    const nameIdx = find([/^name$/, /^desc$/, /^employee\s*name$/, /^staff(\s*name)?$/, /^emp(\s*name)?$/, /^employee$/, /^staff$/, /name/i]);
    const desigIdx = find([/^desig(ination)?$/, /^desig.*$/, /^post$/, /^title$/, /^role$/, /designation/i, /\bpost\b/i]);
    const deptIdx = find([/^dept(artment)?$/, /^division$/, /^section$/, /^team$/, /^wing$/, /^group$/, /department/i, /dept\b/i]);
    const locIdx = find([/^loc(ation)?$/, /^branch$/, /^site$/, /^place$/, /^facility$/, /^unit$/, /^area$/, /^center$/, /location/i, /branch/i]);
    let puncIdx = find([/^punch\s*(id|no|no\.|number)?$/, /^code$/, /^card\s*(no|id|number)?$/, /^emp(loyee)?\s*id$/, /^pin$/, /^badge$/, /punch/i, /card\s*no/i, /emp.*id/i, /^id$/, /^sl(\s*\.?\s*no)?$/i, /^no$/i]);
    if (puncIdx === nameIdx) puncIdx = -1;

    let dojIdx = find([/^doj$/, /^date\s*of\s*joining$/, /^joining(\s*date)?$/, /^date\s*of\s*birth$/, /^dob$/, /date\s*of\s*join/i, /joining/i]);
    if (dataRows.length) {
      let bestDateCol = -1;
      let bestHits = 0;
      for (const idx of metaIndices) {
        let hits = 0;
        for (let r = 0; r < Math.min(dataRows.length, 15); r++) {
          const s = String(dataRows[r][idx] || '').trim();
          if (/\d{4}-\d{2}-\d{2}|\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|^\d{1,2}\s?[A-Za-z]{3}\w*\s?\d{4}/.test(s)) hits++;
        }
        if (hits >= 2 && hits > bestHits) {
          bestHits = hits;
          bestDateCol = idx;
        }
      }
      if (bestDateCol >= 0 && bestHits > 0) dojIdx = bestDateCol;
    }

    // Auto-detect target month from sheet text / headers
    let monthGuess = selectedMonthIdx;
    let detectedMonthStr = '';
    const fullTextScan = aoa.slice(0, 10).map(r => (r || []).join(' ')).join(' ').toLowerCase();
    MONTHS.forEach((m, mIdx) => {
      if (fullTextScan.includes(m.name.toLowerCase()) || fullTextScan.includes(m.short.toLowerCase())) {
        monthGuess = mIdx;
        detectedMonthStr = m.name;
      }
    });

    setHeaders(detectedHeaders);
    setDayCols(detectedDayCols);
    setDayMap(detectedDayMap);
    setMetaCols(metaIndices);
    setHeaderRowIdx(foundHeaderRowIdx);
    setColMap({
      name: nameIdx,
      punc: puncIdx,
      desig: desigIdx,
      loc: locIdx,
      dept: deptIdx,
      doj: dojIdx
    });
    setTargetMonthIdx(monthGuess);
    setDetectedMonthName(detectedMonthStr || MONTHS[monthGuess]?.name || 'Auto');
  };

  // Process a worksheet from workbook
  const handleSheetSelect = (sheetIdx, wb = workbook) => {
    if (!wb) return;
    const name = wb.SheetNames[sheetIdx];
    setSelectedSheetIdx(sheetIdx);
    const XLSX = window.XLSX;
    if (!XLSX) return;
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', blankrows: false });
    setRawAoa(aoa);
    detectStructure(aoa);
  };

  // Process uploaded Excel / CSV / PDF
  const handleFile = async (file) => {
    if (!file) return;
    setIngestFile(file);

    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    if (isPdf) {
      await handlePdf(file);
      return;
    }

    try {
      const XLSX = await ensureXlsx();
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target.result);
          const wb = XLSX.read(data, { type: 'array' });
          setWorkbook(wb);
          setSheetNames(wb.SheetNames);
          handleSheetSelect(0, wb);
          toast(`Parsed ${wb.SheetNames.length} sheet(s) from ${file.name}`, 'info');
        } catch (err) {
          toast('Could not read Excel/CSV: ' + err.message, 'error');
        }
      };
      reader.readAsArrayBuffer(file);
    } catch (err) {
      toast('Failed to load spreadsheet engine: ' + err.message, 'error');
    }
  };

  // PDF Parser with PDF.js
  const handlePdf = async (file) => {
    try {
      toast('Parsing PDF attendance document…', 'info');
      const pdfjsLib = await ensurePdf();
      const XLSX = await ensureXlsx();
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;

      let extractedFullText = '';
      const allRows = [];

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        const items = textContent.items || [];
        if (!items.length) continue;

        const lines = [];
        items.forEach(item => {
          const str = (item.str || '').trim();
          if (!str) return;
          const y = item.transform[5];
          const x = item.transform[4];
          let matchedLine = lines.find(l => Math.abs(l.y - y) <= 6);
          if (!matchedLine) {
            matchedLine = { y, items: [] };
            lines.push(matchedLine);
          }
          matchedLine.items.push({ str, x });
        });

        lines.sort((a, b) => b.y - a.y);
        lines.forEach(l => {
          l.items.sort((a, b) => a.x - b.x);
          const rowVals = l.items.map(it => it.str);
          extractedFullText += rowVals.join('   ') + '\n';
          allRows.push(rowVals);
        });
      }

      setPdfText(extractedFullText);
      const syntheticWs = XLSX.utils.aoa_to_sheet(allRows);
      const syntheticWb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(syntheticWb, syntheticWs, 'PDF Extracted');
      setWorkbook(syntheticWb);
      setSheetNames(['PDF Extracted']);
      handleSheetSelect(0, syntheticWb);
      toast(`Extracted ${allRows.length} rows across ${pdf.numPages} PDF pages`, 'success');
    } catch (err) {
      toast('PDF extraction failed: ' + err.message, 'error');
    }
  };

  // Build Preview Records from Sheet Data
  const previewRecords = useMemo(() => {
    if (!rawAoa || rawAoa.length < 2) return [];

    const rows = rawAoa.slice(headerRowIdx + 1);
    const keyIdx = [colMap.name, colMap.punc, colMap.dept].find(i => i >= 0) ?? -1;

    const groups = [];
    let cur = null;
    for (const row of rows) {
      if (!row) continue;
      const nonEmpty = row.filter(c => String(c ?? '').trim() !== '').length;
      if (nonEmpty < 1) continue;
      const keyVal = keyIdx >= 0 ? String(row[keyIdx] ?? '').trim() : '';
      if (keyVal !== '' || cur === null) {
        cur = { metaRow: row, rows: [row] };
        groups.push(cur);
      } else {
        cur.rows.push(row);
      }
    }

    if (keyIdx < 0) {
      groups.length = 0;
      for (const row of rows) {
        if (row && row.filter(c => String(c ?? '').trim() !== '').length >= 2) {
          groups.push({ metaRow: row, rows: [row] });
        }
      }
    }

    const pickField = (rList, idx) => {
      if (idx < 0) return '';
      for (const r of rList) {
        const val = String(r[idx] ?? '').trim();
        if (val) return val;
      }
      return '';
    };

    const isCodeToken = s => /^(P|PRESENT|A|ABSENT|WO|SWO|HD|HALF|LT[0-9-]*|EG[0-9-]*|NJ|FLEX|OFF|LOP|OD)$/i.test(s);

    const existingStaffMap = new Map();
    activeDepartments.forEach(d => {
      (d.employees || []).forEach(e => {
        if (e.punc) existingStaffMap.set(String(e.punc).trim().toLowerCase(), e);
        if (e.name) existingStaffMap.set(String(e.name).trim().toLowerCase(), e);
      });
    });

    const records = [];
    for (const g of groups) {
      const name = pickField(g.rows, colMap.name);
      if (!name) continue;

      const punc = pickField(g.rows, colMap.punc);
      const desig = pickField(g.rows, colMap.desig) || 'Staff';
      const loc = pickField(g.rows, colMap.loc) || 'HQ';
      const dept = pickField(g.rows, colMap.dept) || 'GENERAL';
      const doj = pickField(g.rows, colMap.doj);

      const days = {};
      let lateCount = 0;
      let earlyCount = 0;

      g.rows.forEach(r => {
        dayCols.forEach(cIdx => {
          const rawVal = String(r[cIdx] ?? '').trim();
          const dNum = dayMap[cIdx] || (cIdx + 1);
          if (rawVal && rawVal !== '-' && (!days[String(dNum)] || isCodeToken(rawVal))) {
            days[String(dNum)] = rawVal;
            if (/^LT/i.test(rawVal) || /\blate\b/i.test(rawVal)) lateCount++;
            if (/^EG/i.test(rawVal) || /\bearly\b/i.test(rawVal)) earlyCount++;
          }
        });
      });

      const pKey = punc ? String(punc).trim().toLowerCase() : '';
      const nKey = String(name).trim().toLowerCase();
      const existing = (pKey && existingStaffMap.get(pKey)) || existingStaffMap.get(nKey);

      let isDup = false;
      let isDelta = false;
      if (existing) {
        if (importMode === 'append') isDup = true;
        else if (importMode === 'delta') isDelta = true;
      }

      records.push({
        name,
        punc: punc || String(Math.floor(1000 + Math.random() * 9000)),
        desig,
        loc,
        _deptName: dept,
        dept,
        doj,
        days,
        late: lateCount,
        early: earlyCount,
        dayCount: Object.keys(days).length,
        _dup: isDup,
        _delta: isDelta
      });
    }

    return records;
  }, [rawAoa, headerRowIdx, colMap, dayCols, dayMap, activeDepartments, importMode]);

  // Commit Ingest into Database & Org Store
  const handleCommitIngest = async () => {
    if (!previewRecords.length) {
      toast('No records to import.', 'error');
      return;
    }

    const eligible = previewRecords.filter(r => !r._dup);
    if (!eligible.length) {
      toast('No records eligible to import (all marked as duplicates).', 'error');
      return;
    }

    try {
      setCommitting(true);
      toast(`Importing ${eligible.length} records into ${orgLabel}…`, 'info');

      const targetMStr = String(targetMonthIdx);

      // Deep copy existing orgStore
      const updatedStore = JSON.parse(JSON.stringify(orgStore));
      const currentOrg = updatedStore[currentOrgKey] || { departments: [] };
      let deptList = currentOrg.departments || [];

      if (importMode === 'replace') {
        // Build fresh department groups
        const deptMap = {};
        eligible.forEach(r => {
          const dName = (r.dept || 'GENERAL').toUpperCase();
          if (!deptMap[dName]) {
            deptMap[dName] = {
              id: dName.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
              name: dName,
              badgeColor: 'bg-indigo-600',
              count: '0 Members',
              employees: []
            };
          }
          const empObj = {
            sl: deptMap[dName].employees.length + 1,
            punc: r.punc,
            empKey: `punc_${r.punc}`,
            name: r.name,
            desig: r.desig,
            loc: r.loc,
            doj: r.doj,
            phone: '',
            salary: 24000,
            days: { ...r.days },
            monthlyDays: { [targetMStr]: { ...r.days } }
          };
          deptMap[dName].employees.push(empObj);
        });
        Object.values(deptMap).forEach(d => {
          d.count = `${d.employees.length} Members`;
        });
        deptList = Object.values(deptMap);
      } else {
        // Delta Sync or Append
        const staffByPunc = new Map();
        const staffByName = new Map();
        deptList.forEach(d => {
          (d.employees || []).forEach(e => {
            if (e.punc) staffByPunc.set(String(e.punc).trim().toLowerCase(), e);
            if (e.name) staffByName.set(String(e.name).trim().toLowerCase(), e);
          });
        });

        eligible.forEach(r => {
          const pKey = r.punc ? String(r.punc).trim().toLowerCase() : '';
          const nKey = String(r.name).trim().toLowerCase();
          const match = (pKey && staffByPunc.get(pKey)) || staffByName.get(nKey);

          if (match && importMode === 'delta') {
            match.monthlyDays = match.monthlyDays || {};
            const mDays = { ...(match.monthlyDays[targetMStr] || match.days || {}) };

            Object.keys(r.days || {}).forEach(d => {
              mDays[d] = r.days[d];
            });

            match.monthlyDays[targetMStr] = mDays;
            match.days = mDays;
            if (r.desig && !match.desig) match.desig = r.desig;
            if (r.loc && !match.loc) match.loc = r.loc;
            if (r.doj && !match.doj) match.doj = r.doj;
          } else if (!match) {
            // New employee addition
            const targetDeptName = (r.dept || 'GENERAL').toUpperCase();
            let targetDept = deptList.find(d => d.name.toUpperCase() === targetDeptName);
            if (!targetDept) {
              targetDept = {
                id: targetDeptName.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
                name: targetDeptName,
                badgeColor: 'bg-slate-700',
                count: '0 Members',
                employees: []
              };
              deptList.push(targetDept);
            }
            targetDept.employees.push({
              sl: targetDept.employees.length + 1,
              punc: r.punc,
              empKey: `punc_${r.punc}`,
              name: r.name,
              desig: r.desig,
              loc: r.loc,
              doj: r.doj,
              phone: '',
              salary: 24000,
              days: { ...r.days },
              monthlyDays: { [targetMStr]: { ...r.days } }
            });
            targetDept.count = `${targetDept.employees.length} Members`;
          }
        });
      }

      currentOrg.departments = deptList;
      updatedStore[currentOrgKey] = currentOrg;

      // Update client store
      setOrgStore(updatedStore);

      // Sync to PostgreSQL backend
      if (cloudSyncState.dbConfigured) {
        const res = await postIngest({
          orgKey: currentOrgKey,
          year: selectedYear,
          monthIdx: targetMonthIdx,
          mode: importMode,
          fileName: ingestFile?.name || 'Manual Upload',
          actor: currentUser?.name || 'Admin',
          departments: deptList
        });

        if (res && res.ok) {
          toast(`Ingestion complete! Reconciled records in PostgreSQL.`, 'success');
        } else {
          // Fallback state sync
          await postState({
            year: selectedYear,
            monthIdx: targetMonthIdx,
            orgStore: updatedStore,
            actor: currentUser?.name || 'Admin',
            auditAction: `Ingest: ${ingestFile?.name || 'Manual Upload'}`
          });
          toast(`Ingestion saved to database.`, 'success');
        }

        if (reloadFromCloud) {
          await reloadFromCloud();
        }
      } else {
        toast(`Imported ${eligible.length} records into local storage!`, 'success');
      }

      // Reset Ingest form
      setIngestFile(null);
      setWorkbook(null);
      setRawAoa([]);
      setPdfText('');
    } catch (err) {
      toast('Ingestion error: ' + err.message, 'error');
    } finally {
      setCommitting(false);
    }
  };

  // Hardware Biometric .DAT File Ingestion
  const handleUploadDat = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setDatUploading(true);
      toast(`Uploading biometric punch ledger: ${file.name}…`, 'info');
      const content = await file.text();
      const res = await importBiometricDat({
        fileName: file.name,
        fileContent: content,
        orgKey: currentOrgKey,
        autoReconcile: true
      });
      if (res && res.ok) {
        toast(`Imported ${res.summary?.insertedRecords || 0} raw biometric punches! Reconciled automatically.`, 'success');
        await queryClient.invalidateQueries({ queryKey: ['datBatches', currentOrgKey] });
        if (reloadFromCloud) await reloadFromCloud();
      } else {
        toast('DAT import error: ' + (res?.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      toast('File read error: ' + err.message, 'error');
    } finally {
      setDatUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleDeleteDatBatch = async (batch) => {
    if (!batch?.id) return;
    if (!window.confirm(`Rollback & delete "${batch.file_name}"?\n\nThis will remove all ${batch.inserted_records || 0} punches imported from this file and rebuild affected attendance.`)) {
      return;
    }
    try {
      setDeletingBatchId(batch.id);
      const res = await deleteDatImportBatch(batch.id, currentOrgKey);
      if (res && res.ok) {
        toast(res.message || 'DAT batch rolled back successfully.', 'success');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['datBatches', currentOrgKey] }),
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.orgState(currentOrgKey) })
        ]);
        if (reloadFromCloud) await reloadFromCloud();
      } else {
        toast(res?.error || 'Failed to delete DAT batch.', 'error');
      }
    } catch (err) {
      toast('Error deleting DAT batch: ' + err.message, 'error');
    } finally {
      setDeletingBatchId(null);
    }
  };

  // Run Biometric Reconciliation
  const handleReconcile = async () => {
    try {
      setReconciling(true);
      toast('Running biometric punch pairing & attendance reconciliation…', 'info');
      const res = await reconcileBiometrics({
        orgKey: currentOrgKey,
        year: selectedYear,
        monthIdx: selectedMonthIdx
      });
      if (res && res.ok) {
        setReconcileResult(res);
        toast(`Reconciliation successful! Paired ${res.reconciledPunches || 0} punches across ${res.employeesUpdated || 0} employees.`, 'success');
        if (reloadFromCloud) await reloadFromCloud();
      } else {
        toast('Reconciliation failed: ' + (res?.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      toast('Reconciliation error: ' + err.message, 'error');
    } finally {
      setReconciling(false);
    }
  };

  // Data Portability: Export JSON
  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(orgStore, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance-suite-${currentOrgKey}-backup.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Organization backup exported successfully.', 'success');
  };

  // Data Portability: Import JSON
  const handleImportJson = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const data = JSON.parse(e.target.result);
        if (typeof data !== 'object' || !data) throw new Error('Invalid JSON structure');
        setOrgStore(prev => ({ ...prev, ...data }));
        toast('Restored organization dataset from JSON backup.', 'success');
      } catch (err) {
        toast('Could not parse backup JSON: ' + err.message, 'error');
      }
    };
    reader.readAsText(file);
  };

  // Data Portability: Delete Org Data
  const handleClearOrg = () => {
    if (!window.confirm(`Delete ALL data for ${orgLabel}?\n\nYou can restore it later by re-ingesting an Excel/CSV, or by importing a JSON backup.`)) {
      return;
    }
    const updatedStore = { ...orgStore, [currentOrgKey]: { departments: [], locations: null } };
    setOrgStore(updatedStore);
    toast(`Cleared ${orgLabel} data.`, 'success');
  };

  return (
    <div id="admin-pane-ingest" style={{ backgroundColor: '#FFFBFB' }} className="flex-1 flex-col overflow-y-auto custom-scrollbar relative">
      <div id="module-ingestion" className="flex-1 flex-col overflow-visible relative">
        <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5">
          {/* Header Banner */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1.5px solid #FECACA',
              borderTop: '4px solid #DC2626',
              boxShadow: '0 10px 28px -12px rgba(220, 38, 38, 0.14)'
            }}
            className="rounded-2xl p-5 sm:p-6"
          >
            <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
              Import a muster into <span id="ing-org-title" className="text-red-600">{orgLabel}</span>
            </h2>
            <p className="text-[13.5px] text-slate-600 mt-1.5 leading-relaxed max-w-2xl">
              Upload Excel (.xlsx/.xls), CSV, PDF or any tabular roster. Columns are auto-detected and mapped, duplicates are skipped by Punch / Employee ID, and the dashboards rebuild from the new data.
            </p>
          </div>

          {/* Step 1: Upload file */}
          <section
            style={{
              backgroundColor: '#FFFFFF',
              border: '1.5px solid #FECACA',
              boxShadow: '0 8px 24px -12px rgba(220, 38, 38, 0.1)'
            }}
            className="rounded-2xl p-5 sm:p-6"
          >
            <div className="flex items-center gap-2.5 mb-4">
              <span className="w-7 h-7 rounded-full bg-red-600 text-white text-xs font-extrabold flex items-center justify-center shadow-sm shadow-red-600/25">
                1
              </span>
              <h3 className="text-sm font-extrabold text-slate-900 tracking-tight">Upload file</h3>
            </div>

            {/* Dropzone */}
            <div
              id="ing-dropzone"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                  handleFile(e.dataTransfer.files[0]);
                }
              }}
              className={`border-2 border-dashed rounded-2xl px-6 py-10 text-center cursor-pointer transition-all ${
                isDragOver
                  ? 'border-red-600 bg-red-50'
                  : 'border-red-200 bg-red-50/25 hover:border-red-500 hover:bg-red-50/60'
              }`}
            >
              <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shadow-2xs">
                <i className="fa-solid fa-cloud-arrow-up text-xl"></i>
              </div>
              <p className="text-sm font-bold text-slate-800">
                Click to browse or drag a file here
              </p>
              <p className="text-[12px] text-slate-500 mt-1">
                .xlsx &middot; .xls &middot; .csv &middot; <strong className="text-red-600 font-bold">.pdf</strong> &middot; <strong className="text-red-700 font-bold">.dat</strong>
              </p>
              <input
                type="file"
                ref={fileInputRef}
                id="ing-file"
                accept=".xlsx,.xls,.csv,.pdf,.dat,.txt,application/pdf"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    handleFile(e.target.files[0]);
                  }
                }}
              />
            </div>

            {/* File Selected Badge */}
            {ingestFile && (
              <p id="ing-file-label" className="text-[12px] text-slate-500 dark:text-slate-400 mt-3 font-mono flex items-center">
                <i className="fa-solid fa-file-circle-check text-emerald-500 mr-1.5"></i>
                <span id="ing-file-name" className="font-bold text-slate-800 dark:text-slate-200">
                  {ingestFile.name} ({(ingestFile.size / 1024).toFixed(0)} KB)
                </span>
              </p>
            )}

            {/* Sheet picker (multi-sheet workbooks) */}
            {sheetNames.length > 1 && (
              <div id="ing-sheet-wrap" className="mt-4">
                <label className="text-[11px] text-slate-500 font-semibold uppercase tracking-wide block mb-1.5">
                  Select worksheet / tab
                </label>
                <select
                  id="ing-sheet-select"
                  value={selectedSheetIdx}
                  onChange={(e) => handleSheetSelect(parseInt(e.target.value, 10))}
                  className="w-full sm:w-80 bg-slate-50 dark:bg-black/20 ring-1 ring-slate-200/80 dark:ring-white/10 rounded-lg px-3.5 py-2 text-sm font-semibold text-slate-800 dark:text-slate-100 cursor-pointer focus:outline-none"
                >
                  {sheetNames.map((n, idx) => (
                    <option key={idx} value={idx}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Biometric Terminal & PostgreSQL Punch Engine Card */}
            <div className="mt-4 p-4 rounded-xl bg-red-50/60 border border-red-200 flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-600 text-white flex items-center justify-center text-sm shadow-sm shadow-red-600/25">
                  <i className="fa-solid fa-fingerprint"></i>
                </div>
                <div>
                  <strong className="text-xs font-extrabold text-slate-900 block">
                    PostgreSQL Biometric Punch Engine
                  </strong>
                  <span className="text-[11px] text-slate-600">
                    Import hardware attendance ledger (.dat/.txt) and run reconciliation
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  ref={datFileInputRef}
                  accept=".dat,.txt"
                  className="hidden"
                  onChange={handleUploadDat}
                />
                <button
                  type="button"
                  onClick={() => datFileInputRef.current?.click()}
                  disabled={datUploading}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                  className="px-3.5 py-2 rounded-xl hover:bg-red-50 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="Upload eSSL / BioMax raw .dat attendance ledger"
                >
                  <i className={`fa-solid ${datUploading ? 'fa-spinner fa-spin' : 'fa-upload'} text-xs`}></i>
                  <span>{datUploading ? 'Uploading...' : 'Upload .DAT File'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleReconcile}
                  disabled={reconciling}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="px-4 py-2 rounded-xl disabled:opacity-60 text-xs font-extrabold transition flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                  title="Reconcile unmapped & pending punches into monthly muster"
                >
                  <i className={`fa-solid ${reconciling ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'} text-xs`}></i>
                  <span>{reconciling ? 'Reconciling...' : 'Run Reconciliation'}</span>
                </button>
              </div>
            </div>

            {/* Reconciliation Feedback Details */}
            {reconcileResult && (
              <div className="mt-3 p-3.5 rounded-xl bg-white border border-red-200 text-xs font-mono space-y-1">
                <div className="flex items-center justify-between text-emerald-700 font-bold">
                  <span>Reconciliation Status: SUCCESS</span>
                  <span className="text-[10px] text-slate-500 font-normal">Org: {reconcileResult.orgKey || currentOrgKey}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-1 text-slate-700">
                  <div>Punches: <strong>{reconcileResult.reconciledPunches || 0}</strong></div>
                  <div>Employees: <strong>{reconcileResult.employeesUpdated || 0}</strong></div>
                  <div>Days Locked: <strong>{reconcileResult.lockedDaysSkipped || 0}</strong></div>
                  <div>Overrides: <strong>{reconcileResult.manualOverridesPreserved || 0}</strong></div>
                </div>
              </div>
            )}

            {/* Recent .DAT Import Batches (with One-Click Rollback) */}
            <div className="mt-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-800 flex items-center gap-2">
                  <i className="fa-solid fa-clock-rotate-left text-red-600"></i>
                  <span>Recent .DAT Import Batches</span>
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {loadingBatches ? 'Loading…' : `${datBatches.length} batch${datBatches.length === 1 ? '' : 'es'}`}
                </span>
              </div>
              {datBatches.length === 0 ? (
                <div className="px-4 py-4 text-xs text-slate-400 text-center">
                  No .dat files imported yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-extrabold uppercase text-slate-500">
                      <tr>
                        <th className="py-2 px-3">File Name</th>
                        <th className="py-2 px-3">Punches</th>
                        <th className="py-2 px-3">Imported By</th>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {datBatches.map(b => (
                        <tr key={b.id}>
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">{b.file_name}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {b.inserted_records || 0} / {b.total_records || 0}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{b.imported_by || 'Admin'}</td>
                          <td className="py-2 px-3 font-mono text-slate-500">
                            {b.created_at ? new Date(b.created_at).toLocaleString() : '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {['owner', 'ceo', 'super_admin'].includes(String(currentUser?.role || '').trim().toLowerCase()) && (
                              <button
                                type="button"
                                disabled={deletingBatchId === b.id}
                                onClick={() => handleDeleteDatBatch(b)}
                                style={{
                                  backgroundColor: '#FEF2F2',
                                  color: '#DC2626',
                                  border: '1px solid #FECACA'
                                }}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold hover:bg-red-100 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                                title="Delete this .dat batch and rebuild affected attendance"
                              >
                                <i className={`fa-solid ${deletingBatchId === b.id ? 'fa-spinner fa-spin' : 'fa-trash-can'}`}></i>
                                <span>{deletingBatchId === b.id ? 'Deleting…' : 'Delete / Undo'}</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Standard Sample Muster Download Card */}
            <div className="mt-4 pt-4 border-t border-red-100 flex items-center justify-between flex-wrap gap-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-file-excel"></i>
                </span>
                <div>
                  <p className="text-xs font-extrabold text-slate-900">
                    Standard Muster Spreadsheet Template
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Pre-formatted with Punch No, Employee Name, Dept, Branch, and 31 Days
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    toast('Generating sample biometric template…', 'info');
                    await downloadSampleTemplate(31);
                    toast('Downloaded Yash Honda Sample Muster Template (.xlsx)', 'success');
                  } catch (err) {
                    toast('Download failed: ' + err.message, 'error');
                  }
                }}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer hover:opacity-95"
              >
                <i className="fa-solid fa-download text-[11px]"></i>
                <span>Download Sample (.xlsx)</span>
              </button>
            </div>
          </section>

          {/* Step 2: Mapping + mode + preview */}
          {rawAoa.length > 0 && (
            <section
              id="ing-review"
              style={{
                backgroundColor: '#FFFFFF',
                border: '1.5px solid #FECACA',
                boxShadow: '0 8px 24px -12px rgba(220, 38, 38, 0.1)'
              }}
              className="rounded-2xl p-5 sm:p-6"
            >
              <div className="flex items-center gap-2.5 mb-4">
                <span className="w-7 h-7 rounded-full bg-red-600 text-white text-xs font-extrabold flex items-center justify-center shadow-sm shadow-red-600/25">
                  2
                </span>
                <h3 className="text-sm font-extrabold text-slate-900">Review mapping &amp; preview</h3>
                <span id="ing-skip-count" className="ml-auto text-[11px] font-mono font-bold text-red-700 bg-red-50 border border-red-200 px-2.5 py-0.5 rounded-full">
                  {previewRecords.length} records parsed
                </span>
              </div>

              {/* PDF Raw Text Inspection Accordion */}
              {pdfText && (
                <div id="pdf-preview-wrap" className="mb-4 rounded-xl bg-slate-50 dark:bg-black/20 border border-slate-200/80 dark:border-white/10 p-3.5">
                  <button
                    type="button"
                    onClick={() => setPdfAccordionOpen(!pdfAccordionOpen)}
                    className="w-full flex items-center justify-between text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <i className="fa-solid fa-file-pdf text-rose-500"></i>
                      <span id="pdf-preview-title">PDF Extraction Text Preview</span>
                    </div>
                    <i className={`fa-solid fa-chevron-down text-slate-400 text-xs transition-transform ${pdfAccordionOpen ? 'rotate-180' : ''}`}></i>
                  </button>
                  {pdfAccordionOpen && (
                    <div
                      id="pdf-preview-content"
                      className="mt-3 max-h-48 overflow-y-auto text-[11px] font-mono p-2.5 bg-white dark:bg-black/40 rounded-lg border border-slate-200/60 dark:border-white/5 text-slate-600 dark:text-slate-300 custom-scrollbar select-text whitespace-pre-wrap"
                    >
                      {pdfText}
                    </div>
                  )}
                </div>
              )}

              {/* Column mapping & target month grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mb-4">
                {/* Target Month */}
                <div>
                  <label className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold uppercase flex items-center justify-between gap-1 mb-1">
                    <span>Target Month</span>
                    {detectedMonthName && (
                      <span id="ing-month-badge" className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 normal-case">
                        {detectedMonthName}
                      </span>
                    )}
                  </label>
                  <select
                    id="ing-month-select"
                    value={targetMonthIdx}
                    onChange={(e) => setTargetMonthIdx(parseInt(e.target.value, 10))}
                    className="ing-map w-full bg-indigo-50/60 dark:bg-indigo-950/30 ring-1 ring-indigo-300 dark:ring-indigo-700/60 rounded px-2 py-1.5 text-xs font-semibold text-indigo-900 dark:text-indigo-200"
                  >
                    {MONTHS.map((m, idx) => (
                      <option key={idx} value={idx}>
                        {m.name} {selectedYear || CURRENT_YEAR}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Name */}
                <div>
                  <label className="text-[10px] text-slate-500 font-semibold uppercase block mb-1">Name</label>
                  <select
                    id="map-name"
                    value={colMap.name}
                    onChange={(e) => setColMap(prev => ({ ...prev, name: parseInt(e.target.value, 10) }))}
                    className="ing-map w-full bg-slate-50 dark:bg-black/20 ring-1 ring-slate-200 dark:ring-white/10 rounded px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value={-1}>-- Unmapped --</option>
                    {headers.map((h, idx) => (
                      <option key={idx} value={idx}>
                        {h || `Column ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Punch / ID */}
                <div>
                  <label className="text-[10px] text-slate-500 font-semibold uppercase block mb-1">Punch / ID</label>
                  <select
                    id="map-punc"
                    value={colMap.punc}
                    onChange={(e) => setColMap(prev => ({ ...prev, punc: parseInt(e.target.value, 10) }))}
                    className="ing-map w-full bg-slate-50 dark:bg-black/20 ring-1 ring-slate-200 dark:ring-white/10 rounded px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value={-1}>-- Unmapped --</option>
                    {headers.map((h, idx) => (
                      <option key={idx} value={idx}>
                        {h || `Column ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Designation */}
                <div>
                  <label className="text-[10px] text-slate-500 font-semibold uppercase block mb-1">Designation</label>
                  <select
                    id="map-desig"
                    value={colMap.desig}
                    onChange={(e) => setColMap(prev => ({ ...prev, desig: parseInt(e.target.value, 10) }))}
                    className="ing-map w-full bg-slate-50 dark:bg-black/20 ring-1 ring-slate-200 dark:ring-white/10 rounded px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value={-1}>-- Unmapped --</option>
                    {headers.map((h, idx) => (
                      <option key={idx} value={idx}>
                        {h || `Column ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Location */}
                <div>
                  <label className="text-[10px] text-slate-500 font-semibold uppercase block mb-1">Location</label>
                  <select
                    id="map-loc"
                    value={colMap.loc}
                    onChange={(e) => setColMap(prev => ({ ...prev, loc: parseInt(e.target.value, 10) }))}
                    className="ing-map w-full bg-slate-50 dark:bg-black/20 ring-1 ring-slate-200 dark:ring-white/10 rounded px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value={-1}>-- Unmapped --</option>
                    {headers.map((h, idx) => (
                      <option key={idx} value={idx}>
                        {h || `Column ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Department */}
                <div>
                  <label className="text-[10px] text-slate-500 font-semibold uppercase block mb-1">Department</label>
                  <select
                    id="map-dept"
                    value={colMap.dept}
                    onChange={(e) => setColMap(prev => ({ ...prev, dept: parseInt(e.target.value, 10) }))}
                    className="ing-map w-full bg-slate-50 dark:bg-black/20 ring-1 ring-slate-200 dark:ring-white/10 rounded px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value={-1}>-- Unmapped --</option>
                    {headers.map((h, idx) => (
                      <option key={idx} value={idx}>
                        {h || `Column ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* DOJ */}
                <div>
                  <label className="text-[10px] text-slate-500 font-semibold uppercase block mb-1">DOJ</label>
                  <select
                    id="map-doj"
                    value={colMap.doj}
                    onChange={(e) => setColMap(prev => ({ ...prev, doj: parseInt(e.target.value, 10) }))}
                    className="ing-map w-full bg-slate-50 dark:bg-black/20 ring-1 ring-slate-200 dark:ring-white/10 rounded px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value={-1}>-- Unmapped --</option>
                    {headers.map((h, idx) => (
                      <option key={idx} value={idx}>
                        {h || `Column ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Day columns note */}
              <p id="ing-daycols-note" className="text-[11px] text-slate-400 mb-3">
                Found {dayCols.length} daily attendance columns (Day 1 - {dayCols.length})
              </p>

              {/* Import mode selection */}
              <div className="flex flex-wrap items-center gap-3 mb-4">
                <span className="text-[11px] text-slate-500 font-semibold uppercase tracking-wide">Mode:</span>

                <label className={`inline-flex items-center gap-2 cursor-pointer rounded-xl px-3 py-1.5 shadow-2xs border transition ${
                  importMode === 'delta'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700/60 ring-1 ring-emerald-500/20'
                    : 'bg-slate-50 dark:bg-white/5 border-slate-200/80 dark:border-white/10'
                }`}>
                  <input
                    type="radio"
                    name="ing-mode"
                    value="delta"
                    checked={importMode === 'delta'}
                    onChange={() => setImportMode('delta')}
                    className="accent-emerald-600"
                  />
                  <span className="text-[12.5px] font-bold text-emerald-900 dark:text-emerald-200">
                    <i className="fa-solid fa-code-compare text-emerald-600 mr-1"></i>Delta Sync
                    <span className="text-[11px] font-normal text-emerald-700 dark:text-emerald-300 ml-1">
                      (Smart Merge · fills only new punches/days, never overwrites existing staff)
                    </span>
                  </span>
                </label>

                <label className={`inline-flex items-center gap-2 cursor-pointer rounded-xl px-3 py-1.5 border transition ${
                  importMode === 'replace'
                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700/60'
                    : 'bg-slate-50 dark:bg-white/5 border-slate-200/80 dark:border-white/10'
                }`}>
                  <input
                    type="radio"
                    name="ing-mode"
                    value="replace"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                    className="accent-rose-600"
                  />
                  <span className="text-[12.5px] font-semibold text-slate-700 dark:text-slate-200">
                    Replace all <span className="text-[11px] text-slate-400 font-normal">(wipes attendance and reloads)</span>
                  </span>
                </label>

                <label className={`inline-flex items-center gap-2 cursor-pointer rounded-xl px-3 py-1.5 border transition ${
                  importMode === 'append'
                    ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700/60'
                    : 'bg-slate-50 dark:bg-white/5 border-slate-200/80 dark:border-white/10'
                }`}>
                  <input
                    type="radio"
                    name="ing-mode"
                    value="append"
                    checked={importMode === 'append'}
                    onChange={() => setImportMode('append')}
                    className="accent-indigo-600"
                  />
                  <span className="text-[12.5px] font-semibold text-slate-700 dark:text-slate-200">
                    Append only <span className="text-[11px] text-slate-400 font-normal">(only adds new employees, skips existing)</span>
                  </span>
                </label>
              </div>

              {/* Preview table */}
              <div className="overflow-x-auto rounded-xl border border-red-200 max-h-[360px] overflow-y-auto custom-scrollbar">
                <table className="w-full text-left border-collapse text-[12px]" id="ing-preview-table">
                  <thead className="bg-red-50 border-b border-red-200 sticky top-0 z-10">
                    <tr className="text-[10px] uppercase tracking-wide text-red-800">
                      <th className="px-3 py-2 text-left">Name</th>
                      <th className="px-2 py-2 text-left">Punch/ID</th>
                      <th className="px-2 py-2 text-left">Dept</th>
                      <th className="px-2 py-2 text-left">Loc</th>
                      <th className="px-2 py-2 text-left">DOJ</th>
                      <th className="px-2 py-2 text-center text-amber-600 font-bold">Late (Days)</th>
                      <th className="px-2 py-2 text-center text-orange-600 font-bold">Early (Days)</th>
                      <th className="px-2 py-2 text-center">Days in Sheet</th>
                      <th className="px-2 py-2 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRecords.slice(0, 50).map((r, rIdx) => {
                      let badge = null;
                      if (r._delta) {
                        badge = (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 ring-1 ring-blue-500/20" title={`Updates punches for ${r.dayCount} days; preserves existing profile`}>
                            <i className="fa-solid fa-code-compare mr-1"></i>Delta Sync ({r.dayCount}d)
                          </span>
                        );
                      } else if (r._dup) {
                        badge = (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-400">
                            Skip Existing
                          </span>
                        );
                      } else {
                        badge = (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 ring-1 ring-emerald-500/20">
                            New Staff
                          </span>
                        );
                      }

                      return (
                        <tr key={rIdx} className={`${r._dup ? 'opacity-50' : ''} border-t border-slate-100 dark:border-white/[0.04]`}>
                          <td className="px-3 py-1.5 font-bold text-slate-900 dark:text-white">{r.name}</td>
                          <td className="px-2 py-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">{r.punc || '—'}</td>
                          <td className="px-2 py-1.5 text-[11px] text-slate-600 dark:text-slate-300">{r._deptName}</td>
                          <td className="px-2 py-1.5 text-[11px] text-slate-600 dark:text-slate-300">{r.loc || '—'}</td>
                          <td className="px-2 py-1.5 text-[11px] font-mono text-slate-500">{r.doj || '—'}</td>
                          <td className={`px-2 py-1.5 text-center font-mono text-[11px] font-bold ${r.late > 0 ? 'text-amber-700 bg-amber-50/70 dark:bg-amber-950/30' : 'text-slate-400'}`}>
                            {r.late || 0}
                          </td>
                          <td className={`px-2 py-1.5 text-center font-mono text-[11px] font-bold ${r.early > 0 ? 'text-orange-700 bg-orange-50/70 dark:bg-orange-950/30' : 'text-slate-400'}`}>
                            {r.early || 0}
                          </td>
                          <td className="px-2 py-1.5 text-center font-mono text-[11px] text-slate-600 dark:text-slate-300">{r.dayCount}d</td>
                          <td className="px-2 py-1.5 text-center">{badge}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Summary note */}
              <p id="ing-summary" className="text-[12.5px] text-slate-600 dark:text-slate-300 mt-3 font-semibold">
                Ready to import {previewRecords.filter(r => !r._dup).length} employees ({previewRecords.filter(r => r._delta).length} delta sync, {previewRecords.filter(r => !r._dup && !r._delta).length} new) into {orgLabel}.
              </p>

              {/* Commit actions */}
              <div className="flex flex-wrap items-center gap-3 mt-5 pt-4 border-t border-red-100">
                <button
                  type="button"
                  onClick={handleCommitIngest}
                  disabled={committing}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="inline-flex items-center gap-2 disabled:opacity-60 active:scale-[0.98] text-sm font-extrabold px-5 py-2.5 rounded-xl transition-all duration-200 cursor-pointer hover:opacity-95"
                >
                  <i className={`fa-solid ${committing ? 'fa-spinner fa-spin' : 'fa-database'}`}></i>
                  <span>{committing ? 'Importing…' : 'Import into dashboard'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIngestFile(null);
                    setWorkbook(null);
                    setRawAoa([]);
                    setPdfText('');
                  }}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                  className="inline-flex items-center gap-2 hover:bg-red-50 text-sm font-bold px-4 py-2.5 rounded-xl transition cursor-pointer"
                >
                  <i className="fa-solid fa-rotate-left"></i> Discard
                </button>
              </div>
            </section>
          )}

          {/* Backup & transfer */}
          <section
            style={{
              backgroundColor: '#FFFFFF',
              border: '1.5px solid #FECACA',
              boxShadow: '0 8px 24px -12px rgba(220, 38, 38, 0.08)'
            }}
            className="rounded-2xl p-5 sm:p-6"
          >
            <div className="flex items-center gap-2.5 mb-2.5">
              <span className="w-8 h-8 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center text-xs">
                <i className="fa-solid fa-arrows-rotate"></i>
              </span>
              <h3 className="text-sm font-extrabold text-slate-900">Backup &amp; transfer</h3>
            </div>
            <p className="text-[12.5px] text-slate-600 mb-4">
              Export all organization datasets to a JSON file, or restore them on another device.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleExportJson}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                }}
                className="inline-flex items-center gap-2 text-[13px] font-extrabold px-4 py-2 rounded-xl transition cursor-pointer hover:opacity-95"
              >
                <i className="fa-solid fa-file-export"></i> Export JSON
              </button>
              <label
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#B91C1C',
                  border: '1px solid #FECACA'
                }}
                className="inline-flex items-center gap-2 hover:bg-red-50 text-[13px] font-bold px-4 py-2 rounded-xl cursor-pointer transition"
              >
                <i className="fa-solid fa-file-import"></i> Import JSON
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      handleImportJson(e.target.files[0]);
                    }
                  }}
                />
              </label>
              {['owner', 'ceo', 'super_admin'].includes(String(currentUser?.role || '').trim().toLowerCase()) && (
                <button
                  type="button"
                  onClick={handleClearOrg}
                  style={{
                    backgroundColor: '#FEF2F2',
                    color: '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                  className="inline-flex items-center gap-2 hover:bg-red-100 text-[13px] font-bold px-4 py-2 rounded-xl transition cursor-pointer"
                >
                  <i className="fa-solid fa-trash-can"></i> Delete <span id="clear-org-name">{orgLabel}</span> data
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
