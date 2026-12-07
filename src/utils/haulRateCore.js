// Heavy-haul prices Chad can change. Customer documents are built from an
// allow-list so the private reference (wage, margin, weight, lane) cannot ride along.

export const HST_RATE = 0.13;

// Starting guess only. Chad has not confirmed how far "around Cochrane" is.
export const DEFAULT_ZONE_RADIUS_KM = 40;

export const ZONE_METHODS = ["flat", "extra-km", "higher-per-km"];

const PRIVATE_PHRASES = [
  "internal",
  "gcwr",
  "thunder bay",
  "wear and tear",
  "profit margin",
  "wage",
  "insurance",
  "market going",
  "not on the estimate",
  "not printed",
];

function asTime(value) {
  const time = Number(value);
  return Number.isFinite(time) && time > 0 ? time : 0;
}

export function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function roundKm(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 10) / 10;
}

function moneyOrZero(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return roundMoney(n);
}

function moneyOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return roundMoney(n);
}

function kmOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return roundKm(n);
}

function text(value, fallback = "") {
  const next = String(value ?? "").trim();
  return next || fallback;
}

function flag(value) {
  return value !== false;
}

function methodOr(value, fallback) {
  return ZONE_METHODS.includes(value) ? value : fallback;
}

function collapseById(items) {
  const map = new Map();
  for (const item of items) {
    if (!item?.id) continue;
    const prev = map.get(item.id);
    if (!prev || item.updatedAt >= prev.updatedAt) map.set(item.id, item);
  }
  return [...map.values()];
}

function newerRecord(left, right) {
  if (!right) return left;
  if (!left) return right;
  return right.updatedAt >= left.updatedAt ? right : left;
}

export function defaultHaulRates() {
  return [
    { id: "excavator", name: "Excavator haul", perKm: 4.5, flatFee: 0, updatedAt: 0, deleted: false },
    { id: "container-40", name: "40 ft container haul", perKm: 4.5, flatFee: 200, updatedAt: 0, deleted: false },
    { id: "container-20", name: "20 ft container haul", perKm: 3.75, flatFee: 150, updatedAt: 0, deleted: false },
  ];
}

export function defaultInternal() {
  return {
    perKm: 2.2,
    note: "Includes a $40/hr wage, 10% profit margin, insurance, wear and tear, maintenance and fuel.",
    updatedAt: 0,
  };
}

export function defaultWeight() {
  return {
    gcwrLb: 43000,
    truckMinLb: 8000,
    truckMaxLb: 9000,
    trailerMinLb: 10000,
    trailerMaxLb: 12000,
    unitLb: 9000,
    legalCount: 2,
    note: "Two mini excavators at about 9,000 lb each (18,000 lb of cargo, 36,000-39,000 lb gross) are legal. Three are not feasible because they would be over the cap.",
    updatedAt: 0,
  };
}

export function defaultLane() {
  return {
    id: "cochrane-thunder-bay",
    name: "Cochrane to Thunder Bay",
    oneWayKmMin: 730,
    oneWayKmMax: 800,
    roundTripKm: 1600,
    days: 2,
    priceMin: 3300,
    priceMax: 3600,
    cargo: "one 9,000 lb machine with an empty return",
    secondFuelPercent: 11,
    secondFuelDollars: 60,
    secondFuelKm: 800,
    marketMin: 2400,
    marketMax: 2500,
    note: "The printed price uses the one-way kilometres. The empty return is included in that price. The round trip is about 1,600 km and takes two days. A second machine adds about 11% more fuel, roughly $60 over 800 km. The market going rate is about $2,400-$2,500. This note is not printed.",
    updatedAt: 0,
  };
}

export function defaultZone() {
  return {
    basePlace: "Cochrane, ON",
    radiusKm: DEFAULT_ZONE_RADIUS_KM,
    method: "extra-km",
    amount: null,
    radiusIsDefault: true,
    methodIsDefault: true,
    amountIsDefault: true,
    baseIsDefault: true,
    zones: [
      {
        id: "timmins",
        name: "Timmins",
        match: "Timmins",
        method: "",
        amount: null,
        note: "Example place. No Timmins price has been set.",
        updatedAt: 0,
        deleted: false,
      },
    ],
    updatedAt: 0,
  };
}

