"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Power,
  ShieldCheck,
  Clock,
  Users,
  Send,
  Sparkles,
  CheckCircle2,
  XCircle,
  Trash2,
  Plus,
  RefreshCw,
  Copy,
  Check,
  Image as ImageIcon,
  MessageSquare,
  Lock,
  Loader2,
  KeyRound,
  Smartphone,
  Wifi,
  WifiOff,
  Unlink,
  CalendarClock,
  Search,
  Settings,
  FlaskConical,
  ArrowRight,
  Radio,
} from "lucide-react";

type BridgeState = {
  connected: boolean;
  bridgeOnline: boolean;
  phone: string;
  pairingCode: string;
  pairingCodeAt: number;
  pairingCodeFresh: boolean;
  pairingRequestedAt: number;
  groupScanRequestedAt?: number;
  statusMessage: string;
  bridgeVersion?: string;
  lastHeartbeatAt: number;
  serverNowMs?: number;
};

type AllowedGroup = {
  id: string;
  name: string;
  enabled: boolean;
  shareEnabled?: boolean;
  addedAt?: string;
};

type DetectedGroup = {
  id: string;
  name: string;
  lastSeenAt?: string;
  lastMessage?: string;
};

type WaCsConfig = {
  enabled: boolean;
  autoSchedule: boolean;
  openHourWib: number;
  openMinuteWib: number;
  closeHourWib: number;
  closeMinuteWib: number;
  ignorePrivateChats: boolean;
  handoffToPrivateChat?: boolean;
  privateSessionMinutes?: number;
  replyGreetings?: boolean;
  storeScope: "ALL" | "SUKO" | "MUKU" | "ZES";
  csName: string;
  adminPhone?: string;
  picAlertPhone?: string;
  storeName: string;
  storeSop?: string;
  heavyDailyBudget?: number;
  maxProductsPerReply?: number;
  humanTakeoverMinutes: number;
  replyWithImage: boolean;
  allowedGroups: AllowedGroup[];
  detectedGroups: DetectedGroup[];
  autoShareEnabled?: boolean;
  autoShareDailyTarget?: number;
  autoShareTargetGroupId?: string;
  autoShareTargetGroupName?: string;
  autoShareIntervalMinutes?: number;
  autoShareStartHourWib?: number;
  autoShareEndHourWib?: number;
  fonnteTokenConfigured?: boolean;
  fonnteTokenPreview?: string;
  customGeminiKeyConfigured?: boolean;
  customGeminiKeyPreview?: string;
  aiQuota?: {
    dateWib: string;
    heavyCalls: number;
    flashCalls: number;
    heavyDailyBudget: number;
    heavyRemainingPct: number;
    autoDowngradedToFlash: boolean;
    orchestratorPrimary: string;
    orchestratorFallback: string;
    executorFlash: string;
  };
  serverWibTime?: string;
  withinStoreHours?: boolean;
  updatedAt?: string;
};

type WaCsLog = {
  id: string;
  timestamp: string;
  wibTime?: string;
  source: string;
  groupId?: string;
  groupName?: string;
  senderName?: string;
  message: string;
  decision: string;
  reason: string;
  replyPreview?: string;
  imageUrl?: string | null;
  matchedSku?: string | null;
  elapsedMs?: number;
};

type AutoShareHistoryItem = {
  id: string;
  slotNo?: number;
  wibTime: string;
  article: string;
  sku?: string;
  title: string;
  categoryLabel: string;
  shareType: string;
  priceText: string;
  imageUrl?: string;
  targetGroupName?: string;
};

type DailyPlanItem = {
  slotNo: number;
  plannedTimeWib?: string;
  article: string;
  sku: string;
  title: string;
  categoryId: string;
  categoryLabel: string;
  subType?: string;
  gender?: string;
  shareType: string;
  leadColor?: string;
  readyColors: string[];
  readySizes: string[];
  totalReadyStok: number;
  hargaNormal: number;
  hargaPromo?: number | null;
  promoLabel?: string;
  priceText: string;
  imageUrl: string;
  caption: string;
  captionEdited?: boolean;
  liveVerified?: boolean;
  liveVerifiedAtWib?: string;
  status: "PENDING" | "SENT" | "SKIPPED_OUT_OF_STOCK" | "SKIPPED_MANUAL" | string;
  sentAtWib?: string;
};

type DailySharePlan = {
  planDateWib: string;
  generatedAtWib: string;
  targetCount: number;
  totalPlanned: number;
  sentCount: number;
  pendingCount: number;
  skippedCount: number;
  liveVerifiedCount: number;
  promoCount: number;
  storeOnlineAtBuild: boolean;
  liveSyncNote: string;
  categoryBreakdown?: Record<string, number>;
  items: DailyPlanItem[];
};

type AutoShareSummary = {
  enabled: boolean;
  dailyTargetCount?: number;
  activeShareGroups?: Array<{ id: string; name: string }>;
  targetGroupId: string;
  targetGroupName: string;
  intervalMinutes: number;
  startHourWib: number;
  endHourWib: number;
  todayDateWib?: string;
  tomorrowDateWib?: string;
  todayCount: number;
  lastSharedAtMs: number;
  recentCount: number;
  nextCategory?: { id: string; label: string; short: string };
  nextMode?: string;
  nextSlot?: { slotNo: number; title: string; article: string; priceText: string } | null;
  dailyPlan?: DailySharePlan | null;
  tomorrowPlan?: DailySharePlan | null;
  categories?: Array<{ id: string; label: string; short: string }>;
  history: AutoShareHistoryItem[];
};

type SimResult = {
  shouldReply: boolean;
  deliveryMode?: string;
  reason: string;
  intent?: string;
  groupReplyText?: string | null;
  privateMessages?: Array<{
    text: string;
    imageUrl?: string | null;
  }>;
  replyText?: string;
  imageUrl?: string | null;
  replyMessages?: Array<{
    text: string;
    imageUrl?: string | null;
  }>;
  elapsedMs?: number;
};

type WorkspaceTab = "groups" | "share" | "logs" | "settings" | "simulator";

const QUICK_SIM_PROMPTS = [
  "Mas kaos SUKO hitam size L ada ga?",
  "Kak ada kemeja kerja pria warna putih?",
  "Celana olahraga SUKO GO yang ready apa aja?",
  "Produk baru SUKO minggu ini apa aja kak?",
  "Hahaha siap makasih infonya gan",
];

function pad2(n: number) {
  return String(Math.max(0, Math.min(59, Number(n) || 0))).padStart(2, "0");
}

function classifyLogCategory(log: WaCsLog): "REPLIED_PC" | "ESCALATED" | "IGNORED" | "COMMAND" {
  const d = String(log.decision || "").toUpperCase();
  if (d === "ESCALATED_TO_PIC") return "ESCALATED";
  if (d === "COMMAND") return "COMMAND";
  if (
    d.startsWith("DIRECT_PC") ||
    d.startsWith("HANDOFF_PRIVATE") ||
    d.startsWith("REPLIED")
  ) {
    return "REPLIED_PC";
  }
  return "IGNORED";
}

