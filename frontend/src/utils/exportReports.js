import * as XLSX from 'xlsx';

/**
 * Formats an entry's slip number or returns '—' when intentionally left blank.
 */
export function formatSlipLabel(entry) {
  if (entry?.daily_sl_no) {
    return `SL-${String(entry.daily_sl_no).padStart(3, '0')}`;
  }
  if (entry?.slip_no) {
    return entry.slip_no;
  }
  return '—';
}

/**
 * Formats rate details string for Excel / CSV cells.
 */
function formatRateDetails(entry, getEntryLots) {
  const lots = getEntryLots(entry);
  if (entry.status === 'RATE_PENDING' || lots.length === 0) {
    return 'Rate Pending';
  }
  return lots
    .map((lot) => {
      const partsStr = lot.parts
        .map(
          (p) =>
            `${p.fish}${lot.isMixed ? ` (${p.pct}%)` : ''}: ₹${
              p.rate !== null && p.rate !== undefined ? p.rate : '—'
            }`
        )
        .join(', ');
      return `${lot.box_count} Box${lot.box_count > 1 ? 'es' : ''} [${partsStr}${
        lot.isMixed && lot.avgRate ? ` | Avg: ₹${lot.avgRate}/kg` : ''
      }]`;
    })
    .join('; ');
}

/**
 * Builds worksheet AoA (array-of-arrays) for a list of entries.
 * Omits the Date column for daily reports or date-specific sheets.
 */
function buildSheetRows(entries, getEntryLots, getRateSummary, { includeDate = false } = {}) {
  const headers = [
    'SL No',
    ...(includeDate ? ['Date'] : []),
    'Slip No',
    'Party Name',
    'Vehicle No',
    'Gross Loaded (kg)',
    'Empty Tare (kg)',
    'Ice Deduction (kg)',
    'Net Weight (kg)',
    'Remarks / Box Mix',
    'Rate Details (₹/kg)',
    'Total Amount (₹)',
    'Status',
  ];

  const rows = entries.map((e, idx) => {
    const rateInfo = getRateSummary(e);
    const dateStr = e.entry_date ? e.entry_date.split('T')[0] : '';
    const amount = e.status !== 'RATE_PENDING' ? Number(rateInfo.totalAmount || 0) : 0;

    return [
      idx + 1,
      ...(includeDate ? [dateStr] : []),
      formatSlipLabel(e),
      e.party_name || '',
      e.vehicle_no || '',
      Number((parseFloat(e.gross_loaded_kg) || 0).toFixed(2)),
      Number((parseFloat(e.empty_tare_kg) || 0).toFixed(2)),
      Number((parseFloat(e.ice_water_kg) || 0).toFixed(2)),
      Number((parseFloat(e.net_kg) || 0).toFixed(2)),
      e.remarks || '',
      formatRateDetails(e, getEntryLots),
      e.status !== 'RATE_PENDING' ? Number(amount.toFixed(2)) : '',
      e.status || '',
    ];
  });

  const totalGross = entries.reduce((s, e) => s + (parseFloat(e.gross_loaded_kg) || 0), 0);
  const totalTare = entries.reduce((s, e) => s + (parseFloat(e.empty_tare_kg) || 0), 0);
  const totalIce = entries.reduce((s, e) => s + (parseFloat(e.ice_water_kg) || 0), 0);
  const totalNet = entries.reduce((s, e) => s + (parseFloat(e.net_kg) || 0), 0);
  const totalAmount = entries.reduce((s, e) => {
    if (e.status === 'RATE_PENDING') return s;
    return s + (Number(getRateSummary(e).totalAmount) || 0);
  }, 0);

  const totalsRow = [
    'TOTAL',
    ...(includeDate ? [''] : []),
    '',
    '',
    '',
    Number(totalGross.toFixed(2)),
    Number(totalTare.toFixed(2)),
    Number(totalIce.toFixed(2)),
    Number(totalNet.toFixed(2)),
    '',
    '',
    Number(totalAmount.toFixed(2)),
    '',
  ];

  return [headers, ...rows, totalsRow];
}