export function defaultHaulBook() {
  return {
    rates: defaultHaulRates(),
    internal: defaultInternal(),
    weight: defaultWeight(),
    lane: defaultLane(),
    zone: defaultZone(),
  };
}

function normalizeRate(item) {
  const id = text(item?.id);
  if (!id) return null;
  return {
    id,
    name: text(item?.name, "Haul"),
    perKm: moneyOrZero(item?.perKm),
    flatFee: moneyOrZero(item?.flatFee),
    updatedAt: asTime(item?.updatedAt),
    deleted: Boolean(item?.deleted),
  };
}

function normalizeNamedZone(item) {
  const id = text(item?.id);
  if (!id) return null;
  const name = text(item?.name, "Place");
  return {
    id,
    name,
    match: text(item?.match, name),
    method: item?.method ? methodOr(item.method, "") : "",
    amount: moneyOrNull(item?.amount),
    note: text(item?.note),
    updatedAt: asTime(item?.updatedAt),
    deleted: Boolean(item?.deleted),
  };
}

function normalizeInternal(item) {
  const source = item && typeof item === "object" ? item : {};
  return {
    perKm: moneyOrZero(source.perKm ?? defaultInternal().perKm),
    note: text(source.note, defaultInternal().note),
    updatedAt: asTime(source.updatedAt),
  };
}

function normalizeWeight(item) {
  const source = item && typeof item === "object" ? item : {};
  const base = defaultWeight();
  const num = (key) => {
    const n = Number(source[key]);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : base[key];
  };
  return {
    gcwrLb: num("gcwrLb"),
    truckMinLb: num("truckMinLb"),
    truckMaxLb: num("truckMaxLb"),
    trailerMinLb: num("trailerMinLb"),
    trailerMaxLb: num("trailerMaxLb"),
    unitLb: num("unitLb"),
    legalCount: num("legalCount"),
    note: text(source.note, base.note),
    updatedAt: asTime(source.updatedAt),
  };
}

function normalizeLane(item) {
  const source = item && typeof item === "object" ? item : {};
  const base = defaultLane();
  const num = (key) => {
    const n = Number(source[key]);
    return Number.isFinite(n) && n >= 0 ? n : base[key];
  };
  return {
    id: text(source.id, base.id),
    name: text(source.name, base.name),
    oneWayKmMin: num("oneWayKmMin"),
    oneWayKmMax: num("oneWayKmMax"),
    roundTripKm: num("roundTripKm"),
    days: num("days"),
    priceMin: moneyOrZero(source.priceMin ?? base.priceMin),
    priceMax: moneyOrZero(source.priceMax ?? base.priceMax),
    cargo: text(source.cargo, base.cargo),
    secondFuelPercent: num("secondFuelPercent"),
    secondFuelDollars: moneyOrZero(source.secondFuelDollars ?? base.secondFuelDollars),
    secondFuelKm: num("secondFuelKm"),
    marketMin: moneyOrZero(source.marketMin ?? base.marketMin),
    marketMax: moneyOrZero(source.marketMax ?? base.marketMax),
    note: text(source.note, base.note),
    updatedAt: asTime(source.updatedAt),
  };
}

function normalizeZone(item) {
  const source = item && typeof item === "object" ? item : {};
  const base = defaultZone();
  const zones = Array.isArray(source.zones) ? source.zones.map(normalizeNamedZone).filter(Boolean) : base.zones;
  return {
    basePlace: text(source.basePlace, base.basePlace),
    radiusKm: kmOrNull(source.radiusKm) ?? base.radiusKm,
    method: methodOr(source.method, base.method),
    amount: moneyOrNull(source.amount),
    radiusIsDefault: flag(source.radiusIsDefault),
    methodIsDefault: flag(source.methodIsDefault),
    amountIsDefault: flag(source.amountIsDefault),
    baseIsDefault: flag(source.baseIsDefault),
    zones: collapseById(zones),
    updatedAt: asTime(source.updatedAt),
  };
}