function decisionBadge(decision: string, reason: string) {
  const d = String(decision || "").toUpperCase();
  const r = String(reason || "").toUpperCase();

  if (d === "ESCALATED_TO_PIC") {
    return {
      label: "Eskalasi ke PIC",
      cls: "bg-violet-100 text-violet-800 border-violet-200",
    };
  }
  if (d === "DIRECT_PC_PHOTO" || d === "HANDOFF_PRIVATE_PHOTO" || d === "REPLIED_WITH_IMAGE") {
    return {
      label: "Dijawab ke PC + Foto",
      cls: "bg-emerald-100 text-emerald-800 border-emerald-200",
    };
  }
  if (d === "DIRECT_PC_TEXT" || d === "HANDOFF_PRIVATE_TEXT" || d === "REPLIED_TEXT") {
    return {
      label: "Dijawab ke PC",
      cls: "bg-sky-100 text-sky-800 border-sky-200",
    };
  }
  if (d === "COMMAND") {
    return {
      label: "Perintah PIC",
      cls: "bg-indigo-100 text-indigo-800 border-indigo-200",
    };
  }
  if (r.includes("GROUP_NOT_WHITELISTED")) {
    return {
      label: "Grup Dijeda / Belum Aktif",
      cls: "bg-amber-100 text-amber-800 border-amber-200",
    };
  }
  if (r.includes("STAFF_PROMO_POST")) {
    return {
      label: "Broadcast Promo Staf (Dilewati)",
      cls: "bg-slate-100 text-slate-600 border-slate-200",
    };
  }
  if (r.includes("CASUAL_CHAT")) {
    return {
      label: "Obrolan Umum (Dilewati)",
      cls: "bg-slate-100 text-slate-600 border-slate-200",
    };
  }
  if (r.includes("MASTER_SWITCH_OFF")) {
    return {
      label: "Auto-CS Sedang OFF",
      cls: "bg-rose-100 text-rose-800 border-rose-200",
    };
  }
  if (r.includes("OUTSIDE_STORE_HOURS")) {
    return {
      label: "Di Luar Jam Toko",
      cls: "bg-orange-100 text-orange-800 border-orange-200",
    };
  }
  return {
    label: reason || decision || "Aktivitas",
    cls: "bg-slate-100 text-slate-700 border-slate-200",
  };
}

function getInitials(name?: string): string {
  const clean = String(name || "M").trim();
  if (!clean) return "M";
  const parts = clean.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "M";
}

