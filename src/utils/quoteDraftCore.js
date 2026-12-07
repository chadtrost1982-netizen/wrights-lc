import { presetForService } from "./haulRateCore.js";

export const OPEN_QUOTE_DRAFT_KEY = "wrights_open_quote_draft";

export const DRAFT_SOURCES = ["marketplace", "website", "email", "phone", "other"];

const SOURCE_LABELS = {
  marketplace: "Facebook Marketplace",
  website: "the website",
  email: "email",
  phone: "a phone call",
  other: "an inquiry",
};

function text(value) {
  return String(value ?? "").trim();
}

export function normalizeDraftSource(value) {
  const raw = text(value).toLowerCase();
  if (!raw) return "other";
  if (raw.includes("market") || raw.includes("facebook") || raw === "fb") return "marketplace";
  if (raw.includes("wix") || raw.includes("website") || raw.includes("web")) return "website";
  if (raw.includes("mail")) return "email";
  if (raw.includes("phone") || raw.includes("call") || raw.includes("text") || raw.includes("sms")) return "phone";
  return DRAFT_SOURCES.includes(raw) ? raw : "other";
}

export function normalizeDraftService(value) {
  const raw = text(value).toLowerCase();
  if (!raw) return "other";
  if (/20\s*-?\s*ft|20ft/.test(raw)) return "20ft";
  if (/40\s*-?\s*ft|40ft|45\s*-?\s*ft|53\s*-?\s*ft/.test(raw)) return "40ft";
  if (raw.includes("excavator") || raw.includes("machine")) return "excavator";
  return "other";
}

function wholeUnits(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(50, Math.round(n));
}

function knownKm(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 10) / 10;
}

export function parseQuoteDraft(value, fileName = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["This file is not a quote draft."], draft: null, fileName };
  }
  const draft = {
    fileName: text(fileName),
    customerName: text(value.customerName || value.name),
    phone: text(value.phone),
    email: text(value.email),
    source: normalizeDraftSource(value.source),
    pickup: text(value.pickup || value.pickupLocation),
    dropoff: text(value.dropoff || value.dropOff || value.dropoffLocation),
    serviceType: normalizeDraftService(value.serviceType || value.service),
    loadDescription: text(value.loadDescription || value.description),
    units: wholeUnits(value.units ?? value.quantity),
    dateNeeded: text(value.dateNeeded || value.date),
    distanceKm: knownKm(value.distanceKm),
    notes: text(value.notes),
    receivedAt: text(value.receivedAt || value.received),
  };
  const errors = [];
  if (!draft.customerName && !draft.phone && !draft.email) {
    errors.push("Add a customer name, phone, or email.");
  }
  if (value.distanceKm !== undefined && value.distanceKm !== null && value.distanceKm !== "" && draft.distanceKm == null) {
    errors.push("Distance in km was not a number, so it was left blank.");
  }
  return { ok: errors.length === 0, errors, draft, fileName: draft.fileName };
}

export function sourceLabel(source) {
  return SOURCE_LABELS[source] || SOURCE_LABELS.other;
}

export function draftScreenBanner(draft) {
  const when = draft?.receivedAt ? `, received ${draft.receivedAt}` : "";
  return `Inquiry from ${sourceLabel(draft?.source)}${when}. This has not been sent.`;
}

export function draftPrintNotes(draft) {
  if (!draft) return "";
  const lines = [];
  if (draft.loadDescription) lines.push(`Load: ${draft.loadDescription}`);
  if (Number(draft.units) > 1) lines.push(`Units: ${draft.units}`);
  if (draft.dateNeeded) lines.push(`Date needed: ${draft.dateNeeded}`);
  if (draft.notes) lines.push(draft.notes);
  return lines.join("\n");
}

export function splitPersonName(full) {
  const parts = text(full).split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

function pickupIsBase(pickup, basePlace) {
  const town = text(basePlace).split(",")[0].trim().toLowerCase();
  if (!town) return false;
  return text(pickup).toLowerCase().includes(town);
}

export function draftToHaulForm(draft, book) {
  const preset = presetForService(book, draft?.serviceType);
  const km = draft?.distanceKm == null ? "" : String(draft.distanceKm);
  const useAsBaseKm = Boolean(km) && pickupIsBase(draft?.pickup, book?.zone?.basePlace);
  return {
    customerName: draft?.customerName || "",
    phone: draft?.phone || "",
    email: draft?.email || "",
    pickup: draft?.pickup || "",
    dropoff: draft?.dropoff || "",
    kmFromBase: useAsBaseKm ? km : "",
    assumedBaseKm: useAsBaseKm,
    units: draft?.units || 1,
    source: draft?.source || "other",
    receivedAt: draft?.receivedAt || "",
    fileName: draft?.fileName || "",
    lines: [
      {
        presetId: preset?.id || "",
        name: preset?.name || "",
        km,
        perKm: preset ? preset.perKm : "",
        flatFee: preset ? preset.flatFee : "",
      },
    ],
  };
}
