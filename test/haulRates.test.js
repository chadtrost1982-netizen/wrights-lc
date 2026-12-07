import test from "node:test";
import assert from "node:assert/strict";
import {
  addHst,
  assertCustomerSafe,
  buildCustomerHaul,
  customerPayloadText,
  defaultHaulBook,
  deleteRate,
  forLabelFromEstimateType,
  mergeHaulBooks,
  presetForService,
  privatePhrasesIn,
  screenMargin,
  visibleRates,
  weightOutlook,
  withRate,
  withZone,
} from "../src/utils/haulRateCore.js";
import { commitHaulBook, loadSharedHaulBook, readCachedHaulBook } from "../src/utils/haulRates.js";
import { draftPrintNotes, draftToHaulForm, parseQuoteDraft } from "../src/utils/quoteDraftCore.js";
import fs from "node:fs";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createDrive(initial = null) {
  let etag = initial ? 1 : 0;
  let value = initial ? structuredClone(initial) : null;
  return {
    async read() {
      await delay(8);
      if (!value) return { found: false };
      return { found: true, etag: String(etag), value: structuredClone(value) };
    },
    async write({ etag: match, create, value: next }) {
      await delay(8);
      if (create) {
        if (value) return { ok: false, conflict: true };
        value = structuredClone(next);
        etag += 1;
        return { ok: true, etag: String(etag) };
      }
      if (String(match) !== String(etag)) return { ok: false, conflict: true };
      value = structuredClone(next);
      etag += 1;
      return { ok: true, etag: String(etag) };
    },
    snapshot() {
      return structuredClone(value);
    },
  };
}

function installStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
  return () => {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  };
}

function quote(lines, extra = {}) {
  return buildCustomerHaul({
    book: defaultHaulBook(),
    lines,
    pickup: extra.pickup || "Cochrane, ON",
    dropoff: extra.dropoff || "Cochrane, ON",
    kmFromBase: extra.kmFromBase ?? 5,
  });
}

function excavator(km) {
  return { name: "Excavator haul", km, perKm: 4.5, flatFee: 0 };
}

test("haul examples add the trip fee on top and then 13 percent HST", () => {
  const machine = quote([excavator(300)]);
  assert.equal(machine.subtotal, 1350);
  assert.equal(machine.hst, 175.5);
  assert.equal(machine.total, 1525.5);
  assert.equal(machine.rows.length, 1);

  const forty = quote([{ name: "40 ft container haul", km: 300, perKm: 4.5, flatFee: 200 }]);
  assert.deepEqual(forty.rows.map((row) => row.amount), [1350, 200]);
  assert.equal(forty.subtotal, 1550);
  assert.deepEqual(addHst(1550), { subtotal: 1550, hst: 201.5, total: 1751.5 });

  const twenty = quote([{ name: "20 ft container haul", km: 300, perKm: 3.75, flatFee: 150 }]);
  assert.deepEqual(twenty.rows.map((row) => row.amount), [1125, 150]);
  assert.equal(twenty.subtotal, 1275);
  assert.equal(twenty.hst, 165.75);
  assert.equal(twenty.total, 1440.75);
});

test("the private reference stays off the customer rows", () => {
  const priced = quote([excavator(300)]);
  const text = customerPayloadText({ rows: priced.rows, notes: "Gate code 1234" });
  assert.deepEqual(privatePhrasesIn(text), []);
  assert.equal(text.includes("2.2"), false);
  assert.equal(text.includes("660"), false);
  assert.equal(JSON.stringify(priced.rows).includes("Thunder Bay"), false);
  assert.doesNotThrow(() => assertCustomerSafe({ rows: priced.rows, notes: "Gate code 1234" }));
  assert.throws(() => assertCustomerSafe({ rows: priced.rows, notes: "Thunder Bay market going rate" }), /private notes/);
});