export default function WaCsSuperAdminPage() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("groups");
  const [config, setConfig] = useState<WaCsConfig | null>(null);
  const [bridge, setBridge] = useState<BridgeState | null>(null);
  const [autoShare, setAutoShare] = useState<AutoShareSummary | null>(null);
  const [logs, setLogs] = useState<WaCsLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [scanningGroups, setScanningGroups] = useState(false);
  const [wakingBridge, setWakingBridge] = useState(false);

  // Pairing WA state
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairPhoneInput, setPairPhoneInput] = useState("085771123000");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Manual group form
  const [newGroupId, setNewGroupId] = useState("");
  const [newGroupName, setNewGroupName] = useState("");

  // Auto-Share & Daily Plan state
  const [planDayView, setPlanDayView] = useState<"today" | "tomorrow">("today");
  const [planFilter, setPlanFilter] = useState<"ALL" | "PENDING" | "SENT" | "SKIPPED">("ALL");
  const [buildingPlan, setBuildingPlan] = useState(false);
  const [syncingPlan, setSyncingPlan] = useState(false);
  const [triggeringShare, setTriggeringShare] = useState(false);
  const [editingSlotNo, setEditingSlotNo] = useState<number | null>(null);
  const [editCaptionDraft, setEditCaptionDraft] = useState("");
  const [savingSlotNo, setSavingSlotNo] = useState<number | null>(null);

  // Chat Log filter & search state
  const [logFilter, setLogFilter] = useState<"ALL" | "REPLIED_PC" | "ESCALATED" | "IGNORED">("ALL");
  const [logSearch, setLogSearch] = useState("");

  // Settings & Simulator state
  const [fonnteTokenInput, setFonnteTokenInput] = useState("");
  const [geminiKeyInput, setGeminiKeyInput] = useState("");
  const [simSender, setSimSender] = useState("Rina");
  const [simMessage, setSimMessage] = useState("Mas kaos SUKO hitam size L ada ga?");
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<SimResult | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const showToast = (type: "ok" | "err", msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/admin/wa-cs", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && data?.config) {
        setConfig(data.config);
        if (data.bridge) setBridge(data.bridge);
        if (data.autoShare) setAutoShare(data.autoShare);
        setLogs(Array.isArray(data.logs) ? data.logs : []);
        if (!silent && data.config.adminPhone) {
          const p = String(data.config.adminPhone);
          setPairPhoneInput(p.startsWith("62") ? "0" + p.slice(2) : p);
        }
      } else if (!silent) {
        showToast("err", data?.error || "Gagal memuat konfigurasi WhatsApp");
      }
    } catch {
      if (!silent) showToast("err", "Koneksi ke server bermasalah");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!pairingBusy && !(bridge?.pairingCodeFresh && !bridge?.connected)) return;
    const timer = setInterval(() => fetchData(true), 2500);
    return () => clearInterval(timer);
  }, [pairingBusy, bridge?.pairingCodeFresh, bridge?.connected, fetchData]);

  useEffect(() => {
    if (bridge?.pairingCodeFresh || bridge?.connected) {
      setPairingBusy(false);
    }
  }, [bridge?.pairingCodeFresh, bridge?.connected]);

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleWakeCloudBridge = async (forceRestart = false) => {
    if (wakingBridge) return;
    setWakingBridge(true);
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "wake-bridge", forceRestart }),
      });
      const data = await res.json();
      if (data?.bridge) setBridge(data.bridge);
      if (data?.cloudWake?.attempted) {
        showToast(
          "ok",
          data?.bridge?.connected
            ? "Cloud Bridge 24/7 aktif & WhatsApp sudah tersambung!"
            : "Membangunkan server Cloud WA Bridge 24/7... (±5-10 detik otomatis tersambung)."
        );
        setTimeout(() => fetchData(true), 4500);
        setTimeout(() => fetchData(true), 10000);
      } else {
        showToast("err", "Server Cloud Bridge belum terdeteksi. Pastikan Cloud Space aktif.");
      }
    } catch {
      showToast("err", "Gagal menghubungi server untuk membangunkan Bridge");
    } finally {
      setWakingBridge(false);
    }
  };

  const handleMasterToggle = async () => {
    if (!config || toggling) return;
    setToggling(true);
    const nextEnabled = !config.enabled;
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle", enabled: nextEnabled }),
      });
      const data = await res.json();
      if (data?.success && data?.config) {
        setConfig(data.config);
        if (nextEnabled) {
          if (bridge?.connected) {
            showToast(
              "ok",
              "Auto-CS AKTIF! Pertanyaan di grup aktif akan langsung dijawab ke Private Chat penanya."
            );
          } else if (data?.cloudWake?.attempted) {
            showToast(
              "ok",
              "Auto-CS dinyalakan & Cloud Bridge sedang dibangunkan... (±5-10 detik tersambung)."
            );
            setTimeout(() => fetchData(true), 4500);
            setTimeout(() => fetchData(true), 10000);
          } else {
            showToast(
              "err",
              "Saklar Auto-CS sudah ON, tapi WA Bridge belum aktif di Cloud (masih butuh Bridge PC/Cloud menyala agar WA tersambung)."
            );
          }
        } else {
          showToast("ok", "Auto-CS NON-AKTIF.");
        }
      } else {
        showToast("err", data?.error || "Gagal mengubah saklar Auto-CS");
      }
    } catch {
      showToast("err", "Gagal menghubungi server");
    } finally {
      setToggling(false);
    }
  };

  const handleSaveSettings = async (extraPatch?: Record<string, unknown>) => {
    if (!config || saving) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        action: "save-config",
        config: {
          enabled: config.enabled,
          autoSchedule: config.autoSchedule,
          openHourWib: config.openHourWib,
          openMinuteWib: config.openMinuteWib,
          closeHourWib: config.closeHourWib,
          closeMinuteWib: config.closeMinuteWib,
          ignorePrivateChats: config.ignorePrivateChats,
          handoffToPrivateChat: true,
          privateSessionMinutes: config.privateSessionMinutes ?? 30,
          replyGreetings: config.replyGreetings ?? true,
          storeScope: config.storeScope,
          csName: config.csName,
          adminPhone: config.adminPhone || "6285771123000",
          picAlertPhone: config.picAlertPhone || "6281296393972",
          storeName: config.storeName,
          storeSop: config.storeSop || "",
          heavyDailyBudget: config.heavyDailyBudget ?? 60,
          maxProductsPerReply: config.maxProductsPerReply ?? 5,
          humanTakeoverMinutes: config.humanTakeoverMinutes,
          replyWithImage: config.replyWithImage,
          allowedGroups: config.allowedGroups,
          autoShareEnabled: config.autoShareEnabled ?? true,
          autoShareDailyTarget: config.autoShareDailyTarget ?? 15,
          autoShareIntervalMinutes: config.autoShareIntervalMinutes ?? 20,
          autoShareStartHourWib: config.autoShareStartHourWib ?? 9,
          autoShareEndHourWib: config.autoShareEndHourWib ?? 21,
          ...(fonnteTokenInput.trim() ? { fonnteToken: fonnteTokenInput.trim() } : {}),
          ...(geminiKeyInput.trim() ? { customGeminiApiKey: geminiKeyInput.trim() } : {}),
          ...(extraPatch || {}),
        },
      };
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data?.success && data?.config) {
        setConfig(data.config);
        setFonnteTokenInput("");
        setGeminiKeyInput("");
        showToast("ok", "Pengaturan tersimpan!");
        fetchData(true);
      } else {
        showToast("err", data?.error || "Gagal menyimpan pengaturan");
      }
    } catch {
      showToast("err", "Gagal menyimpan pengaturan");
    } finally {
      setSaving(false);
    }
  };

  const handleUpsertGroup = async (groupId: string, groupName: string, enabled = true) => {
    const cleanId = groupId.trim();
    if (!cleanId) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert-group",
          groupId: cleanId,
          groupName: groupName.trim() || cleanId,
          enabled,
          shareEnabled: enabled,
        }),
      });
      const data = await res.json();
      if (data?.success && data?.config) {
        setConfig(data.config);
        if (data.autoShare) setAutoShare(data.autoShare);
        setNewGroupId("");
        setNewGroupName("");
        showToast(
          "ok",
          enabled
            ? `Grup "${groupName || cleanId}" AKTIF untuk Auto-Share & Balasan PC!`
            : `Grup "${groupName || cleanId}" DIJEDA (Auto-Share & CS dihentikan di grup ini).`
        );
      } else {
        showToast("err", data?.error || "Gagal memperbarui status grup");
      }
    } catch {
      showToast("err", "Gagal memperbarui grup");
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveGroup = async (groupId: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove-group", groupId }),
      });
      const data = await res.json();
      if (data?.success && data?.config) {
        setConfig(data.config);
        fetchData(true);
        showToast("ok", "Grup dihapus dari daftar aktif.");
      }
    } catch {
      showToast("err", "Gagal menghapus grup");
    } finally {
      setSaving(false);
    }
  };

  const handleRequestGroupScan = async () => {
    setScanningGroups(true);
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request-group-scan" }),
      });
      const d = await res.json();
      if (d?.success) {
        showToast("ok", "Memindai daftar grup terbaru dari WhatsApp... (otomatis ter-update dalam ±5 detik)");
        setTimeout(() => fetchData(true), 5500);
      }
    } catch {
      showToast("err", "Gagal meminta pemindaian grup");
    } finally {
      setTimeout(() => setScanningGroups(false), 3000);
    }
  };

  const handleRequestPairingCode = async () => {
    const cleanPhone = pairPhoneInput.trim();
    if (!cleanPhone) {
      showToast("err", "Masukkan nomor WA terlebih dahulu");
      return;
    }
    setPairingBusy(true);
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request-pairing", phone: cleanPhone }),
      });
      const data = await res.json();
      if (data?.success) {
        if (data.config) setConfig(data.config);
        if (data.bridge) setBridge(data.bridge);
        showToast("ok", "Meminta kode pairing 8 digit dari WhatsApp...");
      } else {
        setPairingBusy(false);
        showToast("err", data?.error || "Gagal meminta kode pairing");
      }
    } catch {
      setPairingBusy(false);
      showToast("err", "Gagal menghubungi server");
    }
  };

  const handleDisconnectWa = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request-logout" }),
      });
      const data = await res.json();
      if (data?.success && data.bridge) {
        setBridge(data.bridge);
        showToast("ok", "Perintah putuskan tautan WA dikirim.");
      }
    } catch {
      showToast("err", "Gagal memutuskan tautan WA");
    } finally {
      setSaving(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear-logs" }),
      });
      const data = await res.json();
      if (data?.success) {
        setLogs([]);
        showToast("ok", "Riwayat Chat Log dibersihkan.");
      }
    } catch {
      showToast("err", "Gagal membersihkan log");
    }
  };

  const handleSimulate = async (customMsg?: string) => {
    const text = (customMsg ?? simMessage).trim();
    if (!text || simLoading) return;
    if (customMsg) setSimMessage(customMsg);
    setSimLoading(true);
    setSimResult(null);
    try {
      const res = await fetch("/api/admin/wa-cs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "simulate",
          message: text,
          senderName: simSender.trim() || "Rina",
          groupName: "SUKO EXCLUSIVE MEMBER",
          isGroup: true,
          ignoreSwitch: true,
        }),
      });
      const data = await res.json();
      if (data?.success) {
        setSimResult(data as SimResult);
        fetchData(true);
      } else {
        showToast("err", data?.error || "Simulasi gagal");
      }
    } catch {
      showToast("err", "Gagal menghubungi AI CS Engine");
    } finally {
      setSimLoading(false);
    }
  };

  const logStats = useMemo(() => {
    let repliedPc = 0;
    let escalated = 0;
    let ignored = 0;
    for (const lg of logs) {
      const c = classifyLogCategory(lg);
      if (c === "REPLIED_PC") repliedPc++;
      else if (c === "ESCALATED") escalated++;
      else if (c === "IGNORED") ignored++;
    }
    return { total: logs.length, repliedPc, escalated, ignored };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((lg) => {
      const cat = classifyLogCategory(lg);
      if (logFilter !== "ALL" && cat !== logFilter) return false;
      if (!q) return true;
      const hay = `${lg.senderName || ""} ${lg.groupName || ""} ${lg.message || ""} ${lg.replyPreview || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [logs, logFilter, logSearch]);

  if (loading || !config) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
          <p className="text-sm font-semibold">Memuat Pusat Kontrol WhatsApp SUKO...</p>
        </div>
      </div>
    );
  }

  const allowedIds = new Set(config.allowedGroups.map((g) => g.id));
  const pendingDetectedGroups = (config.detectedGroups || []).filter((g) => !allowedIds.has(g.id));
  const activeGroups = config.allowedGroups.filter((g) => g.enabled);
  const effectiveLiveNow = config.enabled && (!config.autoSchedule || config.withinStoreHours);

  const selectedPlan: DailySharePlan | null =
    planDayView === "tomorrow" ? autoShare?.tomorrowPlan || null : autoShare?.dailyPlan || null;
  const selectedPlanDateStr =
    planDayView === "tomorrow"
      ? autoShare?.tomorrowDateWib || ""
      : autoShare?.todayDateWib || selectedPlan?.planDateWib || "";

  const tabs: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode; badge?: string | number }> = [
    {
      id: "groups",
      label: "Koneksi & Grup WA",
      icon: <Users className="w-4 h-4" />,
      badge: `${activeGroups.length} Aktif`,
    },
    {
      id: "share",
      label: "Auto-Share & Plan",
      icon: <CalendarClock className="w-4 h-4" />,
      badge: autoShare?.dailyPlan ? `${autoShare.dailyPlan.sentCount}/${autoShare.dailyPlan.totalPlanned}` : undefined,
    },
    {
      id: "logs",
      label: "Chat Log",
      icon: <MessageSquare className="w-4 h-4" />,
      badge: logs.length > 0 ? logs.length : undefined,
    },
    {
      id: "settings",
      label: "Aturan CS & Jam",
      icon: <Settings className="w-4 h-4" />,
    },
    {
      id: "simulator",
      label: "Simulator PC",
      icon: <FlaskConical className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 pb-16">
      {/* HEADER BERSIH & RINGKAS */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3 shadow-2xs">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/super-admin"
              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0 transition-colors"
              aria-label="Kembali ke Super Admin"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                  Pusat Kontrol WhatsApp SUKO
                </h1>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    bridge?.connected
                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${bridge?.connected ? "bg-emerald-500 animate-pulse" : "bg-rose-500"}`} />
                  {bridge?.connected ? `+${bridge.phone || "6285771123000"} Tersambung` : "WA Terputus"}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                Balas langsung via PC (0% notif di grup) • Auto-Plan H-1 &amp; Auto-Sync produk sebelum share • Jam Server: {config.serverWibTime || "-"}
              </p>
            </div>
          </div>

          <button
            onClick={() => fetchData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 shrink-0 cursor-pointer transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
        </div>
      </header>

      {/* TOAST */}
      {toast && (
        <div className="fixed bottom-5 right-4 left-4 sm:left-auto sm:w-96 z-50">
          <div
            className={`rounded-xl px-4 py-3 shadow-lg border text-xs sm:text-sm font-semibold flex items-start gap-2.5 ${
              toast.type === "ok"
                ? "bg-emerald-600 text-white border-emerald-500"
                : "bg-rose-600 text-white border-rose-500"
            }`}
          >
            {toast.type === "ok" ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <XCircle className="w-4 h-4 shrink-0 mt-0.5" />}
            <span>{toast.msg}</span>
          </div>
        </div>
      )}

      <main className="max-w-6xl mx-auto px-4 pt-4 space-y-4">
        {/* 2 KARTU SAKLAR UTAMA RINGKAS SEJAJAR */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Saklar 1: Auto-CS Langsung ke PC */}
          <div
            className={`rounded-2xl p-4 border transition flex items-center justify-between gap-3 ${
              config.enabled
                ? "bg-emerald-50/70 border-emerald-300"
                : "bg-white border-slate-200"
            }`}
          >
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-extrabold text-slate-900">
                  Auto-CS (Langsung Japri PC)
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                    effectiveLiveNow
                      ? "bg-emerald-600 text-white"
                      : config.enabled
                      ? "bg-amber-100 text-amber-800"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {effectiveLiveNow ? "AKTIF MELAYANI" : config.enabled ? "STANDBY JAM BUKA" : "MATI"}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Pertanyaan member di <strong>{activeGroups.length} grup aktif</strong> langsung dijawab sopan ke PC tanpa membalas di grup.
              </p>
            </div>
            <button
              type="button"
              onClick={handleMasterToggle}
              disabled={toggling}
              className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                config.enabled
                  ? "bg-rose-600 hover:bg-rose-700 text-white"
                  : "bg-emerald-600 hover:bg-emerald-700 text-white"
              }`}
            >
              {toggling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
              <span>{config.enabled ? "Matikan CS" : "Nyalakan CS"}</span>
            </button>
          </div>

          {/* Saklar 2: Auto-Share Produk ke Grup Aktif */}
          <div
            className={`rounded-2xl p-4 border transition flex items-center justify-between gap-3 ${
              config.autoShareEnabled
                ? "bg-indigo-50/70 border-indigo-300"
                : "bg-white border-slate-200"
            }`}
          >
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-extrabold text-slate-900">
                  Auto-Share Produk Terjadwal
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                    config.autoShareEnabled
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {config.autoShareEnabled ? "AKTIF" : "MATI"}
                </span>
              </div>
              <p className="text-xs text-slate-600 truncate">
                Tujuan:{" "}
                <strong>
                  {activeGroups.length > 0
                    ? activeGroups.map((g) => g.name).join(", ")
                    : "Belum ada grup diaktifkan"}
                </strong>{" "}
                • Terkirim hari ini: <strong>{autoShare?.todayCount ?? 0}</strong>
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                if (!config.autoShareEnabled && activeGroups.length === 0) {
                  setActiveTab("groups");
                  showToast("err", "Aktifkan minimal 1 grup (mis. SUKO EXCLUSIVE MEMBER) terlebih dahulu!");
                  return;
                }
                const nextVal = !Boolean(config.autoShareEnabled);
                setConfig({ ...config, autoShareEnabled: nextVal });
                handleSaveSettings({ autoShareEnabled: nextVal });
              }}
              className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                config.autoShareEnabled
                  ? "bg-rose-600 hover:bg-rose-700 text-white"
                  : "bg-indigo-600 hover:bg-indigo-700 text-white"
              }`}
            >
              <Radio className="w-4 h-4" />
              <span>{config.autoShareEnabled ? "Matikan Share" : "Nyalakan Share"}</span>
            </button>
          </div>
        </div>

        {/* BARIS NAVIGASI 5 TAB RAPI */}
        <div className="bg-white rounded-2xl border border-slate-200 p-1.5 flex items-center gap-1 overflow-x-auto shadow-2xs">
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 whitespace-nowrap cursor-pointer transition ${
                  active
                    ? "bg-slate-900 text-white shadow-2xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                      active ? "bg-white/20 text-white" : "bg-slate-200/80 text-slate-700"
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ===================================================================== */}
        {/* TAB 1: KONEKSI & GRUP WHATSAPP                                         */}
        {/* ===================================================================== */}
        {activeTab === "groups" && (
          <div className="space-y-4">
            {/* Status Koneksi WA */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-5 h-5 text-emerald-600" />
                  <div>
                    <h2 className="text-sm font-extrabold text-slate-900">Koneksi Perangkat WhatsApp</h2>
                    <p className="text-xs text-slate-500">
                      Nomor bot resmi layanan pelanggan &amp; Auto-Share grup SUKO
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${
                    bridge?.connected
                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : bridge?.bridgeOnline
                      ? "bg-amber-50 text-amber-800 border-amber-200"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  }`}
                >
                  {bridge?.connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                  {bridge?.connected
                    ? "TERSAMBUNG AKTIF"
                    : bridge?.bridgeOnline
                    ? "SIAP PAIRING"
                    : "BRIDGE OFFLINE"}
                </span>
              </div>

              {bridge?.connected ? (
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-extrabold text-emerald-950 flex items-center gap-1.5 flex-wrap">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      Nomor +{bridge.phone || config.adminPhone || "6285771123000"} Aktif Tersambung
                      {String(bridge.bridgeVersion || bridge.statusMessage || "").toLowerCase().includes("cloud") && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-black">
                          ☁️ Cloud Server 24/7 (Tanpa PC / Antigravity)
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-emerald-800 mt-0.5">
                      Pilih grup mana saja yang ingin diaktifkan di bawah. Grup yang berstatus <strong>AKTIF</strong> otomatis menerima Auto-Share produk terjadwal &amp; layanan balasan PC.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDisconnectWa}
                    disabled={saving}
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    Putuskan WA
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {!bridge?.bridgeOnline && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="text-xs text-amber-950">
                        <p className="font-extrabold">WA Bridge Belum Tersambung (PC / Cloud Server Belum Jalan)</p>
                        <p className="text-amber-800 mt-0.5 leading-relaxed">
                          Tombol <strong>Nyalakan CS</strong> di web hanya mengatur saklar AI di server, sedangkan koneksi WhatsApp (<code className="font-mono">wa-cs-bridge</code>) butuh proses kontainer yang terus menyala: di <strong>Cloud 24/7</strong> (Vercel Daemons / VPS / Oracle / Koyeb) agar jalan tanpa PC, atau layanan background PC tanpa perlu membuka Antigravity.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleWakeCloudBridge(true)}
                        disabled={wakingBridge}
                        className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {wakingBridge ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        <span>{wakingBridge ? "Mengecek..." : "Cek / Bangunkan Bridge"}</span>
                      </button>
                    </div>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
                    <div className="flex-1">
                      <label className="block text-xs font-bold text-slate-600 mb-1">Nomor WhatsApp Bot</label>
                      <input
                        type="tel"
                        value={pairPhoneInput}
                        onChange={(e) => setPairPhoneInput(e.target.value)}
                        placeholder="085771123000"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-mono font-bold text-slate-900"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleRequestPairingCode}
                      disabled={pairingBusy}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shrink-0"
                    >
                      {pairingBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                      {pairingBusy ? "Meminta Kode..." : "Buat Kode Pairing 8 Digit"}
                    </button>
                  </div>

                  {bridge?.pairingCodeFresh && bridge.pairingCode && (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-4 text-center space-y-2">
                      <p className="text-xs font-extrabold text-emerald-900 uppercase">
                        Masukkan Kode Ini di WhatsApp HP (Perangkat Tertaut → Tautkan dengan Nomor Telepon):
                      </p>
                      <div className="flex items-center justify-center gap-2.5">
                        <span className="text-2xl sm:text-3xl font-mono font-black tracking-widest bg-white px-5 py-2 rounded-xl border border-emerald-300">
                          {bridge.pairingCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText("paircode", bridge.pairingCode.replace(/-/g, ""))}
                          className="px-3.5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedKey === "paircode" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                          Salin
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Daftar Grup WhatsApp Terpadu (Aktif / Jeda Mengontrol Share + CS Sekaligus!) */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Daftar Grup WhatsApp (Kontrol Auto-Share &amp; Auto-CS)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Klik <strong>Aktifkan</strong> agar nomor bot melakukan Auto-Share &amp; menjawab member grup via PC. Klik <strong>Jeda</strong> untuk menghentikan keduanya seketika.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={scanningGroups || !bridge?.connected}
                  onClick={handleRequestGroupScan}
                  className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-extrabold flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {scanningGroups ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span>Scan Grup Baru dari WA</span>
                </button>
              </div>

              {/* Grup yang sudah masuk daftar kelola */}
              <div className="space-y-2">
                <p className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">
                  Grup Terdaftar ({config.allowedGroups.length})
                </p>
                {config.allowedGroups.length === 0 ? (
                  <div className="rounded-xl bg-slate-50 border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                    Belum ada grup yang diaktifkan. Pilih salah satu grup terdeteksi di bawah untuk mengaktifkan.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {config.allowedGroups.map((g) => (
                      <div
                        key={g.id}
                        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl p-3.5 border transition ${
                          g.enabled
                            ? "bg-emerald-50/50 border-emerald-300"
                            : "bg-slate-50 border-slate-200"
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-extrabold text-slate-900">{g.name || g.id}</p>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                g.enabled
                                  ? "bg-emerald-600 text-white"
                                  : "bg-amber-100 text-amber-800 border border-amber-200"
                              }`}
                            >
                              {g.enabled ? "● AKTIF (SHARE + JAPRI PC)" : "⏸ DIJEDA (NON-AKTIF)"}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-slate-500 truncate">{g.id}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleUpsertGroup(g.id, g.name, !g.enabled)}
                            disabled={saving}
                            className={`px-4 py-2 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                              g.enabled
                                ? "bg-amber-500 hover:bg-amber-600 text-white border-amber-600"
                                : "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700"
                            }`}
                          >
                            {g.enabled ? "Jeda Grup" : "Aktifkan Grup"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveGroup(g.id)}
                            disabled={saving}
                            className="p-2 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 cursor-pointer"
                            title="Hapus dari daftar"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Grup lain yang terdeteksi di nomor WA */}
              {pendingDetectedGroups.length > 0 && (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <p className="text-[11px] font-extrabold text-indigo-800 uppercase tracking-wider">
                    Grup Lain di Nomor WA Ini ({pendingDetectedGroups.length}) — Klik untuk Mengaktifkan
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {pendingDetectedGroups.map((g) => (
                      <div
                        key={g.id}
                        className="flex items-center justify-between gap-2.5 rounded-xl p-3 border border-slate-200 bg-slate-50/70"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-slate-900 truncate">{g.name || g.id}</p>
                          <p className="text-[10px] font-mono text-slate-500 truncate">{g.id}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUpsertGroup(g.id, g.name, true)}
                          disabled={saving}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Aktifkan
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Form Tambah Manual dilipat rapi */}
              <details className="pt-2 border-t border-slate-100">
                <summary className="text-xs font-bold text-slate-500 cursor-pointer select-none">
                  + Tambah ID Grup secara Manual (Opsional)
                </summary>
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="Nama Grup"
                    className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900"
                  />
                  <input
                    type="text"
                    value={newGroupId}
                    onChange={(e) => setNewGroupId(e.target.value)}
                    placeholder="120363xxxx@g.us"
                    className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => handleUpsertGroup(newGroupId, newGroupName, true)}
                    disabled={saving || !newGroupId.trim()}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    Tambah &amp; Aktifkan
                  </button>
                </div>
              </details>
            </section>
          </div>
        )}

        {/* ===================================================================== */}
        {/* TAB 2: AUTO-SHARE & PLAN PRODUK HARIAN / H-1 BESOK                     */}
        {/* ===================================================================== */}
        {activeTab === "share" && (
          <div className="space-y-4">
            {/* Alur kerja otomatis + Pengaturan jumlah & interval */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    Otomasi Rencana Share &amp; Sinkronisasi Real-Time Sebelum Kirim
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Sistem otomatis menyiapkan rencana produk untuk besok setiap malam sebelum ganti hari, lalu <strong>otomatis menyinkronkan ulang harga, stok, &amp; gambar ke database tepat sebelum tiap produk di-share</strong> sehingga deskripsi &amp; balasan CS 100% sesuai kondisi real.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={triggeringShare}
                    onClick={async () => {
                      setTriggeringShare(true);
                      try {
                        const res = await fetch("/api/admin/wa-cs", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "auto-share-trigger-now", count: 1 }),
                        });
                        const d = await res.json();
                        if (d?.success) {
                          if (d.autoShare) setAutoShare(d.autoShare);
                          showToast("ok", d.message || "Produk sedang di-sinkron live & dikirim ke grup aktif!");
                          setTimeout(() => fetchData(true), 18000);
                        } else {
                          showToast("err", d?.error || "Gagal memicu pengiriman");
                        }
                      } catch {
                        showToast("err", "Gagal menghubungi server");
                      } finally {
                        setTriggeringShare(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    {triggeringShare ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>Share 1 Produk Sekarang</span>
                  </button>
                </div>
              </div>

              {/* Pengaturan fleksibel Jumlah Produk / Hari & Interval */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5 items-end">
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 uppercase">
                    Jumlah Produk Share / Hari (Fleksibel)
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={80}
                    value={config.autoShareDailyTarget ?? 15}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        autoShareDailyTarget: Math.max(3, Math.min(80, Number(e.target.value) || 15)),
                      })
                    }
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-extrabold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 uppercase">
                    Jeda Antar Kirim (Menit)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={180}
                    value={config.autoShareIntervalMinutes ?? 20}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        autoShareIntervalMinutes: Math.max(5, Math.min(180, Number(e.target.value) || 20)),
                      })
                    }
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-extrabold text-slate-900"
                  />
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSaveSettings()}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer"
                >
                  Simpan Pengaturan Share
                </button>
              </div>

              {/* Sub-Tab Plan Hari Ini vs Plan Besok (H-1) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setPlanDayView("today")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                      planDayView === "today" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                    }`}
                  >
                    Plan Hari Ini ({autoShare?.dailyPlan?.totalPlanned ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlanDayView("tomorrow")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                      planDayView === "tomorrow" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                    }`}
                  >
                    Plan Besok H-1 ({autoShare?.tomorrowPlan?.totalPlanned ?? 0})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={buildingPlan}
                    onClick={async () => {
                      setBuildingPlan(true);
                      try {
                        const targetCnt = config.autoShareDailyTarget ?? 15;
                        const actionName =
                          planDayView === "tomorrow"
                            ? "auto-share-prepare-tomorrow"
                            : "auto-share-generate-plan";
                        const res = await fetch("/api/admin/wa-cs", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: actionName, targetCount: targetCnt }),
                        });
                        const d = await res.json();
                        if (d?.success && d?.autoShare) {
                          setAutoShare(d.autoShare);
                          showToast(
                            "ok",
                            `Plan ${planDayView === "tomorrow" ? "Besok" : "Hari Ini"} (${d.plan?.totalPlanned || targetCnt} produk) berhasil disiapkan & disinkronkan!`
                          );
                        } else {
                          showToast("err", d?.error || "Gagal menyiapkan Plan");
                        }
                      } catch {
                        showToast("err", "Gagal menghubungi server");
                      } finally {
                        setBuildingPlan(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    {buildingPlan ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>
                      {selectedPlan
                        ? `Susun Ulang (${config.autoShareDailyTarget ?? 15} Produk)`
                        : `Siapkan Sekarang (${config.autoShareDailyTarget ?? 15} Produk)`}
                    </span>
                  </button>

                  {selectedPlan && (
                    <button
                      type="button"
                      disabled={syncingPlan}
                      onClick={async () => {
                        setSyncingPlan(true);
                        try {
                          const res = await fetch("/api/admin/wa-cs", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              action: "auto-share-sync-plan",
                              forDateWib: selectedPlan.planDateWib,
                            }),
                          });
                          const d = await res.json();
                          if (d?.autoShare) setAutoShare(d.autoShare);
                          if (d?.success) {
                            showToast("ok", `Sinkron live selesai: ${d.updatedCount ?? 0} produk ter-update ke DB!`);
                          } else {
                            showToast("err", d?.error || "Server kasir sedang tutup malam hari");
                          }
                        } catch {
                          showToast("err", "Gagal menyinkronkan Plan");
                        } finally {
                          setSyncingPlan(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                    >
                      {syncingPlan ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      <span>Sinkron Live ke DB</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Isi Daftar Plan */}
              {selectedPlan ? (
                <div className="space-y-3 pt-1">
                  <div className="rounded-xl bg-indigo-50/60 border border-indigo-100 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs text-slate-700">
                      <strong>Tanggal Plan: {selectedPlan.planDateWib}</strong> (Disiapkan {selectedPlan.generatedAtWib})
                      <p className="text-[11px] text-slate-600 mt-0.5">{selectedPlan.liveSyncNote}</p>
                    </div>
                    <div className="flex flex-wrap gap-1 text-[11px] font-bold shrink-0">
                      {(
                        [
                          { id: "ALL", label: `Semua (${selectedPlan.totalPlanned})` },
                          { id: "PENDING", label: `Menunggu (${selectedPlan.pendingCount})` },
                          { id: "SENT", label: `Terkirim (${selectedPlan.sentCount})` },
                          { id: "SKIPPED", label: `Dilewati (${selectedPlan.skippedCount})` },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setPlanFilter(f.id)}
                          className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                            planFilter === f.id
                              ? "bg-indigo-600 text-white border-indigo-700"
                              : "bg-white text-slate-700 border-slate-200"
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="max-h-[520px] overflow-y-auto space-y-2 pr-1">
                    {selectedPlan.items
                      .filter((it) => {
                        if (planFilter === "PENDING") return it.status === "PENDING";
                        if (planFilter === "SENT") return it.status === "SENT";
                        if (planFilter === "SKIPPED") return String(it.status || "").startsWith("SKIPPED");
                        return true;
                      })
                      .map((it) => {
                        const isSkipped = String(it.status || "").startsWith("SKIPPED");
                        const isSent = it.status === "SENT";
                        const isEditing = editingSlotNo === it.slotNo;
                        return (
                          <div
                            key={`${selectedPlan.planDateWib}_${it.slotNo}_${it.article}`}
                            className={`rounded-xl border p-3 transition ${
                              isSent
                                ? "bg-emerald-50/40 border-emerald-200"
                                : isSkipped
                                ? "bg-slate-50 border-slate-200 opacity-65"
                                : "bg-white border-slate-200"
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row gap-3">
                              <div className="flex items-start gap-3 flex-1 min-w-0">
                                <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-black shrink-0 mt-0.5">
                                  #{it.slotNo}
                                </span>
                                {it.imageUrl && (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={it.imageUrl}
                                    alt={it.title}
                                    className="w-12 h-16 rounded-lg object-cover object-top border border-slate-200 bg-slate-50 shrink-0"
                                  />
                                )}
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                                      {it.shareType}
                                    </span>
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                                      {it.categoryLabel}
                                    </span>
                                    {it.liveVerified ? (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                        ✓ Sinkron DB {it.liveVerifiedAtWib || ""}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                        Auto-Sync Sebelum Share
                                      </span>
                                    )}
                                    {isSent && (
                                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                                        TERKIRIM {it.sentAtWib || ""}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                                    {it.title}{" "}
                                    <span className="text-[11px] font-normal text-slate-500">({it.article})</span>
                                  </p>
                                  <p className="text-xs font-bold text-emerald-700">
                                    {it.priceText} • Warna Ready:{" "}
                                    <span className="text-slate-700 font-semibold">
                                      {it.readyColors?.slice(0, 5).join(", ") || "-"}
                                    </span>{" "}
                                    • Size:{" "}
                                    <span className="text-slate-700 font-semibold">
                                      {it.readySizes?.join(", ") || "-"}
                                    </span>
                                  </p>

                                  {isEditing ? (
                                    <div className="pt-2 space-y-2">
                                      <textarea
                                        rows={5}
                                        value={editCaptionDraft}
                                        onChange={(e) => setEditCaptionDraft(e.target.value)}
                                        className="w-full p-2.5 rounded-xl border border-indigo-300 text-xs text-slate-800 bg-white"
                                      />
                                      <div className="flex gap-2">
                                        <button
                                          type="button"
                                          disabled={savingSlotNo === it.slotNo}
                                          onClick={async () => {
                                            setSavingSlotNo(it.slotNo);
                                            try {
                                              const res = await fetch("/api/admin/wa-cs", {
                                                method: "POST",
                                                headers: { "Content-Type": "application/json" },
                                                body: JSON.stringify({
                                                  action: "auto-share-update-item",
                                                  planDateWib: selectedPlan.planDateWib,
                                                  slotNo: it.slotNo,
                                                  caption: editCaptionDraft,
                                                }),
                                              });
                                              const d = await res.json();
                                              if (d?.success && d?.autoShare) {
                                                setAutoShare(d.autoShare);
                                                setEditingSlotNo(null);
                                                showToast("ok", "Deskripsi disimpan!");
                                              }
                                            } catch {
                                              showToast("err", "Gagal menyimpan deskripsi");
                                            } finally {
                                              setSavingSlotNo(null);
                                            }
                                          }}
                                          className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                                        >
                                          Simpan
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingSlotNo(null)}
                                          className="px-3 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                                        >
                                          Batal
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <details>
                                      <summary className="text-[11px] font-bold text-indigo-700 cursor-pointer select-none">
                                        Lihat Deskripsi Share
                                      </summary>
                                      <pre className="mt-1.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-800 whitespace-pre-wrap font-sans">
                                        {it.caption}
                                      </pre>
                                    </details>
                                  )}
                                </div>
                              </div>

                              {!isSent && (
                                <div className="flex sm:flex-col items-center sm:items-end justify-end gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSlotNo(it.slotNo);
                                      setEditCaptionDraft(it.caption);
                                    }}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingSlotNo === it.slotNo}
                                    onClick={async () => {
                                      setSavingSlotNo(it.slotNo);
                                      const nextStatus = isSkipped ? "PENDING" : "SKIPPED_MANUAL";
                                      try {
                                        const res = await fetch("/api/admin/wa-cs", {
                                          method: "POST",
                                          headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify({
                                            action: "auto-share-update-item",
                                            planDateWib: selectedPlan.planDateWib,
                                            slotNo: it.slotNo,
                                            status: nextStatus,
                                          }),
                                        });
                                        const d = await res.json();
                                        if (d?.success && d?.autoShare) setAutoShare(d.autoShare);
                                      } catch {
                                        showToast("err", "Gagal mengubah status");
                                      } finally {
                                        setSavingSlotNo(null);
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer"
                                  >
                                    {isSkipped ? "Aktifkan" : "Lewati"}
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-1.5">
                  <p className="text-xs font-extrabold text-slate-800">
                    {planDayView === "tomorrow"
                      ? `Plan Besok (${selectedPlanDateStr || "H-1"}) akan otomatis disiapkan sistem pukul 20:30 WIB malam ini`
                      : "Plan Hari Ini belum tersedia"}
                  </p>
                  <p className="text-xs text-slate-500">
                    Kamu juga bisa klik tombol <strong>&ldquo;Siapkan Sekarang&rdquo;</strong> di atas kapan saja jika ingin melihat daftar produknya lebih awal.
                  </p>
                </div>
              )}
            </section>
          </div>
        )}

        {/* ===================================================================== */}
        {/* TAB 3: RIWAYAT CHAT LOG (UI/UX INBOX PERCAKAPAN MODERN & BERSIH!)      */}
        {/* ===================================================================== */}
        {activeTab === "logs" && (
          <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            {/* KPI Mini */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-bold text-slate-500">Total Aktivitas</p>
                <p className="text-lg font-black text-slate-900">{logStats.total}</p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                <p className="text-[11px] font-bold text-emerald-800">Dijawab ke PC</p>
                <p className="text-lg font-black text-emerald-900">{logStats.repliedPc}</p>
              </div>
              <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3">
                <p className="text-[11px] font-bold text-violet-800">Eskalasi PIC</p>
                <p className="text-lg font-black text-violet-900">{logStats.escalated}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-bold text-slate-500">Dilewati / Filter</p>
                <p className="text-lg font-black text-slate-700">{logStats.ignored}</p>
              </div>
            </div>

            {/* Filter Pill & Pencarian */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "ALL", label: "Semua" },
                    { id: "REPLIED_PC", label: "Dijawab ke PC" },
                    { id: "ESCALATED", label: "Eskalasi PIC" },
                    { id: "IGNORED", label: "Dilewati" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLogFilter(f.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                      logFilter === f.id
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Cari pengirim, grup, isi chat..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                {logs.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearLogs}
                    className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Bersihkan
                  </button>
                )}
              </div>
            </div>

            {/* Daftar Chat Log Rapi */}
            {filteredLogs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
                Belum ada riwayat chat yang cocok dengan saringan saat ini.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                {filteredLogs.map((log) => {
                  const badge = decisionBadge(log.decision, log.reason);
                  const cat = classifyLogCategory(log);
                  const isReplied = cat === "REPLIED_PC" || cat === "ESCALATED";
                  return (
                    <div
                      key={log.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5 hover:border-slate-300 transition"
                    >
                      {/* Baris Atas: Identitas + Grup + Jam + Status */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${
                              isReplied
                                ? "bg-indigo-100 text-indigo-800"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {getInitials(log.senderName)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-extrabold text-slate-900">
                                {log.senderName || "Member"}
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 truncate max-w-[220px]">
                                {log.groupName || log.source}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-400">
                            {log.wibTime || log.timestamp}
                            {log.elapsedMs ? ` • ${log.elapsedMs}ms` : ""}
                          </span>
                        </div>
                      </div>

                      {/* Isi Percakapan 2 Kolom (Pesan Masuk vs Balasan Langsung PC) */}
                      <div className={`grid grid-cols-1 ${isReplied && log.replyPreview ? "md:grid-cols-2" : ""} gap-2.5`}>
                        <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                          <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">
                            Pesan Masuk
                          </p>
                          <p className="text-xs text-slate-800 whitespace-pre-wrap line-clamp-4">
                            {log.message}
                          </p>
                        </div>

                        {log.replyPreview && (
                          <div
                            className={`rounded-xl border p-3 flex items-start gap-2.5 ${
                              isReplied
                                ? "bg-emerald-50/50 border-emerald-200"
                                : "bg-slate-50/50 border-slate-200"
                            }`}
                          >
                            {log.imageUrl && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={log.imageUrl}
                                alt="Produk"
                                className="w-11 h-14 rounded-lg object-cover object-top border border-emerald-200 bg-white shrink-0"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-[10px] font-extrabold uppercase tracking-wider mb-1 ${
                                  isReplied ? "text-emerald-700" : "text-slate-400"
                                }`}
                              >
                                {isReplied ? "Balasan Langsung ke PC Member" : "Catatan Sistem"}
                              </p>
                              <p className="text-xs text-slate-700 whitespace-pre-wrap line-clamp-4">
                                {log.replyPreview}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ===================================================================== */}
        {/* TAB 4: ATURAN CS, JAM OPERASIONAL, SOP, & API KEY                      */}
        {/* ===================================================================== */}
        {activeTab === "settings" && (
          <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5 shadow-2xs">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-indigo-600" />
              <h2 className="text-sm font-extrabold text-slate-900">
                Pengaturan Layanan CS, Jam Toko &amp; SOP SUKO
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <div>
                  <p className="text-xs font-extrabold text-slate-900">Blokir Chat Pribadi Non-Member</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Hanya meladeni member yang bertanya dari grup aktif (sesi 30 menit).
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={config.ignorePrivateChats}
                  onChange={(e) => setConfig({ ...config, ignorePrivateChats: e.target.checked })}
                  className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
                />
              </label>

              <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <div>
                  <p className="text-xs font-extrabold text-slate-900">Auto-OFF di Luar Jam Toko</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Otomatis berhenti membalas setelah jam tutup toko WIB.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoSchedule}
                  onChange={(e) => setConfig({ ...config, autoSchedule: e.target.checked })}
                  className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
                />
              </label>

              <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <div>
                  <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1">
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                    Lampirkan Foto Produk HD
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Kirim foto studio warna yang ready bersama detail produk di PC.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={config.replyWithImage}
                  onChange={(e) => setConfig({ ...config, replyWithImage: e.target.checked })}
                  className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Jam Buka (WIB)</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={config.openHourWib}
                    onChange={(e) => setConfig({ ...config, openHourWib: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-center font-bold"
                  />
                  <span className="font-bold">:</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={config.openMinuteWib}
                    onChange={(e) => setConfig({ ...config, openMinuteWib: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-center font-bold"
                  />
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Mulai {pad2(config.openHourWib)}:{pad2(config.openMinuteWib)} WIB
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Jam Tutup (WIB)</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={config.closeHourWib}
                    onChange={(e) => setConfig({ ...config, closeHourWib: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-center font-bold"
                  />
                  <span className="font-bold">:</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={config.closeMinuteWib}
                    onChange={(e) => setConfig({ ...config, closeMinuteWib: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-center font-bold"
                  />
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Tutup {pad2(config.closeHourWib)}:{pad2(config.closeMinuteWib)} WIB
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Maks Produk per Balasan PC</label>
                <select
                  value={config.maxProductsPerReply ?? 5}
                  onChange={(e) => setConfig({ ...config, maxProductsPerReply: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-900"
                >
                  <option value={3}>3 Produk</option>
                  <option value={5}>5 Produk (Rekomendasi)</option>
                  <option value={6}>6 Produk</option>
                  <option value={8}>8 Produk</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Jeda Saat PIC Balas Manual</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={config.humanTakeoverMinutes}
                    onChange={(e) => setConfig({ ...config, humanTakeoverMinutes: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold text-center"
                  />
                  <span className="text-xs font-bold text-slate-500">mnt</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Nama CS di Perkenalan PC</label>
                <input
                  type="text"
                  value={config.csName}
                  onChange={(e) => setConfig({ ...config, csName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900"
                  placeholder="Luqman"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Nama Resmi Toko</label>
                <input
                  type="text"
                  value={config.storeName}
                  onChange={(e) => setConfig({ ...config, storeName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900"
                  placeholder="SUKO Official Store PTC Surabaya"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Nomor WA Bot</label>
                <input
                  type="tel"
                  value={config.adminPhone || "6285771123000"}
                  onChange={(e) => setConfig({ ...config, adminPhone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Nomor WA Notifikasi PIC</label>
                <input
                  type="tel"
                  value={config.picAlertPhone || "6281296393972"}
                  onChange={(e) => setConfig({ ...config, picAlertPhone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono text-slate-900"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-4">
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Gemini API Key Custom {config.customGeminiKeyConfigured ? `(Aktif: ${config.customGeminiKeyPreview})` : "(Menggunakan Default Server)"}
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={geminiKeyInput}
                    onChange={(e) => setGeminiKeyInput(e.target.value)}
                    placeholder="Opsional: tempel Gemini API Key baru..."
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                  {config.customGeminiKeyConfigured && (
                    <button
                      type="button"
                      onClick={() => handleSaveSettings({ clearCustomGeminiApiKey: true })}
                      className="px-3 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                    >
                      Reset Key
                    </button>
                  )}
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-4">
                <label className="block text-xs font-bold text-slate-600 mb-1">SOP Layanan Toko SUKO</label>
                <textarea
                  rows={4}
                  value={config.storeSop || ""}
                  onChange={(e) => setConfig({ ...config, storeSop: e.target.value })}
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs sm:text-sm text-slate-900 leading-relaxed"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="text-xs text-slate-500 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-emerald-600" />
                Sensor angka qty stok terkunci permanen di server.
              </span>
              <button
                type="button"
                onClick={() => handleSaveSettings()}
                disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Simpan Pengaturan
              </button>
            </div>
          </section>
        )}

        {/* ===================================================================== */}
        {/* TAB 5: SIMULATOR BALASAN LANGSUNG KE PC                                */}
        {/* ===================================================================== */}
        {activeTab === "simulator" && (
          <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Simulator Pertanyaan Grup → Balasan Langsung ke Private Chat (PC)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Uji langsung sapaan profesional, akurasi harga live, foto warna ready, dan filter chat umum tanpa mengirim WA.
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_SIM_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSimulate(q)}
                  disabled={simLoading}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer transition"
                >
                  &ldquo;{q}&rdquo;
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <input
                type="text"
                value={simSender}
                onChange={(e) => setSimSender(e.target.value)}
                placeholder="Nama Member (mis. Rina)"
                className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900"
              />
              <div className="sm:col-span-3 flex gap-2">
                <input
                  type="text"
                  value={simMessage}
                  onChange={(e) => setSimMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSimulate();
                  }}
                  placeholder="Ketik contoh pertanyaan member di grup..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => handleSimulate()}
                  disabled={simLoading}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs flex items-center gap-1.5 shrink-0 disabled:opacity-60 cursor-pointer"
                >
                  {simLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  Uji Balasan
                </button>
              </div>
            </div>

            {simResult && (
              <div className="rounded-2xl bg-[#efeae2] border border-slate-300 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                  <span
                    className={`px-2.5 py-1 rounded-lg border ${
                      simResult.shouldReply
                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                        : "bg-amber-100 text-amber-800 border-amber-300"
                    }`}
                  >
                    {simResult.shouldReply
                      ? "LANGSUNG BALAS KE PC MEMBER (0% CHAT DI GRUP)"
                      : `DIABAIKAN (${simResult.reason})`}
                  </span>
                  <span className="text-slate-600">
                    {simResult.intent || "-"} • {simResult.elapsedMs || 0} ms
                  </span>
                </div>

                <div className="flex justify-start">
                  <div className="max-w-md bg-white rounded-2xl rounded-tl-sm px-3.5 py-2.5 shadow-2xs border border-slate-200">
                    <p className="text-[11px] font-bold text-indigo-600 mb-0.5">
                      {simSender || "Member"} (di Grup SUKO EXCLUSIVE MEMBER)
                    </p>
                    <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap">{simMessage}</p>
                  </div>
                </div>

                {simResult.shouldReply && simResult.replyText ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-center gap-1.5 text-[11px] font-extrabold text-emerald-900 bg-emerald-100/80 border border-emerald-300 rounded-lg py-1 px-3 w-fit mx-auto">
                      <ArrowRight className="w-3.5 h-3.5" />
                      Grup tetap hening • Pesan langsung masuk ke Private Chat {simSender || "Member"}
                    </div>

                    {(simResult.privateMessages && simResult.privateMessages.length > 0
                      ? simResult.privateMessages
                      : simResult.replyMessages && simResult.replyMessages.length > 0
                      ? simResult.replyMessages
                      : [{ text: simResult.replyText, imageUrl: simResult.imageUrl }]
                    ).map((card, idx, arr) => (
                      <div key={idx} className="flex justify-end">
                        <div className="max-w-md bg-[#d9fdd3] rounded-2xl rounded-tr-sm p-3 shadow-2xs border border-emerald-300 space-y-2">
                          <p className="text-[11px] font-bold text-emerald-900">
                            {config.csName} (Private Chat){arr.length > 1 ? ` • Kartu ${idx + 1}/${arr.length}` : ""}
                          </p>
                          {card.imageUrl && (
                            <div className="rounded-xl overflow-hidden bg-white border border-emerald-200">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={card.imageUrl}
                                alt={`Produk ${idx + 1}`}
                                className="w-full max-h-64 object-contain bg-white"
                              />
                            </div>
                          )}
                          <p className="text-xs sm:text-sm text-slate-900 whitespace-pre-wrap leading-relaxed">
                            {card.text}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl bg-white/90 border border-slate-300 px-3.5 py-2.5 text-xs text-slate-700 font-semibold">
                    Bot tidak mengirim pesan untuk chat ini agar aman dari salah balas.
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