/**
 * Exports statement entries to Excel (.xlsx).
 * - Daily report (fromDate === toDate): single sheet with NO Date column.
 * - Multi-day / Monthly report (fromDate !== toDate): one worksheet per date + Summary sheet.
 */
export function exportStatementToExcel({
  entries,
  fromDate,
  toDate,
  branchCode = 'BRANCH',
  getEntryLots,
  getRateSummary,
}) {
  const wb = XLSX.utils.book_new();
  const isSingleDay = fromDate === toDate;
  const safeBranch = String(branchCode || 'BRANCH').toUpperCase();

  if (isSingleDay) {
    const sheetData = buildSheetRows(entries, getEntryLots, getRateSummary, { includeDate: false });
    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    XLSX.utils.book_append_sheet(wb, ws, fromDate.slice(0, 31));
    const fileName = `TallyFish_${safeBranch}_Statement_${fromDate}.xlsx`;
    XLSX.writeFile(wb, fileName);
    return fileName;
  }

  // Group entries by YYYY-MM-DD chronologically for datewise sheets
  const byDate = new Map();
  entries.forEach((e) => {
    const dateKey = e.entry_date ? e.entry_date.split('T')[0] : 'Unknown';
    if (!byDate.has(dateKey)) byDate.set(dateKey, []);
    byDate.get(dateKey).push(e);
  });

  const sortedDates = Array.from(byDate.keys()).sort();
  const summaryRows = [
    ['Date', 'Slips', 'Gross Loaded (kg)', 'Empty Tare (kg)', 'Ice Deduction (kg)', 'Net Weight (kg)', 'Total Amount (₹)'],
  ];

  sortedDates.forEach((dateKey) => {
    const dayEntries = byDate.get(dateKey);
    const sheetData = buildSheetRows(dayEntries, getEntryLots, getRateSummary, { includeDate: false });
    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    const sheetName = dateKey.replace(/[:\\/?*[\]]/g, '-').slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);

    const dGross = dayEntries.reduce((s, e) => s + (parseFloat(e.gross_loaded_kg) || 0), 0);
    const dTare = dayEntries.reduce((s, e) => s + (parseFloat(e.empty_tare_kg) || 0), 0);
    const dIce = dayEntries.reduce((s, e) => s + (parseFloat(e.ice_water_kg) || 0), 0);
    const dNet = dayEntries.reduce((s, e) => s + (parseFloat(e.net_kg) || 0), 0);
    const dAmt = dayEntries.reduce((s, e) => {
      if (e.status === 'RATE_PENDING') return s;
      return s + (Number(getRateSummary(e).totalAmount) || 0);
    }, 0);

    summaryRows.push([
      dateKey,
      dayEntries.length,
      Number(dGross.toFixed(2)),
      Number(dTare.toFixed(2)),
      Number(dIce.toFixed(2)),
      Number(dNet.toFixed(2)),
      Number(dAmt.toFixed(2)),
    ]);
  });

  const grandGross = entries.reduce((s, e) => s + (parseFloat(e.gross_loaded_kg) || 0), 0);
  const grandTare = entries.reduce((s, e) => s + (parseFloat(e.empty_tare_kg) || 0), 0);
  const grandIce = entries.reduce((s, e) => s + (parseFloat(e.ice_water_kg) || 0), 0);
  const grandNet = entries.reduce((s, e) => s + (parseFloat(e.net_kg) || 0), 0);
  const grandAmt = entries.reduce((s, e) => {
    if (e.status === 'RATE_PENDING') return s;
    return s + (Number(getRateSummary(e).totalAmount) || 0);
  }, 0);

  summaryRows.push([
    'TOTAL',
    entries.length,
    Number(grandGross.toFixed(2)),
    Number(grandTare.toFixed(2)),
    Number(grandIce.toFixed(2)),
    Number(grandNet.toFixed(2)),
    Number(grandAmt.toFixed(2)),
  ]);

  const summaryWs = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, summaryWs, 'Summary');

  const fileName = `TallyFish_${safeBranch}_Statement_${fromDate}_to_${toDate}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return fileName;
}