test("screen margin is the customer price minus 2.20 per km and is not a customer row", () => {
  const forty = quote([{ name: "40 ft container haul", km: 300, perKm: 4.5, flatFee: 200 }]);
  const margin = screenMargin(forty.subtotal, 300, defaultHaulBook().internal.perKm);
  assert.equal(margin.cost, 660);
  assert.equal(margin.margin, 890);
  assert.equal(JSON.stringify(forty.rows).includes("890"), false);
});

test("two mini excavators are legal and three are over the cap", () => {
  const weight = defaultHaulBook().weight;
  const two = weightOutlook(2, weight);
  assert.equal(two.cargo, 18000);
  assert.equal(two.grossMin, 36000);
  assert.equal(two.grossMax, 39000);
  assert.equal(two.legal, true);
  const three = weightOutlook(3, weight);
  assert.equal(three.grossMin, 45000);
  assert.equal(three.over, true);
  assert.equal(three.legal, false);
});

test("Thunder Bay one-way kilometres match the reference price and are not printed as a lane", () => {
  const lane = defaultHaulBook().lane;
  const priced = quote([excavator(lane.oneWayKmMax)], { kmFromBase: 0 });
  assert.equal(priced.subtotal, lane.priceMax);
  assert.equal(priced.rows.some((row) => /thunder bay/i.test(row.description)), false);
});

test("a blank zone amount does not invent a surcharge, and a set amount is added once", () => {
  const outside = buildCustomerHaul({
    book: defaultHaulBook(),
    lines: [excavator(110)],
    pickup: "Cochrane, ON",
    dropoff: "Timmins, ON",
    kmFromBase: 110,
  });
  assert.equal(outside.zone.outside, true);
  assert.equal(outside.zone.zoneName, "Timmins");
  assert.equal(outside.subtotal, 495);
  assert.equal(outside.warnings.length > 0, true);
  assert.equal(outside.rows.some((row) => /surcharge/i.test(row.description)), false);

  const book = withZone(defaultHaulBook(), { amount: 2, method: "extra-km" }, 5);
  const charged = buildCustomerHaul({
    book,
    lines: [excavator(110)],
    pickup: "Cochrane, ON",
    dropoff: "Smooth Rock Falls, ON",
    kmFromBase: 110,
  });
  assert.equal(charged.zone.reason, "radius");
  assert.equal(charged.zone.extraKm, 70);
  assert.equal(charged.rows.at(-1).amount, 140);
  assert.equal(charged.subtotal, 635);

  const flatBook = withZone(defaultHaulBook(), { amount: 80, method: "flat" }, 5);
  const flat = buildCustomerHaul({
    book: flatBook,
    lines: [{ name: "40 ft container haul", km: 300, perKm: 4.5, flatFee: 200 }],
    dropoff: "Timmins, ON",
    kmFromBase: 110,
  });
  assert.deepEqual(flat.rows.map((row) => row.amount), [1350, 200, 80]);

  const higher = withZone(defaultHaulBook(), { amount: 6, method: "higher-per-km" }, 5);
  const raised = buildCustomerHaul({
    book: higher,
    lines: [excavator(100)],
    dropoff: "Timmins, ON",
  });
  assert.equal(raised.rows[0].rate, 6);
  assert.equal(raised.subtotal, 600);
  assert.equal(raised.rows.some((row) => /surcharge/i.test(row.description)), false);
});

test("inside the radius keeps the base price, and a named place still counts when the km box is empty", () => {
  const inside = quote([excavator(12)], { dropoff: "Cochrane, ON", kmFromBase: 12 });
  assert.equal(inside.zone.outside, false);
  assert.equal(inside.subtotal, 54);

  const named = buildCustomerHaul({
    book: withZone(defaultHaulBook(), { amount: 2, method: "extra-km" }, 5),
    lines: [excavator(80)],
    dropoff: "Timmins, ON",
    kmFromBase: "",
  });
  assert.equal(named.zone.outside, true);
  assert.equal(named.subtotal, 360);
  assert.match(named.warnings.join(" "), /kilometres from Cochrane are missing/i);
});

