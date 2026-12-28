import React, { useState, useMemo, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileSpreadsheet,
  RefreshCw,
  Share2,
  FileText,
  FileCheck,
  Send,
  X,
  AlertCircle,
  Download,
  Printer,
  Copy,
  Check,
  Edit3,
  Plus,
  IndianRupee,
  Clock,
  CheckCircle2,
  Trash2,
  LayoutGrid,
  Table as TableIcon,
} from 'lucide-react';
import { useBranch } from '../context/BranchContext';
import { useAuth } from '../context/AuthContext';
import { useParties } from '../hooks/useMasters';
import { api } from '../services/api';
import { getOfflineRateFixes } from '../services/db';
import { exportStatementToExcel, formatSlipLabel } from '../utils/exportReports';

// Reconstruct grouped box lots for display & exports
export function getEntryLots(entry) {
  if (!entry) return [];
  const boxes = Array.isArray(entry.boxes) ? entry.boxes : [];
  const rates = Array.isArray(entry.rates) ? entry.rates : [];

  if (boxes.length === 0) {
    if (rates.length > 0) {
      return [
        {
          groupId: 'default',
          box_count: 1,
          isMixed: rates.length > 1,
          avgRate: null,
          parts: rates.map((r) => ({
            fish: r.fish_name,
            pct: 100,
            rate: parseFloat(r.rate_per_kg) || 0,
          })),
        },
      ];
    }
    return [];
  }

  const groups = [];

  boxes.forEach((b, idx) => {
    // Find rate matching this box specifically by box_id, or fallback to fish_name
    const matchedRate =
      rates.find((r) => r.box_id && r.box_id === b.id) ||
      rates.find((r) => r.fish_name === b.fish_name);

    const rateVal =
      matchedRate && matchedRate.rate_per_kg !== null && matchedRate.rate_per_kg !== undefined
        ? parseFloat(matchedRate.rate_per_kg)
        : null;

    const partObj = {
      box_id: b.id,
      fish: b.fish_name,
      box_count: b.box_count,
      pct: parseFloat(b.mix_percentage) || 100,
      fish_count: b.fish_count || null,
      weight_kg: b.weight_kg !== undefined && b.weight_kg !== null ? parseFloat(b.weight_kg) : null,
      rate: rateVal,
    };

    const gId = b.box_group_id;

    if (gId) {
      let found = groups.find((g) => g.groupId === gId);
      if (!found) {
        found = {
          groupId: gId,
          box_count: b.box_count,
          parts: [],
        };
        groups.push(found);
      }
      found.parts.push(partObj);
    } else {
      // Group adjacent items if they have identical box_count and cumulative pct <= 100
      const pct = parseFloat(b.mix_percentage) || 100;
      const lastGroup = groups[groups.length - 1];
      const lastSumPct = lastGroup ? lastGroup.parts.reduce((s, p) => s + p.pct, 0) : 100;

      if (lastGroup && lastGroup.box_count === b.box_count && lastSumPct + pct <= 100.01) {
        lastGroup.parts.push(partObj);
      } else {
        groups.push({
          groupId: `lot_${idx}`,
          box_count: b.box_count,
          parts: [partObj],
        });
      }
    }
  });

  return groups.map((lot) => {
    const isMixed = lot.parts.length > 1 || (lot.parts[0]?.pct > 0 && lot.parts[0]?.pct < 100);
    let avgRate = null;
    if (isMixed) {
      let sum = 0;
      let totalPct = 0;
      lot.parts.forEach((p) => {
        if (p.rate !== null && p.rate !== undefined) {
          sum += p.rate * p.pct;
          totalPct += p.pct;
        }
      });
      avgRate = totalPct > 0 ? (sum / totalPct).toFixed(2) : null;
    } else if (lot.parts[0]?.rate !== null && lot.parts[0]?.rate !== undefined) {
      avgRate = Number(lot.parts[0].rate).toFixed(2);
    }

    return {
      ...lot,
      isMixed,
      avgRate,
    };
  });
}

export function getRateSummary(entry) {
  if (!entry || !Array.isArray(entry.rates) || entry.rates.length === 0) {
    return {
      rateLabel: 'Rate pending',
      breakdown: '',
      avgRate: 0,
      totalAmount: 0,
    };
  }

  const ratesMap = {};
  entry.rates.forEach((r) => {
    ratesMap[(r.fish_name || '').trim().toUpperCase()] = Number(r.rate_per_kg) || 0;
  });

  const boxes = Array.isArray(entry.boxes) ? entry.boxes : [];
  let totalFactor = 0;
  let weightedSum = 0;

  if (boxes.length > 0) {
    boxes.forEach((b) => {
      const bCount = Number(b.box_count) || 1;
      const pct = Number(b.mix_percentage) || 100;
      const factor = bCount * (pct / 100);
      const fish = (b.fish_name || '').trim().toUpperCase();
      const rate = ratesMap[fish] || 0;
      totalFactor += factor;
      weightedSum += factor * rate;
    });
  }

  const avgRate =
    entry.average_rate !== undefined
      ? Number(entry.average_rate)
      : totalFactor > 0
      ? Math.round((weightedSum / totalFactor) * 100) / 100
      : Number(entry.rates[0]?.rate_per_kg) || 0;

  const netKg = Number(entry.net_kg) || 0;
  const totalAmount =
    entry.total_amount !== undefined
      ? Number(entry.total_amount)
      : Math.round(netKg * avgRate * 100) / 100;

  const breakdown = entry.rates
    .map((r) => `${r.fish_name} ₹${r.rate_per_kg}`)
    .join(' + ');

  const rateLabel =
    entry.rates.length === 1
      ? `₹${entry.rates[0].rate_per_kg} / kg`
      : `Avg ₹${avgRate.toFixed(2)} / kg`;

  return {
    rateLabel,
    breakdown,
    avgRate,
    totalAmount,
  };
}

export function getEntryBoxStats(entry) {
  if (!entry || !Array.isArray(entry.boxes) || entry.boxes.length === 0) {
    return { totalBoxes: 0, avgBoxWeight: null };
  }
  const lots = getEntryLots(entry);
  const totalBoxes = lots.reduce((sum, lot) => sum + (Number(lot.box_count) || 0), 0);
  const netKg = Number(entry.net_kg) || 0;
  const avgBoxWeight = totalBoxes > 0 && netKg > 0 ? netKg / totalBoxes : null;
  return { totalBoxes, avgBoxWeight };
}

