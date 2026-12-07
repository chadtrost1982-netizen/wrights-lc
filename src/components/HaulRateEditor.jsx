import { useState } from "react";
import { quoteDraftsFolderPath, sharedHaulRatesPath } from "../utils/oneDriveGraph";
import {
  addNamedZone,
  addRate,
  deleteNamedZone,
  deleteRate,
  visibleRates,
  visibleZones,
  withInternal,
  withLane,
  withNamedZone,
  withRate,
  withWeight,
  withZone,
  zoneReviewNotes,
  ZONE_METHODS,
} from "../utils/haulRateCore";
import { useHaulBook } from "../utils/useHaulBook";

const METHOD_LABELS = {
  flat: "Add a flat fee once per trip",
  "extra-km": "Charge for each kilometre past the radius",
  "higher-per-km": "Use a higher price per kilometre for the whole haul",
};

function amountValue(amount) {
  return amount == null ? "" : String(amount);
}

export default function HaulRateEditor() {
  const { book, note, apply } = useHaulBook();
  const [rateName, setRateName] = useState("");
  const [ratePerKm, setRatePerKm] = useState("");
  const [rateFlat, setRateFlat] = useState("");
  const [zoneName, setZoneName] = useState("");

  if (!book) {
    return (
      <div className="settings-card">
        <h3>Heavy Haul Rates</h3>
        <p>{note}</p>
      </div>
    );
  }

  const rates = visibleRates(book);
  const zones = visibleZones(book);
  const review = zoneReviewNotes(book.zone);

  return (
    <>
      <div className="settings-card">
        <h3>Heavy Haul Rates</h3>
        <p>
          These are the prices a customer sees. The trip fee is added on top of the per-km charge. The shared file is {sharedHaulRatesPath()}.
        </p>
        {note ? <p>{note}</p> : null}
        {rates.map((rate) => (
          <div className="wheel-preset-row" key={rate.id}>
            <input
              aria-label={`Haul name ${rate.name}`}
              defaultValue={rate.name}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (!next || next === rate.name) {
                  event.target.value = rate.name;
                  return;
                }
                apply((current) => withRate(current, rate.id, { name: next }));
              }}
            />
            <input
              aria-label={`Price per km for ${rate.name}`}
              type="number"
              min="0"
              step="0.01"
              defaultValue={rate.perKm}
              onBlur={(event) => {
                const next = Number(event.target.value);
                if (!Number.isFinite(next) || next === rate.perKm) return;
                apply((current) => withRate(current, rate.id, { perKm: next }));
              }}
            />
            <input
              aria-label={`Trip fee for ${rate.name}`}
              type="number"
              min="0"
              step="0.01"
              defaultValue={rate.flatFee}
              onBlur={(event) => {
                const next = Number(event.target.value);
                if (!Number.isFinite(next) || next === rate.flatFee) return;
                apply((current) => withRate(current, rate.id, { flatFee: next }));
              }}
            />
            <button type="button" className="danger" onClick={() => apply((current) => deleteRate(current, rate.id))}>
              Delete
            </button>
          </div>
        ))}
        <div className="wheel-preset-row">
          <input aria-label="New haul name" placeholder="New haul name" value={rateName} onChange={(event) => setRateName(event.target.value)} />
          <input aria-label="New haul price per km" type="number" min="0" step="0.01" placeholder="$/km" value={ratePerKm} onChange={(event) => setRatePerKm(event.target.value)} />
          <input aria-label="New haul trip fee" type="number" min="0" step="0.01" placeholder="Trip fee" value={rateFlat} onChange={(event) => setRateFlat(event.target.value)} />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              if (!rateName.trim()) return;
              apply((current) => addRate(current, { name: rateName.trim(), perKm: ratePerKm, flatFee: rateFlat }));
              setRateName("");
              setRatePerKm("");
              setRateFlat("");
            }}
          >
            Add haul price
          </button>
        </div>
      </div>

      <div className="settings-card">
        <h3>Zone rule</h3>
        <p>
          {book.zone.basePlace} and the radius around it use the prices above. Farther away can add an extra charge. A named place is checked on the pickup and the drop-off.
        </p>
        {review.map((item) => <p className="haul-warning" key={item}>{item}</p>)}
        <label>Base town</label>
        <input
          defaultValue={book.zone.basePlace}
          onBlur={(event) => {
            const next = event.target.value.trim();
            if (!next || next === book.zone.basePlace) {
              event.target.value = book.zone.basePlace;
              return;
            }
            apply((current) => withZone(current, { basePlace: next }));
          }}
        />
        <label>Kilometres around the base town at the normal price</label>
        <input
          type="number"
          min="0"
          step="1"
          defaultValue={book.zone.radiusKm}
          onBlur={(event) => {
            const next = Number(event.target.value);
            if (!Number.isFinite(next) || next === book.zone.radiusKm) return;
            apply((current) => withZone(current, { radiusKm: next }));
          }}
        />
        <label>How to charge past that</label>
        <select
          value={book.zone.method}
          onChange={(event) => apply((current) => withZone(current, { method: event.target.value }))}
        >
          {ZONE_METHODS.map((method) => (
            <option key={method} value={method}>{METHOD_LABELS[method]}</option>
          ))}
        </select>
        <label>Extra charge amount. Leave blank until you decide.</label>
        <input
          type="number"
          min="0"
          step="0.01"
          placeholder="Blank means no extra charge yet"
          defaultValue={amountValue(book.zone.amount)}
          onBlur={(event) => {
            const raw = event.target.value.trim();
            const next = raw === "" ? null : Number(raw);
            if (raw !== "" && !Number.isFinite(next)) return;
            if (next === book.zone.amount) return;
            apply((current) => withZone(current, { amount: next }));
          }}
        />
        <h4>Named places</h4>
        <p>Leave a place's amount blank to use the extra charge above. Type an amount here to use a different one for that place.</p>
        {zones.map((zone) => (
          <div className="wheel-preset-row" key={zone.id}>
            <input
              aria-label={`Place ${zone.name}`}
              defaultValue={zone.name}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (!next || next === zone.name) {
                  event.target.value = zone.name;
                  return;
                }
                apply((current) => withNamedZone(current, zone.id, { name: next }));
              }}
            />
            <input
              aria-label={`Match words for ${zone.name}`}
              defaultValue={zone.match}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (!next || next === zone.match) {
                  event.target.value = zone.match;
                  return;
                }
                apply((current) => withNamedZone(current, zone.id, { match: next }));
              }}
            />
            <select
              aria-label={`Charge method for ${zone.name}`}
              value={zone.method}
              onChange={(event) => apply((current) => withNamedZone(current, zone.id, { method: event.target.value }))}
            >
              <option value="">Use the rule above</option>
              {ZONE_METHODS.map((method) => (
                <option key={method} value={method}>{METHOD_LABELS[method]}</option>
              ))}
            </select>
            <input
              aria-label={`Amount for ${zone.name}`}
              type="number"
              min="0"
              step="0.01"
              placeholder="Amount"
              defaultValue={amountValue(zone.amount)}
              onBlur={(event) => {
                const raw = event.target.value.trim();
                const next = raw === "" ? null : Number(raw);
                if (raw !== "" && !Number.isFinite(next)) return;
                if (next === zone.amount) return;
                apply((current) => withNamedZone(current, zone.id, { amount: next }));
              }}
            />
            <button type="button" className="danger" onClick={() => apply((current) => deleteNamedZone(current, zone.id))}>
              Delete
            </button>
          </div>
        ))}
        <div className="wheel-preset-row">
          <input aria-label="New place name" placeholder="Place name, such as Timmins" value={zoneName} onChange={(event) => setZoneName(event.target.value)} />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              if (!zoneName.trim()) return;
              apply((current) => addNamedZone(current, { name: zoneName.trim(), match: zoneName.trim() }));
              setZoneName("");
            }}
          >
            Add place
          </button>
        </div>
      </div>

      <div className="settings-card haul-internal">
        <h3>Internal haul notes. Not printed.</h3>
        <p>These stay on this screen and in the shared price file. They are left off estimates, invoices, and PDFs.</p>
        <label>Private $ per km</label>
        <input
          type="number"
          min="0"
          step="0.01"
          defaultValue={book.internal.perKm}
          onBlur={(event) => {
            const next = Number(event.target.value);
            if (!Number.isFinite(next) || next === book.internal.perKm) return;
            apply((current) => withInternal(current, { perKm: next }));
          }}
        />
        <label>What that price includes</label>
        <textarea
          defaultValue={book.internal.note}
          onBlur={(event) => {
            if (event.target.value.trim() === book.internal.note) return;
            apply((current) => withInternal(current, { note: event.target.value.trim() }));
          }}
        />
        <h4>Weight</h4>
        <label>Combined rating (lb)</label>
        <input type="number" min="0" defaultValue={book.weight.gcwrLb} onBlur={(event) => apply((current) => withWeight(current, { gcwrLb: event.target.value }))} />
        <label>Truck, lightest (lb)</label>
        <input type="number" min="0" defaultValue={book.weight.truckMinLb} onBlur={(event) => apply((current) => withWeight(current, { truckMinLb: event.target.value }))} />
        <label>Truck, heaviest (lb)</label>
        <input type="number" min="0" defaultValue={book.weight.truckMaxLb} onBlur={(event) => apply((current) => withWeight(current, { truckMaxLb: event.target.value }))} />
        <label>Trailer, lightest (lb)</label>
        <input type="number" min="0" defaultValue={book.weight.trailerMinLb} onBlur={(event) => apply((current) => withWeight(current, { trailerMinLb: event.target.value }))} />
        <label>Trailer, heaviest (lb)</label>
        <input type="number" min="0" defaultValue={book.weight.trailerMaxLb} onBlur={(event) => apply((current) => withWeight(current, { trailerMaxLb: event.target.value }))} />
        <label>One mini excavator (lb)</label>
        <input type="number" min="0" defaultValue={book.weight.unitLb} onBlur={(event) => apply((current) => withWeight(current, { unitLb: event.target.value }))} />
        <label>Weight note</label>
        <textarea defaultValue={book.weight.note} onBlur={(event) => apply((current) => withWeight(current, { note: event.target.value.trim() }))} />
        <h4>Lane reference</h4>
        <label>Lane name</label>
        <input defaultValue={book.lane.name} onBlur={(event) => apply((current) => withLane(current, { name: event.target.value.trim() || book.lane.name }))} />
        <label>One way, short (km)</label>
        <input type="number" min="0" defaultValue={book.lane.oneWayKmMin} onBlur={(event) => apply((current) => withLane(current, { oneWayKmMin: event.target.value }))} />
        <label>One way, long (km)</label>
        <input type="number" min="0" defaultValue={book.lane.oneWayKmMax} onBlur={(event) => apply((current) => withLane(current, { oneWayKmMax: event.target.value }))} />
        <label>Round trip (km)</label>
        <input type="number" min="0" defaultValue={book.lane.roundTripKm} onBlur={(event) => apply((current) => withLane(current, { roundTripKm: event.target.value }))} />
        <label>Reference price, low</label>
        <input type="number" min="0" defaultValue={book.lane.priceMin} onBlur={(event) => apply((current) => withLane(current, { priceMin: event.target.value }))} />
        <label>Reference price, high</label>
        <input type="number" min="0" defaultValue={book.lane.priceMax} onBlur={(event) => apply((current) => withLane(current, { priceMax: event.target.value }))} />
        <label>Market rate, low</label>
        <input type="number" min="0" defaultValue={book.lane.marketMin} onBlur={(event) => apply((current) => withLane(current, { marketMin: event.target.value }))} />
        <label>Market rate, high</label>
        <input type="number" min="0" defaultValue={book.lane.marketMax} onBlur={(event) => apply((current) => withLane(current, { marketMax: event.target.value }))} />
        <label>Lane note</label>
        <textarea defaultValue={book.lane.note} onBlur={(event) => apply((current) => withLane(current, { note: event.target.value.trim() }))} />
        <p>Unsent inquiries are listed on the Estimates page. The folder is {quoteDraftsFolderPath()}.</p>
      </div>
    </>
  );
}