test("a newer haul price wins and a deleted preset is not restored", () => {
  const edited = withRate(defaultHaulBook(), "excavator", { perKm: 5 }, 20);
  const merged = mergeHaulBooks(defaultHaulBook(), edited);
  assert.equal(visibleRates(merged).find((item) => item.id === "excavator").perKm, 5);

  const removed = deleteRate(defaultHaulBook(), "container-20", 30);
  const kept = mergeHaulBooks(defaultHaulBook(), removed);
  assert.equal(visibleRates(kept).some((item) => item.id === "container-20"), false);
});

test("a rate edit and a zone edit from two devices are both kept", async () => {
  const phone = withRate(defaultHaulBook(), "excavator", { perKm: 5 }, 10);
  const pc = withZone(defaultHaulBook(), { amount: 2 }, 12);
  const [first, second] = await Promise.all([
    commitHaulBook(phone, createDrive(null)),
    commitHaulBook(pc, createDrive(null)),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);

  const drive = createDrive(null);
  await commitHaulBook(phone, drive);
  await commitHaulBook(pc, drive);
  const saved = drive.snapshot();
  assert.equal(visibleRates(saved).find((item) => item.id === "excavator").perKm, 5);
  assert.equal(saved.zone.amount, 2);
  assert.equal(saved.zone.amountIsDefault, false);
  assert.equal(saved.internal.perKm, 2.2);
});

test("the first load keeps prices already saved in this browser", async () => {
  const restore = installStorage({
    haul_rate_book: JSON.stringify(withRate(defaultHaulBook(), "excavator", { perKm: 5.25 }, 40)),
  });
  try {
    const drive = createDrive(null);
    const loaded = await loadSharedHaulBook({ drive });
    assert.equal(loaded.ok, true);
    assert.equal(visibleRates(drive.snapshot()).find((item) => item.id === "excavator").perKm, 5.25);
    assert.equal(visibleRates(readCachedHaulBook()).find((item) => item.id === "excavator").perKm, 5.25);
  } finally {
    restore();
  }
});

test("an inquiry becomes an unsent haul form and does not print where it came from", () => {
  const example = JSON.parse(fs.readFileSync(new URL("../docs/examples/quote-draft.example.json", import.meta.url)));
  const parsed = parseQuoteDraft(example, "quote-draft.example.json");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.draft.source, "marketplace");
  assert.equal(parsed.draft.serviceType, "excavator");
  const notes = draftPrintNotes(parsed.draft);
  assert.equal(/marketplace|facebook|received/i.test(notes), false);
  assert.match(notes, /Load: one mini excavator/);
  const form = draftToHaulForm(parsed.draft, defaultHaulBook());
  assert.equal(form.lines[0].presetId, "excavator");
  assert.equal(form.lines[0].km, "120");
  assert.equal(form.kmFromBase, "120");
  assert.equal(form.assumedBaseKm, true);
  const priced = buildCustomerHaul({
    book: defaultHaulBook(),
    lines: form.lines,
    pickup: form.pickup,
    dropoff: form.dropoff,
    kmFromBase: form.kmFromBase,
  });
  assert.equal(privatePhrasesIn(customerPayloadText({ rows: priced.rows, notes })).length, 0);
  assert.equal(priced.zone.zoneName, "Timmins");
});

test("estimate labels keep container work on container and haul work on haul", () => {
  assert.equal(forLabelFromEstimateType("Container"), "Container Services");
  assert.equal(forLabelFromEstimateType("Disposal Bin (14yd)"), "Disposal Bin Services");
  assert.equal(forLabelFromEstimateType("Services Rendered"), "Services Rendered");
  assert.equal(forLabelFromEstimateType("Heavy Haul"), "Heavy Haul");
  assert.equal(presetForService(defaultHaulBook(), "20ft").flatFee, 150);
  assert.equal(presetForService(defaultHaulBook(), "40ft").flatFee, 200);
  assert.equal(presetForService(defaultHaulBook(), "other"), null);
});