export default function StatementView({ onNavigateToRates, onNewEntry, onEditEntry }) {
  const { activeBranchId, activeBranch, availableBranches, setActiveBranchId } = useBranch();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const isBilling = activeBranch?.role === 'billingAdmin';
  const isOwner = activeBranch?.role === 'owner';

  const [viewMode, setViewMode] = useState('cards'); // 'cards' (matches billing cards) | 'table'

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setIsDeleting(true);
      await api.delete(`/entries/${deleteTarget.id}`);
      await queryClient.invalidateQueries({ queryKey: ['entries'] });
      setDeleteTarget(null);
      setToastMessage(`Slip #${deleteTarget.slip_no || deleteTarget.daily_sl_no} deleted successfully.`);
      setTimeout(() => setToastMessage(''), 3000);
    } catch (err) {
      alert(err.message || 'Failed to delete entry');
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const getLocalDateString = (d = new Date()) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const TODAY = getLocalDateString();

  // Statement separation: 'settled' (finalized statement) vs 'pending' (pending intake slips)
  const [statementMode, setStatementMode] = useState('settled');

  // Filters
  const [fromDate, setFromDate] = useState(TODAY);
  const [toDate, setToDate] = useState(TODAY);
  const [selectedParty, setSelectedParty] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [showMobileFilters, setShowMobileFilters] = useState(false); // 'All' | 'Rate pending' | 'Rate set'
  const [searchQuery, setSearchQuery] = useState('');

  // WhatsApp Share Modal state
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareParty, setShareParty] = useState('');
  const [shareEntry, setShareEntry] = useState(null); // When set, shares a specific slip rate grid
  const [sharePhone, setSharePhone] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const [offlineRateFixes, setOfflineRateFixes] = useState([]);

  // Fetch party masters to auto-pull WhatsApp numbers
  const { data: partiesList = [] } = useParties(activeBranchId);

  const getClientWhatsapp = (partyName) => {
    if (!partyName || !Array.isArray(partiesList)) return '';
    const matched = partiesList.find(
      (p) => p.name && p.name.trim().toUpperCase() === partyName.trim().toUpperCase()
    );
    return matched?.whatsapp_no || matched?.phone || '';
  };

  // Load offline rate fixes from IndexedDB
  useEffect(() => {
    const loadOfflineRates = async () => {
      try {
        const list = await getOfflineRateFixes();
        setOfflineRateFixes(list || []);
      } catch (err) {
        console.warn('[StatementView] Failed to load offline rate fixes:', err);
      }
    };
    loadOfflineRates();
    window.addEventListener('tally:sync-complete', loadOfflineRates);
    window.addEventListener('online', loadOfflineRates);
    return () => {
      window.removeEventListener('tally:sync-complete', loadOfflineRates);
      window.removeEventListener('online', loadOfflineRates);
    };
  }, []);

  // Fetch entries
  const { data: allEntries = [], isLoading, refetch, isFetching } = useQuery({
    queryKey: ['entries', activeBranchId],
    queryFn: async () => {
      const res = await api.get('/entries');
      return res.data || [];
    },
    enabled: !!activeBranchId,
    refetchOnMount: 'always',
  });

  // Merge offline-buffered rates with server entries
  const combinedEntries = useMemo(() => {
    if (!offlineRateFixes.length) return allEntries;
    const rateFixMap = new Map(offlineRateFixes.map((rf) => [rf.entryId, rf]));

    return allEntries.map((e) => {
      const offlineRf = rateFixMap.get(e.id);
      if (offlineRf) {
        return {
          ...e,
          status: 'LOCKED',
          rates: offlineRf.rates,
          isOfflinePending: true,
        };
      }
      return e;
    });
  }, [allEntries, offlineRateFixes]);

  // Counts for Settled and Pending modes
  const settledCount = useMemo(() => {
    return combinedEntries.filter((e) => {
      const d = e.entry_date ? e.entry_date.split('T')[0] : '';
      if (d < fromDate || d > toDate) return false;
      return e.status !== 'RATE_PENDING';
    }).length;
  }, [combinedEntries, fromDate, toDate]);

  const pendingCount = useMemo(() => {
    return combinedEntries.filter((e) => {
      const d = e.entry_date ? e.entry_date.split('T')[0] : '';
      if (d < fromDate || d > toDate) return false;
      return e.status === 'RATE_PENDING';
    }).length;
  }, [combinedEntries, fromDate, toDate]);

  // Filter entries
  const filteredEntries = useMemo(() => {
    return combinedEntries.filter((e) => {
      const d = e.entry_date ? e.entry_date.split('T')[0] : '';
      if (d < fromDate || d > toDate) return false;
      if (selectedParty && e.party_name !== selectedParty) return false;

      // Mode separation: separate reports/statements from pending intakes
      if (statementMode === 'settled' && e.status === 'RATE_PENDING') return false;
      if (statementMode === 'pending' && e.status !== 'RATE_PENDING') return false;

      if (statusFilter === 'Rate pending' && e.status !== 'RATE_PENDING') return false;
      if (statusFilter === 'Rate set' && e.status !== 'LOCKED') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const str = `${e.party_name} ${e.vehicle_no || ''} ${e.remarks || ''}`.toLowerCase();
        if (!str.includes(q)) return false;
      }
      return true;
    });
  }, [combinedEntries, fromDate, toDate, selectedParty, statementMode, statusFilter, searchQuery]);

  // Statistics
  const totalNetKg = useMemo(() => {
    return filteredEntries.reduce((sum, e) => sum + (parseFloat(e.net_kg) || 0), 0);
  }, [filteredEntries]);

  const pendingRateCount = useMemo(() => {
    return filteredEntries.filter((e) => e.status === 'RATE_PENDING').length;
  }, [filteredEntries]);

  // Unique parties for filter
  const partiesInEntries = useMemo(() => {
    const set = new Set(allEntries.map((e) => e.party_name).filter(Boolean));
    return Array.from(set).sort();
  }, [allEntries]);

  const setDatePreset = (preset) => {
    const today = new Date();
    if (preset === 'today') {
      const str = today.toISOString().split('T')[0];
      setFromDate(str);
      setToDate(str);
    } else if (preset === 'yesterday') {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      const str = y.toISOString().split('T')[0];
      setFromDate(str);
      setToDate(str);
    } else if (preset === '7days') {
      const past = new Date(today);
      past.setDate(past.getDate() - 6);
      setFromDate(getLocalDateString(past));
      setToDate(getLocalDateString(today));
    } else if (preset === 'month') {
      const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
      setFromDate(getLocalDateString(firstOfMonth));
      setToDate(getLocalDateString(today));
    }
  };

  // WhatsApp / Share Message generation
  const whatsappMessage = useMemo(() => {
    const formatDisplayDate = (dateStr) => {
      const ymd = String(dateStr || '').split('T')[0];
      const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return match ? `${match[3]}-${match[2]}-${match[1]}` : ymd;
    };

    const isSingleDay = fromDate === toDate;
    const dateLabel = isSingleDay
      ? `Date: ${formatDisplayDate(fromDate)}`
      : `Period: ${formatDisplayDate(fromDate)} to ${formatDisplayDate(toDate)}`;

    const formatSlipLine = (entry, idx, includeParty = false) => {
      const rawSl = entry.daily_sl_no || entry.slip_no;
      const slipPrefix = rawSl ? `${formatSlipLabel(entry)} · ` : '';
      const partyPrefix = includeParty ? `${entry.party_name} · ` : '';
      let block = `${idx + 1}) ${partyPrefix}${slipPrefix}${entry.vehicle_no || 'No Vehicle'}\n`;

      const lots = getEntryLots(entry);
      const { totalBoxes: entryBoxes } = getEntryBoxStats(entry);
      const entryNetKg = parseFloat(entry.net_kg) || 0;

      if (lots.length === 0) {
        block += `   Rates: Rate Pending\n\n`;
      } else {
        lots.forEach((lot) => {
          const pStr = lot.parts
            .map((p) => {
              const pct = p.pct || 100;
              const computedKg =
                p.weight_kg !== null && p.weight_kg !== undefined
                  ? p.weight_kg
                  : entryBoxes > 0 && entryNetKg > 0
                  ? (entryNetKg / entryBoxes) * (Number(lot.box_count) || 0) * (pct / 100)
                  : null;
              const weightPrefix =
                computedKg !== null ? `${Number(Math.round(computedKg * 100) / 100)} kgs ` : '';
              const pctLabel = lot.isMixed ? ` (${pct}%)` : '';
              const rateStr =
                p.rate !== null && p.rate !== undefined
                  ? ` ₹${p.rate}`
                  : entry.status === 'RATE_PENDING'
                  ? ' (Rate Pending)'
                  : ' ₹—';
              return `${weightPrefix}${p.fish}${pctLabel}${rateStr}`;
            })
            .join(', ');
          block += `   ${lot.box_count} ${lot.box_count === 1 ? 'Box' : 'Boxes'}: ${pStr}${
            lot.isMixed && lot.avgRate ? ` (Avg: ₹${lot.avgRate}/kg)` : ''
          }\n`;
        });
        block += '\n';
      }
      return block;
    };

    const appendTotalsFooter = (totalIce, totalNet, totalBoxes) => {
      return (
        `Total ice: ${Number(totalIce).toLocaleString()} kg\n` +
        `Total net: ${Number(totalNet).toLocaleString()} kg\n` +
        `Total box: ${Number(totalBoxes).toLocaleString()} ${totalBoxes === 1 ? 'box' : 'boxes'}`
      );
    };

    if (shareEntry) {
      const entryDateStr = shareEntry.entry_date ? shareEntry.entry_date.split('T')[0] : fromDate;
      let msg = `Indo Fish Meal & Oil Co. Pvt. Ltd.\nDate: ${formatDisplayDate(entryDateStr)}\nParty: ${shareEntry.party_name}\n\n`;
      msg += formatSlipLine(shareEntry, 0, false);
      const { totalBoxes } = getEntryBoxStats(shareEntry);
      msg += appendTotalsFooter(
        parseFloat(shareEntry.ice_water_kg) || 0,
        parseFloat(shareEntry.net_kg) || 0,
        totalBoxes
      );
      return msg;
    }

    if (!shareParty) {
      let msg = `Indo Fish Meal & Oil Co. Pvt. Ltd.\nProcurement Statement · ${dateLabel}\nBranch: ${activeBranch?.branch_name || 'Ullal'}\n\n`;
      let totalIce = 0;
      let totalNet = 0;
      let totalBoxes = 0;
      filteredEntries.forEach((e, idx) => {
        totalIce += parseFloat(e.ice_water_kg) || 0;
        totalNet += parseFloat(e.net_kg) || 0;
        totalBoxes += getEntryBoxStats(e).totalBoxes;
        msg += formatSlipLine(e, idx, true);
      });
      msg += `Total slips: ${filteredEntries.length}\n${appendTotalsFooter(totalIce, totalNet, totalBoxes)}`;
      return msg;
    }

    const partyEntries = combinedEntries.filter((e) => {
      const d = e.entry_date ? e.entry_date.split('T')[0] : '';
      return e.party_name === shareParty && d >= fromDate && d <= toDate;
    });

    let msg = `Indo Fish Meal & Oil Co. Pvt. Ltd.\n${dateLabel}\nParty: ${shareParty}\n\n`;
    let partyTotalIce = 0;
    let partyTotalNet = 0;
    let partyTotalBoxes = 0;

    partyEntries.forEach((e, idx) => {
      partyTotalIce += parseFloat(e.ice_water_kg) || 0;
      partyTotalNet += parseFloat(e.net_kg) || 0;
      partyTotalBoxes += getEntryBoxStats(e).totalBoxes;
      msg += formatSlipLine(e, idx, false);
    });

    msg += appendTotalsFooter(partyTotalIce, partyTotalNet, partyTotalBoxes);
    return msg;
  }, [shareEntry, shareParty, fromDate, toDate, combinedEntries, filteredEntries, activeBranch]);

  const handleOpenShare = (targetPartyOverride = null, targetEntry = null) => {
    const resolvedParty = targetEntry
      ? targetEntry.party_name
      : targetPartyOverride !== null
      ? targetPartyOverride
      : selectedParty || partiesInEntries[0] || '';

    setShareEntry(targetEntry);
    setShareParty(resolvedParty);
    setSharePhone(getClientWhatsapp(resolvedParty));
    setShareModalOpen(true);
  };

  const handleSendWhatsApp = () => {
    const cleanedPhone = sharePhone.replace(/\D/g, '');
    const url = `https://wa.me/${cleanedPhone}?text=${encodeURIComponent(whatsappMessage)}`;
    window.open(url, '_blank');
    setShareModalOpen(false);
    setToastMessage(`WhatsApp opened for ${shareParty || 'all clients'}`);
    setTimeout(() => setToastMessage(''), 4000);
  };

  const handleCopySummary = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(whatsappMessage);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = whatsappMessage;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setToastMessage('Summary copied to clipboard');
      setTimeout(() => setToastMessage(''), 3000);
    } catch (err) {
      console.warn('Copy error:', err);
      setToastMessage('Failed to copy to clipboard');
      setTimeout(() => setToastMessage(''), 3000);
    }
  };

  const handleExportExcel = () => {
    if (filteredEntries.length === 0) {
      setToastMessage('No entries to export for selected dates/filters');
      setTimeout(() => setToastMessage(''), 3000);
      return;
    }

    const fileName = exportStatementToExcel({
      entries: filteredEntries,
      fromDate,
      toDate,
      branchCode: activeBranch?.branch_code || 'BRANCH',
      getEntryLots,
      getRateSummary,
    });

    setToastMessage(
      fromDate === toDate
        ? `Exported ${filteredEntries.length} slips (${fileName})`
        : `Exported datewise sheets report (${fileName})`
    );
    setTimeout(() => setToastMessage(''), 3000);
  };

  const handleExportPDF = () => {
    if (filteredEntries.length === 0) {
      setToastMessage('No entries to print for selected dates/filters');
      setTimeout(() => setToastMessage(''), 3000);
      return;
    }

    const isDailyReport = fromDate === toDate;
    const branchCode = activeBranch?.branch_code || 'ULLAL';
    const branchName = activeBranch?.branch_name || 'Ullal Unit';
    const title = `Daily Statement - ${branchName}`;

    const totalGross = filteredEntries.reduce((s, e) => s + (parseFloat(e.gross_loaded_kg) || 0), 0);
    const totalTare = filteredEntries.reduce((s, e) => s + (parseFloat(e.empty_tare_kg) || 0), 0);
    const totalIce = filteredEntries.reduce((s, e) => s + (parseFloat(e.ice_water_kg) || 0), 0);
    const totalNet = filteredEntries.reduce((s, e) => s + (parseFloat(e.net_kg) || 0), 0);

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      window.print();
      return;
    }

    const tableRowsHtml = filteredEntries
      .map((e, idx) => {
        const lots = getEntryLots(e);
        const rateHtml =
          e.status === 'RATE_PENDING'
            ? '<span style="color:#b45309; font-weight: bold;">Rate Pending</span>'
            : lots.length > 0
            ? lots
                .map((l) => {
                  const partsHtml = l.parts
                    .map(
                      (p) =>
                        `<div style="display:flex; justify-content:space-between; gap:10px; font-size:10.5px; padding:1px 0;">
                           <span>${p.fish}${l.isMixed ? ` <span style="color:#64748b;">(${p.pct}%)</span>` : ''}</span>
                           <strong style="font-family:monospace;">₹${p.rate !== null && p.rate !== undefined ? p.rate : '—'}</strong>
                         </div>`
                    )
                    .join('');
                  return `
                    <div style="margin-bottom: 5px; padding: 4px 6px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; text-align: left;">
                      <div style="display:flex; justify-content:space-between; font-weight:bold; font-size:10px; color:#334155; border-bottom:1px solid #e2e8f0; padding-bottom:2px; margin-bottom:3px;">
                        <span>${l.box_count} ${l.box_count === 1 ? 'Box' : 'Boxes'} ${l.isMixed ? '· Mixed' : ''}</span>
                        ${l.isMixed && l.avgRate ? `<span style="color:#1d4ed8; font-family:monospace;">Avg: ₹${l.avgRate}</span>` : ''}
                      </div>
                      ${partsHtml}
                    </div>
                  `;
                })
                .join('')
            : '—';

        const dateStr = e.entry_date ? e.entry_date.split('T')[0] : '';

        return `
          <tr>
            <td style="text-align: center; font-weight: bold;">${idx + 1}</td>
            ${!isDailyReport ? `<td>${dateStr}</td>` : ''}
            <td style="font-family: monospace;">${formatSlipLabel(e)}</td>
            <td><strong>${e.party_name}</strong></td>
            <td style="font-family: monospace;">${e.vehicle_no || ''}</td>
            <td style="text-align: right; font-family: monospace;">${Number(e.gross_loaded_kg || 0).toLocaleString()}</td>
            <td style="text-align: right; font-family: monospace;">${Number(e.empty_tare_kg || 0).toLocaleString()}</td>
            <td style="text-align: right; font-family: monospace;">${Number(e.ice_water_kg || 0).toLocaleString()}</td>
            <td style="text-align: right; font-family: monospace; font-weight: bold;">${Number(e.net_kg || 0).toLocaleString()}</td>
            <td style="font-size: 11px;">${e.remarks || '—'}</td>
            <td style="text-align: right; font-family: monospace; font-size: 11px;">${rateHtml}</td>
          </tr>
        `;
      })
      .join('');

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>${title}</title>
          <style>
            @page {
              size: A4 landscape;
              margin: 10mm;
            }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              color: #0f172a;
              margin: 0;
              padding: 16px;
              font-size: 12px;
            }
            .header {
              border-bottom: 2px solid #0f172a;
              padding-bottom: 12px;
              margin-bottom: 16px;
              display: flex;
              justify-content: space-between;
              align-items: flex-start;
            }
            .title {
              font-size: 18px;
              font-weight: 900;
              text-transform: uppercase;
              letter-spacing: 0.5px;
              margin: 0 0 4px 0;
            }
            .subtitle {
              font-size: 12px;
              color: #475569;
              margin: 0;
            }
            .meta-box {
              text-align: right;
              font-size: 11px;
              color: #334155;
            }
            .summary-strip {
              display: flex;
              gap: 16px;
              background: #f8fafc;
              border: 1px solid #e2e8f0;
              padding: 10px 16px;
              border-radius: 8px;
              margin-bottom: 16px;
              font-size: 12px;
            }
            .summary-item strong {
              font-size: 13px;
              color: #0f172a;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 24px;
            }
            th {
              background-color: #f1f5f9;
              color: #334155;
              font-size: 11px;
              font-weight: 700;
              text-transform: uppercase;
              border: 1px solid #cbd5e1;
              padding: 6px 8px;
              text-align: left;
            }
            td {
              border: 1px solid #e2e8f0;
              padding: 6px 8px;
              vertical-align: middle;
            }
            tr:nth-child(even) td {
              background-color: #f8fafc;
            }
            .total-row td {
              background-color: #f1f5f9;
              font-weight: bold;
              border-top: 2px solid #334155;
              border-bottom: 2px solid #334155;
            }
            .signatures {
              margin-top: 40px;
              display: flex;
              justify-content: space-between;
              page-break-inside: avoid;
            }
            .signature-box {
              width: 28%;
              text-align: center;
              border-top: 1px solid #64748b;
              padding-top: 6px;
              font-size: 11px;
              font-weight: 600;
              color: #475569;
            }
            @media print {
              .no-print {
                display: none !important;
              }
              body {
                padding: 0 !important;
              }
            }
          </style>
        </head>
        <body>
          <!-- Mobile & Desktop Top Bar with Back to App navigation (Hidden on print) -->
          <div class="no-print" style="position: sticky; top: 0; left: 0; right: 0; background: #0f172a; color: white; padding: 12px 16px; margin: -16px -16px 16px -16px; display: flex; justify-content: space-between; align-items: center; z-index: 1000; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);">
            <button onclick="if (window.opener) { window.close(); } else if (history.length > 1) { history.back(); } else { window.close(); }" style="background: #334155; color: white; border: 1px solid #475569; padding: 8px 16px; border-radius: 8px; font-weight: bold; font-size: 13px; cursor: pointer; display: flex; align-items: center; gap: 6px;">
              ← Back to App
            </button>
            <div style="display: flex; gap: 8px;">
              <button onclick="window.print()" style="background: #f59e0b; color: #78350f; border: none; padding: 8px 16px; border-radius: 8px; font-weight: bold; font-size: 13px; cursor: pointer;">
                🖨️ Print / Save PDF
              </button>
              <button onclick="window.close()" style="background: #475569; color: white; border: none; padding: 8px 14px; border-radius: 8px; font-weight: bold; font-size: 13px; cursor: pointer;">
                ✕ Close
              </button>
            </div>
          </div>
          <div class="header">
            <div>
              <h1 class="title">Indo Fish Meal &amp; Oil Co. Pvt. Ltd.</h1>
              <p class="subtitle">Procurement Statement · <strong>${branchName} (${branchCode})</strong></p>
            </div>
            <div class="meta-box">
              <div><strong>${fromDate === toDate ? 'Date:' : 'Period:'}</strong> ${fromDate === toDate ? fromDate : `${fromDate} to ${toDate}`}</div>
              <div><strong>Generated:</strong> ${new Date().toLocaleString()}</div>
              <div><strong>Status:</strong> ${statusFilter}</div>
            </div>
          </div>

          <div class="summary-strip">
            <div class="summary-item">Total Slips: <strong>${filteredEntries.length}</strong></div>
            <div class="summary-item">Total Gross: <strong>${Number(totalGross).toLocaleString()} kg</strong></div>
            <div class="summary-item">Total Tare: <strong>${Number(totalTare).toLocaleString()} kg</strong></div>
            <div class="summary-item">Total Ice: <strong>${Number(totalIce).toLocaleString()} kg</strong></div>
            <div class="summary-item">Total Net Weight: <strong>${Number(totalNet).toLocaleString()} kg</strong></div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 30px; text-align: center;">#</th>
                ${!isDailyReport ? '<th>Date</th>' : ''}
                <th>Slip No</th>
                <th>Party Name</th>
                <th>Vehicle No</th>
                <th style="text-align: right;">Gross (kg)</th>
                <th style="text-align: right;">Tare (kg)</th>
                <th style="text-align: right;">Ice (kg)</th>
                <th style="text-align: right;">Net (kg)</th>
                <th>Remarks / Mix</th>
                <th style="text-align: right;">Rate (₹/kg)</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
              <tr class="total-row">
                <td colspan="${!isDailyReport ? 5 : 4}" style="text-align: right; padding-right: 12px;">TOTALS:</td>
                <td style="text-align: right; font-family: monospace;">${Number(totalGross).toLocaleString()}</td>
                <td style="text-align: right; font-family: monospace;">${Number(totalTare).toLocaleString()}</td>
                <td style="text-align: right; font-family: monospace;">${Number(totalIce).toLocaleString()}</td>
                <td style="text-align: right; font-family: monospace;">${Number(totalNet).toLocaleString()}</td>
                <td></td>
                <td></td>
              </tr>
            </tbody>
          </table>

          <div class="signatures">
            <div class="signature-box">Weighbridge Staff Signature</div>
            <div class="signature-box">Billing Admin Signature</div>
            <div class="signature-box">Authorized Signatory</div>
          </div>

          <script>
            window.focus();
            setTimeout(() => {
              window.print();
            }, 350);
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();

    setToastMessage('PDF report opened for print/save');
    setTimeout(() => setToastMessage(''), 3000);
  };

  return (
    <div className="space-y-3 w-full">
      {/* Header */}
      <div className="light-card p-4 rounded-2xl flex items-center justify-between">
        <div>
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-amber-600" />
            Daily Statement
          </h2>
          <p className="text-xs text-slate-500">
            <span className="font-semibold text-slate-700">{fromDate === toDate ? 'Date: ' : 'Period: '}</span>
            <span>{fromDate === toDate ? fromDate : `${fromDate} to ${toDate}`}</span> · {activeBranch?.branch_name}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onNewEntry && (
            <button
              onClick={onNewEntry}
              className="text-xs font-bold px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1 shadow-sm transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>New Entry</span>
            </button>
          )}
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin text-amber-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* Offline Rate Fixes Indicator Banner */}
      {offlineRateFixes.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span>
              <strong>{offlineRateFixes.length} rate fix{offlineRateFixes.length > 1 ? 'es' : ''}</strong> saved locally in offline buffer.
            </span>
          </div>
          <span className="text-[10px] bg-amber-200/80 px-2 py-0.5 rounded font-bold">Auto-syncing on reconnect</span>
        </div>
      )}

      {toastMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold">
          {toastMessage}
        </div>
      )}

      {/* Primary Statement / Report Mode Selector */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setStatementMode('settled')}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
            statementMode === 'settled'
              ? 'bg-amber-500 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <FileCheck className="w-3.5 h-3.5 shrink-0" />
          <span>Settled</span>
          <span className={`text-[10px] px-1.5 rounded-full font-mono font-bold ${
            statementMode === 'settled' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600'
          }`}>
            {settledCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatementMode('pending')}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
            statementMode === 'pending'
              ? 'bg-amber-500 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Pending</span>
          <span className={`text-[10px] px-1.5 rounded-full font-mono font-bold ${
            statementMode === 'pending'
              ? 'bg-amber-600 text-white'
              : pendingCount > 0
              ? 'bg-amber-100 text-amber-800 border border-amber-300'
              : 'bg-slate-100 text-slate-600'
          }`}>
            {pendingCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatementMode('all')}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
            statementMode === 'all'
              ? 'bg-amber-500 text-white shadow-sm'
              : 'bg-white text-slate-500 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <span>All</span>
          <span className={`text-[10px] px-1.5 rounded-full font-mono font-bold ${
            statementMode === 'all' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600'
          }`}>
            {settledCount + pendingCount}
          </span>
        </button>
      </div>

      {/* Mobile Compact Filter Toggle Bar */}
      <div className="sm:hidden flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
        <div className="text-[11px] font-semibold text-slate-600 truncate">
          {fromDate === toDate ? fromDate : `${fromDate} → ${toDate}`}
          {selectedParty ? ` · ${selectedParty}` : ''}
          {statusFilter !== 'All' ? ` · ${statusFilter}` : ''}
        </div>
        <button
          type="button"
          onClick={() => setShowMobileFilters((v) => !v)}
          className="text-[11px] font-bold text-amber-600 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg shrink-0"
        >
          {showMobileFilters ? 'Hide Filters' : 'Filters'}
        </button>
      </div>

      {/* Filter Control Box */}
      <div className={`light-card p-2.5 sm:p-3 rounded-xl space-y-2 ${showMobileFilters ? 'block' : 'hidden sm:block'}`}>
        {/* Top Row: Quick Date Presets + Reset */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {[
            ['today', 'Today'],
            ['yesterday', 'Yesterday'],
            ['7days', '7 Days'],
            ['month', 'This Month'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setDatePreset(key)}
              className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 whitespace-nowrap transition-colors"
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setDatePreset('today');
              setSelectedParty('');
              setStatusFilter('All');
              setSearchQuery('');
            }}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 ml-auto whitespace-nowrap transition-colors"
          >
            Reset
          </button>
        </div>

        {/* Middle Row: Dates, Party, Search */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <div className="min-w-0">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
              From
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full min-w-0 max-w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500 box-border"
            />
          </div>
          <div className="min-w-0">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
              To
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full min-w-0 max-w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500 box-border"
            />
          </div>
          <div className="min-w-0">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
              Party
            </label>
            <select
              value={selectedParty}
              onChange={(e) => setSelectedParty(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
            >
              <option value="">All Parties</option>
              {partiesInEntries.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
              Search
            </label>
            <input
              type="text"
              placeholder="Vehicle, remarks..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>
        </div>

        {/* Bottom Row: Status filter chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {['All', 'Rate pending', 'Rate set'].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border whitespace-nowrap transition-all ${
                statusFilter === s
                  ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Compact Summary Strip */}
      <div className="grid grid-cols-3 divide-x divide-slate-200 bg-white border border-slate-200 rounded-xl py-2">
        <div className="px-2 text-center">
          <span className="text-base sm:text-lg font-black font-mono text-slate-900 leading-tight block">
            {filteredEntries.length}
          </span>
          <span className="text-[10px] font-medium text-slate-500">Entries</span>
        </div>
        <div className="px-2 text-center">
          <span className="text-base sm:text-lg font-black font-mono text-blue-700 leading-tight block">
            {filteredEntries.length} / {filteredEntries.length}
          </span>
          <span className="text-[10px] font-medium text-slate-500">Weighed</span>
        </div>
        <div className="px-2 text-center">
          <span className="text-base sm:text-lg font-black font-mono text-slate-900 leading-tight block">
            {Number(totalNetKg).toLocaleString()}
          </span>
          <span className="text-[10px] font-medium text-slate-500">Net kg</span>
        </div>
      </div>

      {/* Flat Action Row: WhatsApp Share, Excel Export, PDF Export (single row on all screens) */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => handleOpenShare()}
          className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm flex items-center justify-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.98]"
        >
          <Send className="w-3.5 h-3.5 shrink-0" />
          <span>WhatsApp</span>
        </button>

        <button
          type="button"
          onClick={handleExportExcel}
          className="py-2.5 px-3 rounded-xl border border-slate-200 bg-white font-bold text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
        >
          <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>Excel</span>
        </button>
        <button
          type="button"
          onClick={handleExportPDF}
          className="py-2.5 px-3 rounded-xl border border-slate-200 bg-white font-bold text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
        >
          <Printer className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>PDF</span>
        </button>
      </div>

      {/* Procurement Slips Section (Header + Cards / Table Switcher) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between pb-0.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {statementMode === 'pending'
                ? 'Pending Intake Slips'
                : statementMode === 'settled'
                ? 'Settled Statements'
                : 'Procurement Slips'}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
              {filteredEntries.length}
            </span>
          </div>
          <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                viewMode === 'cards'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Cards View (matches Billing cards)"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg transition-all ${
                viewMode === 'table'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Table View"
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
          </div>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="light-card rounded-2xl p-8 text-center space-y-3">
            <p className="text-slate-500 text-xs font-medium">
              {statementMode === 'pending'
                ? `No pending intake slips for ${activeBranch?.branch_name}. All slips have rates set!`
                : statementMode === 'settled'
                ? `No settled statements for ${activeBranch?.branch_name} on ${fromDate === toDate ? fromDate : `${fromDate} to ${toDate}`}.`
                : `No entries found for ${activeBranch?.branch_name} on ${fromDate === toDate ? fromDate : `${fromDate} to ${toDate}`}.`}
            </p>
            {availableBranches && availableBranches.length > 1 && (
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {availableBranches
                  .filter((b) => b.branch_id !== activeBranchId)
                  .map((other) => (
                    <button
                      key={other.branch_id}
                      type="button"
                      onClick={() => setActiveBranchId(other.branch_id)}
                      className="text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-xl px-3.5 py-2 transition-all shadow-sm"
                    >
                      Switch to {other.branch_name} ({other.branch_code}) →
                    </button>
                  ))}
              </div>
            )}
          </div>
        ) : viewMode === 'cards' ? (
          /* Cards View - Matching Billing Module Cards */
          <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3">
            {filteredEntries.map((entry, idx) => {
              const needsRate = entry.status === 'RATE_PENDING';
              const rateInfo = getRateSummary(entry);

              return (
                <div key={entry.id} className="light-card p-3 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center font-mono font-bold text-xs">
                        {entry.daily_sl_no ? `#${entry.daily_sl_no}` : '—'}
                      </span>
                      <div>
                        <h4 className="font-bold text-sm text-slate-900 leading-tight">{entry.party_name}</h4>
                        {fromDate !== toDate && entry.date && (
                          <span className="text-[10px] text-slate-400 font-mono font-medium block">
                            {entry.date}
                          </span>
                        )}
                      </div>
                    </div>
                    {needsRate ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        <Clock className="w-3 h-3 text-amber-600" /> Rate Pending
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Admin Approved
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 font-mono">
                    {entry.remarks || getEntryLots(entry).map((l) => `${l.box_count} Box${l.box_count > 1 ? 'es' : ''} ${l.parts.map((p) => p.fish).join('/')}`).join(' · ') || 'No remarks'}
                  </p>

                  <div className="flex items-center justify-between gap-2 text-xs pt-1 border-t border-slate-100 font-mono">
                    <span className="text-slate-500">
                      {entry.vehicle_no || 'Weights recorded'} · Ice: {Number(entry.ice_water_kg || 0).toLocaleString()} kg · Net: <strong className="text-slate-800">{Number(entry.net_kg).toLocaleString()} kg</strong>
                    </span>
                    <span className={`font-bold text-sm shrink-0 ${needsRate ? 'text-amber-600 font-medium' : 'text-amber-700'}`}>
                      {needsRate ? 'Rate pending' : rateInfo.rateLabel}
                    </span>
                  </div>

                  {/* Rate Breakdown and Slip Value */}
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono space-y-1">
                    {rateInfo.breakdown ? (
                      <div className="text-[11px] text-slate-600 truncate" title={rateInfo.breakdown}>
                        {rateInfo.breakdown}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400 italic">
                        {needsRate ? 'Waiting for rate approval' : 'Standard benchmark pricing'}
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60">
                      <span className="text-slate-500 font-medium">Total Slip Value:</span>
                      <span className="font-bold text-slate-900">
                        {needsRate ? '—' : `₹${rateInfo.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </span>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleOpenShare(entry.party_name, entry)}
                      className="flex-1 py-1.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center justify-center gap-1 whitespace-nowrap shadow-2xs transition-colors"
                      title="Send this rate slip on WhatsApp"
                    >
                      <Send className="w-3.5 h-3.5 shrink-0" />
                      <span>WhatsApp</span>
                    </button>
                    {onEditEntry && (
                      <button
                        type="button"
                        onClick={() => onEditEntry(entry)}
                        className="flex-1 py-1.5 px-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-bold text-[11px] hover:bg-slate-100 flex items-center justify-center gap-1 whitespace-nowrap shadow-2xs transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>Edit Slip</span>
                      </button>
                    )}
                    {(isOwner || isBilling) && onNavigateToRates && (
                      needsRate ? (
                        <button
                          type="button"
                          onClick={() => onNavigateToRates(entry.id)}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-bold text-[11px] flex items-center justify-center gap-1 whitespace-nowrap shadow-2xs transition-all active:scale-95"
                        >
                          <IndianRupee className="w-3.5 h-3.5 shrink-0" />
                          <span>Set Rate</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigateToRates(entry.id)}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold text-[11px] hover:bg-amber-50 flex items-center justify-center gap-1 whitespace-nowrap shadow-2xs transition-colors"
                        >
                          <IndianRupee className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>Edit Rates</span>
                        </button>
                      )
                    )}
                    {(isOwner || isBilling) && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setDeleteTarget(entry);
                        }}
                        className="py-1.5 px-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[11px] hover:bg-rose-100 flex items-center justify-center gap-1 whitespace-nowrap shadow-2xs transition-colors shrink-0"
                        title="Delete Slip"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        <span className="hidden sm:inline">Delete</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Table View - Spreadsheet / Compact Datatable */
          <div className="light-card rounded-2xl overflow-hidden overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-2.5 px-3">SL</th>
                  <th className="py-2.5 px-3">Party / Vehicle</th>
                  <th className="py-2.5 px-3 text-right">Ice kg</th>
                  <th className="py-2.5 px-3 text-right">Net kg</th>
                  <th className="py-2.5 px-3 text-right">Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredEntries.map((e, idx) => {
                  const needsRate = e.status === 'RATE_PENDING';
                  return (
                    <tr key={e.id} className="hover:bg-slate-50/50">
                      <td className="py-3 px-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                        {formatSlipLabel(e)}
                      </td>
                      <td className="py-3 px-3">
                        <strong className="text-slate-900 block text-sm">{e.party_name}</strong>
                        <span className="text-slate-500 font-mono text-[11px] block">
                          {e.vehicle_no || 'Weights pending'}
                        </span>
                        <div className="flex items-center gap-2 mt-0.5">
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              handleOpenShare(e.party_name, e);
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 hover:text-emerald-800 transition-colors"
                            title="Send this slip on WhatsApp"
                          >
                            <Send className="w-2.5 h-2.5" />
                            <span>WhatsApp</span>
                          </button>
                          {onEditEntry && (
                            <button
                              type="button"
                              onClick={() => onEditEntry(e)}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 hover:text-amber-800 transition-colors"
                              title="Edit intake slip details (boxes, weights, vehicle)"
                            >
                              <Edit3 className="w-2.5 h-2.5" />
                              <span>Edit</span>
                            </button>
                          )}
                          {(isOwner || isBilling) && (
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setDeleteTarget(e);
                              }}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 hover:text-rose-700 transition-colors"
                              title="Delete this intake slip"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-600">
                        {Number(e.ice_water_kg || 0).toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-800">
                        {Number(e.net_kg).toLocaleString()}
                      </td>
                      <td
                        onClick={() => {
                          if ((isOwner || isBilling) && onNavigateToRates) {
                            onNavigateToRates(e.id);
                          }
                        }}
                        className={`py-3 px-3 text-right font-mono ${
                          isOwner || isBilling ? 'cursor-pointer hover:opacity-80' : ''
                        }`}
                      >
                        {needsRate ? (
                          <div className="inline-flex flex-col items-end gap-1.5">
                            {(isOwner || isBilling) && onNavigateToRates ? (
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  onNavigateToRates(e.id);
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all active:scale-95"
                              >
                                <IndianRupee className="w-3.5 h-3.5" />
                                <span>Set Rate</span>
                              </button>
                            ) : (
                              <span className="text-amber-700 font-bold text-xs bg-amber-50 border border-amber-300 px-2 py-1 rounded-md inline-block">
                                Rate Pending
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1.5 inline-flex flex-col items-end">
                            {getEntryLots(e).map((lot, lIdx) => (
                              <div
                                key={lot.groupId || lIdx}
                                className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-left text-xs leading-tight min-w-[155px] shadow-2xs"
                              >
                                <div className="flex items-center justify-between gap-2 font-bold text-slate-700 pb-1 border-b border-slate-200/70 text-[10px]">
                                  <span className="font-mono text-slate-800 font-black">
                                    {lot.box_count} {lot.box_count === 1 ? 'Box' : 'Boxes'} {lot.isMixed ? '· Mixed' : ''}
                                  </span>
                                  {lot.isMixed && lot.avgRate ? (
                                    <span className="text-blue-700 font-mono font-bold">
                                      Avg ₹{lot.avgRate}
                                    </span>
                                  ) : !lot.isMixed && lot.avgRate ? (
                                    <span className="text-slate-900 font-mono font-bold">
                                      ₹{lot.avgRate}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="pt-1.5 space-y-1">
                                  {lot.parts.map((p, pIdx) => (
                                    <div
                                      key={pIdx}
                                      className="flex items-center justify-between gap-3 text-slate-600 font-mono text-[11px]"
                                    >
                                      <span>
                                        {p.fish} {lot.isMixed ? `(${p.pct}%)` : ''}
                                      </span>
                                      <span className="font-bold text-slate-900">
                                        {p.rate !== null && p.rate !== undefined ? `₹${p.rate}` : '—'}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))}
                            {(isOwner || isBilling) && onNavigateToRates && (
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  onNavigateToRates(e.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 mt-1 rounded-lg border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-slate-600 hover:text-amber-800 text-[10px] font-bold shadow-2xs transition-all"
                                title="Edit rates for this entry"
                              >
                                <IndianRupee className="w-2.5 h-2.5" />
                                <span>Edit rate</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* WhatsApp Share Modal Sheet */}
      {shareModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white max-w-md w-full rounded-3xl p-5 border border-slate-200 shadow-xl space-y-3.5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="font-bold text-base text-slate-900">Send Statement</h3>
              <button
                onClick={() => setShareModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                Client / Vendor
              </label>
              <select
                value={shareParty}
                onChange={(e) => {
                  setShareEntry(null);
                  setShareParty(e.target.value);
                  setSharePhone(getClientWhatsapp(e.target.value));
                }}
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
              >
                <option value="">All Clients (Full Statement)</option>
                {partiesInEntries.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            {shareEntry && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                <span className="font-semibold text-emerald-900">
                  Sending single slip ({formatSlipLabel(shareEntry)})
                </span>
                <button
                  type="button"
                  onClick={() => setShareEntry(null)}
                  className="text-[11px] font-bold text-emerald-700 hover:underline shrink-0"
                >
                  Send all slips for {shareParty}
                </button>
              </div>
            )}

            {shareParty && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Client WhatsApp Number
                  </label>
                  {getClientWhatsapp(shareParty) ? (
                    <span className="text-[10px] font-semibold text-emerald-700">
                      Auto-filled from Masters
                    </span>
                  ) : (
                    <span className="text-[10px] font-medium text-amber-700">
                      Not saved in Masters
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={sharePhone}
                  onChange={(e) => setSharePhone(e.target.value)}
                  placeholder="+91 ..."
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
                />
              </div>
            )}

            <div>
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                Message Preview (Sent to WhatsApp)
              </label>
              <textarea
                readOnly
                value={whatsappMessage}
                className="w-full h-36 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs font-mono text-slate-700 resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopySummary}
                className="py-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 transition-all"
              >
                <Copy className="w-4 h-4 text-slate-500" /> Copy Text
              </button>
              <button
                type="button"
                onClick={handleSendWhatsApp}
                className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md flex items-center justify-center gap-1.5 transition-all"
              >
                <Send className="w-4 h-4" /> Open WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-xl border border-slate-200">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 flex items-center justify-center text-rose-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Delete Slip #{deleteTarget.slip_no || deleteTarget.daily_sl_no}?</h3>
                <p className="text-xs text-slate-500 mt-0.5">Are you sure you want to delete this procurement slip for {deleteTarget.party_name}? This will remove the recorded weight and box lot.</p>
              </div>
            </div>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-sm flex items-center gap-1.5"
              >
                {isDeleting ? 'Deleting...' : 'Yes, Delete Slip'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