export function normalizeHaulBook(value) {
  const rates = Array.isArray(value?.rates) ? value.rates.map(normalizeRate).filter(Boolean) : [];
  return {
    rates: collapseById(rates),
    internal: normalizeInternal(value?.internal),
    weight: normalizeWeight(value?.weight),
    lane: normalizeLane(value?.lane),
    zone: normalizeZone(value?.zone),
  };
}

export function mergeHaulBooks(base, incoming) {
  const left = normalizeHaulBook(base);
  const right = normalizeHaulBook(incoming);
  const zonePrimary = newerRecord(left.zone, right.zone);
  return {
    rates: collapseById([...left.rates, ...right.rates]),
    internal: newerRecord(left.internal, right.internal),
    weight: newerRecord(left.weight, right.weight),
    lane: newerRecord(left.lane, right.lane),
    zone: {
      ...zonePrimary,
      zones: collapseById([...(left.zone.zones || []), ...(right.zone.zones || [])]),
    },
  };
}

export function booksEqual(left, right) {
  return JSON.stringify(normalizeHaulBook(left)) === JSON.stringify(normalizeHaulBook(right));
}

export function visibleRates(book) {
  return normalizeHaulBook(book).rates
    .filter((item) => !item.deleted)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function visibleZones(book) {
  return normalizeHaulBook(book).zone.zones
    .filter((item) => !item.deleted)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function rateSlug(name) {
  return text(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "haul";
}

function uniqueId(base, items) {
  const taken = new Set(items.map((item) => item.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export function withRate(book, id, patch, now = Date.now()) {
  const current = normalizeHaulBook(book);
  const prev = current.rates.find((item) => item.id === id);
  const next = normalizeRate({
    id,
    name: prev?.name || "Haul",
    perKm: prev?.perKm || 0,
    flatFee: prev?.flatFee || 0,
    deleted: false,
    ...prev,
    ...patch,
    id,
    updatedAt: now,
  });
  return { ...current, rates: collapseById([...current.rates.filter((item) => item.id !== id), next]) };
}

export function addRate(book, { name, perKm, flatFee }, now = Date.now()) {
  const current = normalizeHaulBook(book);
  const id = uniqueId(rateSlug(name), current.rates);
  return withRate(current, id, { name, perKm, flatFee, deleted: false }, now);
}

export function deleteRate(book, id, now = Date.now()) {
  if (!id) return normalizeHaulBook(book);
  return withRate(book, id, { deleted: true }, now);
}

export function withZone(book, patch, now = Date.now()) {
  const current = normalizeHaulBook(book);
  const next = {
    ...current.zone,
    ...patch,
    updatedAt: now,
  };
  if (Object.prototype.hasOwnProperty.call(patch, "radiusKm")) next.radiusIsDefault = false;
  if (Object.prototype.hasOwnProperty.call(patch, "method")) next.methodIsDefault = false;
  if (Object.prototype.hasOwnProperty.call(patch, "amount")) next.amountIsDefault = false;
  if (Object.prototype.hasOwnProperty.call(patch, "basePlace")) next.baseIsDefault = false;
  return { ...current, zone: normalizeZone(next) };
}

export function withNamedZone(book, id, patch, now = Date.now()) {
  const current = normalizeHaulBook(book);
  const prev = current.zone.zones.find((item) => item.id === id);
  const next = normalizeNamedZone({
    id,
    name: prev?.name || "Place",
    match: prev?.match || prev?.name || "Place",
    method: "",
    amount: null,
    note: "",
    deleted: false,
    ...prev,
    ...patch,
    id,
    updatedAt: now,
  });
  return {
    ...current,
    zone: {
      ...current.zone,
      zones: collapseById([...current.zone.zones.filter((item) => item.id !== id), next]),
      updatedAt: now,
    },
  };
}

export function addNamedZone(book, { name, match, method, amount }, now = Date.now()) {
  const current = normalizeHaulBook(book);
  const id = uniqueId(rateSlug(name || match), current.zone.zones);
  return withNamedZone(current, id, {
    name: name || match,
    match: match || name,
    method: method || "",
    amount: amount ?? null,
    deleted: false,
    note: "",
  }, now);
}

export function deleteNamedZone(book, id, now = Date.now()) {
  if (!id) return normalizeHaulBook(book);
  return withNamedZone(book, id, { deleted: true }, now);
}

export function withInternal(book, patch, now = Date.now()) {
  const current = normalizeHaulBook(book);
  return { ...current, internal: normalizeInternal({ ...current.internal, ...patch, updatedAt: now }) };
}

export function withWeight(book, patch, now = Date.now()) {
  const current = normalizeHaulBook(book);
  return { ...current, weight: normalizeWeight({ ...current.weight, ...patch, updatedAt: now }) };
}

export function withLane(book, patch, now = Date.now()) {
  const current = normalizeHaulBook(book);
  return { ...current, lane: normalizeLane({ ...current.lane, ...patch, updatedAt: now }) };
}

export function zoneReviewNotes(zone) {
  const current = normalizeZone(zone);
  const notes = [];
  if (current.radiusIsDefault) {
    notes.push(`The ${current.radiusKm} km radius is a starting guess, not a number you set. Change it if the normal area around ${townName(current.basePlace)} is different.`);
  }
  if (current.methodIsDefault) {
    notes.push("The way the extra charge is calculated is a starting choice. Pick the one you want.");
  }
  if (current.amount == null) {
    notes.push("The extra charge amount is blank. Nothing extra is added until you type one. This app does not invent that price.");
  }
  const unnamed = current.zones.filter((item) => !item.deleted && item.amount == null);
  if (unnamed.length) {
    const names = unnamed.map((item) => item.name).join(", ");
    notes.push(`${names} ${unnamed.length === 1 ? "has" : "have"} no price yet.`);
  }
  return notes;
}

function townName(place) {
  const town = text(place).split(",")[0].trim();
  return town || "the base town";
}

function includesText(hay, needle) {
  const left = text(hay).toLowerCase();
  const right = text(needle).toLowerCase();
  if (!left || !right) return false;
  return left.includes(right);
}

function findNamed(place, zones) {
  return zones.find((item) => includesText(place, item.match) || includesText(place, item.name)) || null;
}

export function decideZone({ dropoff = "", pickup = "", kmFromBase = null, zone } = {}) {
  const current = normalizeZone(zone);
  const zones = current.zones.filter((item) => !item.deleted);
  const namedDrop = findNamed(dropoff, zones);
  const namedPickup = namedDrop ? null : findNamed(pickup, zones);
  const named = namedDrop || namedPickup;
  const km = kmOrNull(kmFromBase);
  const baseTown = townName(current.basePlace);

  const finish = (fields) => ({
    outside: false,
    reason: "unknown",
    zoneName: "",
    where: "dropoff",
    method: current.method,
    amount: current.amount,
    amountUnset: current.amount == null,
    extraKm: null,
    kmFromBase: km,
    radiusKm: current.radiusKm,
    basePlace: current.basePlace,
    baseTown,
    ...fields,
  });

  if (named) {
    const method = named.method ? methodOr(named.method, current.method) : current.method;
    const amount = named.amount != null ? named.amount : current.amount;
    return finish({
      outside: true,
      reason: namedDrop ? "named-dropoff" : "named-pickup",
      zoneName: named.name,
      where: namedDrop ? "dropoff" : "pickup",
      method,
      amount,
      amountUnset: amount == null,
      extraKm: km == null ? null : roundKm(Math.max(0, km - current.radiusKm)),
    });
  }

  if (km == null && includesText(dropoff, baseTown)) {
    return finish({ outside: false, reason: "base-town", extraKm: 0, amountUnset: false });
  }

  if (km == null) return finish({ outside: false, reason: "unknown" });

  if (km <= current.radiusKm) {
    return finish({ outside: false, reason: "inside", extraKm: 0, amountUnset: false });
  }

  return finish({
    outside: true,
    reason: "radius",
    extraKm: roundKm(km - current.radiusKm),
    amountUnset: current.amount == null,
  });
}

export function zoneWarnings(decision) {
  if (!decision) return [];
  const place = decision.zoneName || decision.baseTown || "this drop-off";
  const warnings = [];
  if (decision.reason === "unknown") {
    warnings.push(`Distance from ${decision.baseTown} is unknown, so the base haul price was used. Measure it, or type the kilometres from ${decision.baseTown}, before you approve.`);
  }
  if (decision.outside && decision.amountUnset) {
    warnings.push(`${place} is outside ${decision.baseTown}. The extra charge is still blank, so nothing extra was added. Set it in Settings before you approve this estimate.`);
  }
  if (decision.outside && !decision.amountUnset && decision.method === "extra-km" && !(Number(decision.amount) > 0)) {
    warnings.push(`The extra charge per kilometre is $0, so ${place} uses the base haul price.`);
  }
  if (decision.outside && decision.method === "extra-km" && Number(decision.amount) > 0 && decision.extraKm == null) {
    warnings.push(`This place is charged per extra kilometre, but kilometres from ${decision.baseTown} are missing, so that extra charge was not added.`);
  }
  if (decision.outside && decision.method === "higher-per-km" && Number(decision.amount) > 0) {
    warnings.push(`This trip is priced at $${Number(decision.amount).toFixed(2)} per km instead of the base price per km.`);
  }
  return warnings;
}

function lineKm(line) {
  return kmOrNull(line?.km) || 0;
}

function chargedPerKm(line, decision) {
  const base = moneyOrZero(line?.perKm);
  if (decision?.outside && decision.method === "higher-per-km" && Number(decision.amount) > 0) {
    return moneyOrZero(decision.amount);
  }
  return base;
}

function routeLabel(name, pickup, dropoff) {
  const ends = [text(pickup), text(dropoff)].filter(Boolean);
  if (!ends.length) return name;
  return `${name}, ${ends.join(" to ")}`;
}

export function priceHaulLine(line, decision, pickup = "", dropoff = "") {
  const km = lineKm(line);
  const perKm = chargedPerKm(line, decision);
  const flatFee = moneyOrZero(line?.flatFee);
  const name = text(line?.name, "Haul");
  const distanceAmount = km > 0 ? roundMoney(km * perKm) : 0;
  const lineTotal = km > 0 ? roundMoney(distanceAmount + flatFee) : 0;
  return {
    name,
    description: routeLabel(name, pickup, dropoff),
    km,
    perKm,
    basePerKm: moneyOrZero(line?.perKm),
    flatFee: km > 0 ? flatFee : 0,
    distanceAmount,
    lineTotal,
  };
}

function surchargeRow(decision) {
  if (!decision?.outside || decision.amountUnset || !(Number(decision.amount) > 0)) return null;
  if (decision.method === "higher-per-km") return null;
  const where = decision.zoneName || `outside ${decision.radiusKm} km of ${decision.baseTown}`;
  if (decision.method === "flat") {
    const amount = moneyOrZero(decision.amount);
    return {
      description: `Distance surcharge (${where})`,
      qty: 1,
      rate: amount,
      amount,
    };
  }
  if (decision.method === "extra-km") {
    if (decision.extraKm == null || decision.extraKm <= 0) return null;
    const rate = moneyOrZero(decision.amount);
    return {
      description: `Distance surcharge past ${decision.radiusKm} km of ${decision.baseTown}`,
      qty: decision.extraKm,
      rate,
      amount: roundMoney(decision.extraKm * rate),
    };
  }
  return null;
}

export function addHst(subtotal) {
  const base = roundMoney(subtotal);
  const hst = roundMoney(base * HST_RATE);
  return { subtotal: base, hst, total: roundMoney(base + hst) };
}

export function buildCustomerHaul({ book, lines = [], pickup = "", dropoff = "", kmFromBase = null } = {}) {
  const current = normalizeHaulBook(book || defaultHaulBook());
  const decision = decideZone({ dropoff, pickup, kmFromBase, zone: current.zone });
  const priced = (Array.isArray(lines) ? lines : []).map((line) => priceHaulLine(line, decision, pickup, dropoff));
  const rows = [];
  priced.forEach((line) => {
    if (line.km <= 0) return;
    rows.push({
      description: line.description,
      qty: line.km,
      rate: line.perKm,
      amount: line.distanceAmount,
    });
    if (line.flatFee > 0) {
      rows.push({
        description: `${line.name} trip fee`,
        qty: 1,
        rate: line.flatFee,
        amount: line.flatFee,
      });
    }
  });
  const surcharge = rows.length ? surchargeRow(decision) : null;
  if (surcharge) rows.push(surcharge);
  const totals = addHst(rows.reduce((sum, row) => sum + row.amount, 0));
  return {
    rows,
    ...totals,
    lines: priced,
    zone: {
      outside: decision.outside,
      reason: decision.reason,
      zoneName: decision.zoneName,
      method: decision.method,
      amount: decision.amount,
      extraKm: decision.extraKm,
      radiusKm: decision.radiusKm,
      baseTown: decision.baseTown,
    },
    warnings: zoneWarnings(decision),
  };
}

export function screenMargin(customerSubtotal, haulKm, internalPerKm) {
  const km = roundKm(haulKm);
  const cost = roundMoney(km * moneyOrZero(internalPerKm));
  return {
    km,
    perKm: moneyOrZero(internalPerKm),
    cost,
    margin: roundMoney(roundMoney(customerSubtotal) - cost),
  };
}

export function weightOutlook(count, weight) {
  const current = normalizeWeight(weight);
  const machines = Math.max(0, Math.floor(Number(count) || 0));
  const cargo = machines * current.unitLb;
  const grossMin = current.truckMinLb + current.trailerMinLb + cargo;
  const grossMax = current.truckMaxLb + current.trailerMaxLb + cargo;
  return {
    count: machines,
    cargo,
    grossMin,
    grossMax,
    gcwrLb: current.gcwrLb,
    legal: machines > 0 && grossMax <= current.gcwrLb,
    over: machines > 0 && grossMax > current.gcwrLb,
  };
}

export function customerPayloadText({ rows = [], notes = "" } = {}) {
  const safeRows = rows.map((row) => ({
    description: String(row?.description || ""),
    qty: row?.qty,
    rate: row?.rate,
    amount: row?.amount,
  }));
  return `${JSON.stringify(safeRows)}\n${String(notes || "")}`;
}

export function privatePhrasesIn(textValue) {
  const hay = String(textValue || "").toLowerCase();
  return PRIVATE_PHRASES.filter((phrase) => hay.includes(phrase));
}

export function assertCustomerSafe(payload) {
  const hits = privatePhrasesIn(customerPayloadText(payload));
  if (!hits.length) return;
  const error = new Error("This was stopped because private notes were about to be printed. Take those words out of the notes, then save again.");
  error.code = "internal-leak";
  throw error;
}

export function presetForService(book, serviceType) {
  const rates = visibleRates(book);
  if (serviceType === "20ft") return rates.find((item) => item.id === "container-20") || null;
  if (serviceType === "40ft") return rates.find((item) => item.id === "container-40") || null;
  if (serviceType === "excavator") return rates.find((item) => item.id === "excavator") || null;
  return null;
}

export function forLabelFromEstimateType(estimateType) {
  const value = String(estimateType || "").toLowerCase();
  if (value.includes("disposal")) return "Disposal Bin Services";
  if (value.includes("haul")) return "Heavy Haul";
  if (value.includes("service")) return "Services Rendered";
  return "Container Services";
}
