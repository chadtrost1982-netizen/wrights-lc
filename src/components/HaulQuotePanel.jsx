import { useEffect, useRef, useState } from "react";
import {
  buildCustomerHaul,
  defaultHaulBook,
  screenMargin,
  visibleRates,
  weightOutlook,
} from "../utils/haulRateCore";
import { useHaulBook } from "../utils/useHaulBook";
import { formatCurrency } from "../utils/currency";
import { getRouteByAddress } from "../utils/routing";

export default function HaulQuotePanel({
  pickup,
  dropoff,
  kmFromBase,
  lines,
  onChange,
  onPriced,
  showCustomer = false,
  customerName = "",
  customerPhone = "",
  customerEmail = "",
  inquiry = "",
  units = 1,
}) {
  const { book, note } = useHaulBook();
  const rates = visibleRates(book || defaultHaulBook());
  const activeBook = book || defaultHaulBook();
  const [measuring, setMeasuring] = useState(false);
  const [measureError, setMeasureError] = useState("");
  const [machines, setMachines] = useState("1");
  const linesRef = useRef(lines);
  const onChangeRef = useRef(onChange);
  const onPricedRef = useRef(onPriced);
  linesRef.current = lines;
  onChangeRef.current = onChange;
  onPricedRef.current = onPriced;

  useEffect(() => {
    if (!book) return;
    const next = linesRef.current.map((line) => {
      if (!line.presetId || line.rateTouched) return line;
      const preset = visibleRates(book).find((item) => item.id === line.presetId);
      if (!preset) return line;
      if (line.name === preset.name && Number(line.perKm) === preset.perKm && Number(line.flatFee) === preset.flatFee) {
        return line;
      }
      return { ...line, name: preset.name, perKm: preset.perKm, flatFee: preset.flatFee };
    });
    if (JSON.stringify(next) !== JSON.stringify(linesRef.current)) onChangeRef.current({ lines: next });
  }, [book]);

  const priced = buildCustomerHaul({
    book: activeBook,
    lines,
    pickup,
    dropoff,
    kmFromBase,
  });

  useEffect(() => {
    onPricedRef.current?.(priced);
  }, [priced.subtotal, priced.hst, priced.total, priced.warnings.join("|"), JSON.stringify(priced.rows)]);

  const margin = screenMargin(
    priced.subtotal,
    priced.lines.reduce((sum, line) => sum + line.km, 0),
    activeBook.internal.perKm
  );
  const weight = weightOutlook(machines, activeBook.weight);
  const lane = activeBook.lane;

  const updateLine = (index, patch) => {
    onChange({
      lines: lines.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    });
  };

  const choosePreset = (index, id) => {
    const preset = rates.find((item) => item.id === id);
    updateLine(index, preset
      ? { presetId: preset.id, name: preset.name, perKm: preset.perKm, flatFee: preset.flatFee, rateTouched: false }
      : { presetId: "", name: "", perKm: "", flatFee: "", rateTouched: false });
  };

  const measureFromBase = async () => {
    if (!String(dropoff || "").trim()) {
      setMeasureError("Enter a drop-off first.");
      return;
    }
    setMeasuring(true);
    setMeasureError("");
    const result = await getRouteByAddress(activeBook.zone.basePlace || "Cochrane, ON", String(dropoff).trim());
    setMeasuring(false);
    if (!result?.distanceKm) {
      setMeasureError(result?.error || "Could not measure that distance. Type the kilometres from Cochrane.");
      return;
    }
    onChange({ kmFromBase: String(result.distanceKm) });
  };

  return (
    <div>
      <h2 className="section-title">Heavy Haul</h2>
      <p>Enter the kilometres. The price per km and the trip fee are added together. HST is added at the bottom. Saving does not email the customer.</p>
      {inquiry ? <p className="haul-warning">{inquiry}</p> : null}
      {Number(units) > 1 ? (
        <p className="haul-warning">This inquiry is for {units} units. The price is for one haul. Add a line if each unit is its own trip.</p>
      ) : null}
      {note ? <p>{note}</p> : null}

      {showCustomer && (
        <>
          <label>Customer</label>
          <input value={customerName} onChange={(event) => onChange({ customerName: event.target.value })} placeholder="Customer name" />
          <label>Phone</label>
          <input value={customerPhone} onChange={(event) => onChange({ customerPhone: event.target.value })} placeholder="Phone" />
          <label>Email</label>
          <input value={customerEmail} onChange={(event) => onChange({ customerEmail: event.target.value })} placeholder="Email" />
        </>
      )}

      <label>Pickup</label>
      <input value={pickup} onChange={(event) => onChange({ pickup: event.target.value })} placeholder="Cochrane, ON" />
      <label>Drop-off</label>
      <input value={dropoff} onChange={(event) => onChange({ dropoff: event.target.value })} placeholder="Town or address" />
      <label>Kilometres from {activeBook.zone.basePlace}</label>
      <input
        type="number"
        min="0"
        step="0.1"
        value={kmFromBase}
        placeholder="Used only for the zone rule"
        onChange={(event) => onChange({ kmFromBase: event.target.value })}
      />
      <button type="button" className="btn-secondary" onClick={measureFromBase} disabled={measuring}>
        {measuring ? "Measuring..." : `Measure kilometres from ${activeBook.zone.basePlace}`}
      </button>
      <p>This measures the drop-off from the base town. It does not change the haul kilometres.</p>
      {measureError ? <p className="haul-warning">{measureError}</p> : null}
      {priced.warnings.map((warning) => (
        <p className="haul-warning" key={warning}>{warning}</p>
      ))}

      {lines.map((line, index) => {
        const pricedLine = priced.lines[index];
        const math = pricedLine && pricedLine.km > 0
          ? `${pricedLine.km} km × ${formatCurrency(pricedLine.perKm)} = ${formatCurrency(pricedLine.distanceAmount)}${pricedLine.flatFee > 0 ? ` + ${formatCurrency(pricedLine.flatFee)} trip fee` : ""} = ${formatCurrency(pricedLine.lineTotal)}`
          : "Enter kilometres to price this line.";
        return (
          <div key={index} className="settings-card">
            <label>Haul type</label>
            <select value={line.presetId || ""} onChange={(event) => choosePreset(index, event.target.value)}>
              <option value="">Choose a haul</option>
              {rates.map((rate) => (
                <option key={rate.id} value={rate.id}>
                  {rate.name} — {formatCurrency(rate.perKm)}/km{rate.flatFee > 0 ? ` + ${formatCurrency(rate.flatFee)} trip fee` : ""}
                </option>
              ))}
            </select>
            <label>Kilometres</label>
            <input
              type="number"
              min="0"
              step="0.1"
              value={line.km}
              placeholder="km"
              onChange={(event) => updateLine(index, { km: event.target.value })}
            />
            <label>Price per km</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={line.perKm}
              onChange={(event) => updateLine(index, { perKm: event.target.value, rateTouched: true })}
            />
            <label>Trip fee, added on top</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={line.flatFee}
              onChange={(event) => updateLine(index, { flatFee: event.target.value, rateTouched: true })}
            />
            <p>{math}</p>
            <p><strong>Line total before HST:</strong> {formatCurrency(pricedLine?.lineTotal || 0)}</p>
            <button type="button" className="danger" onClick={() => onChange({ lines: lines.filter((_, i) => i !== index) })}>
              Remove line
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="btn-primary"
        onClick={() => onChange({ lines: [...lines, { presetId: "", name: "", km: "", perKm: "", flatFee: "", rateTouched: false }] })}
      >
        Add haul line
      </button>
      {priced.rows.filter((row) => /surcharge/i.test(row.description)).map((row) => (
        <p key={row.description}>{row.description}: {formatCurrency(row.amount)}</p>
      ))}
      <p><strong>Subtotal:</strong> {formatCurrency(priced.subtotal)}</p>
      <p><strong>HST (13%):</strong> {formatCurrency(priced.hst)}</p>
      <p><strong>Total:</strong> {formatCurrency(priced.total)}</p>

      <div className="haul-internal">
        <h3>Internal only. Not printed.</h3>
        <p>This box stays on the screen. It is left off the estimate, the invoice, and the PDF.</p>
        <p>{activeBook.internal.note}</p>
        <p>Private reference: {formatCurrency(activeBook.internal.perKm)} per km.</p>
        <p>Customer price {formatCurrency(priced.subtotal)} minus {formatCurrency(margin.cost)} = margin {formatCurrency(margin.margin)}.</p>
        <h4>Weight</h4>
        <p>{activeBook.weight.note}</p>
        <p>Combined rating {activeBook.weight.gcwrLb.toLocaleString("en-CA")} lb. Truck {activeBook.weight.truckMinLb.toLocaleString("en-CA")}-{activeBook.weight.truckMaxLb.toLocaleString("en-CA")} lb. Trailer {activeBook.weight.trailerMinLb.toLocaleString("en-CA")}-{activeBook.weight.trailerMaxLb.toLocaleString("en-CA")} lb.</p>
        <label>Mini excavators on the trailer</label>
        <input type="number" min="0" step="1" value={machines} onChange={(event) => setMachines(event.target.value)} />
        {weight.count > 0 && (
          <p>
            About {weight.cargo.toLocaleString("en-CA")} lb of cargo, {weight.grossMin.toLocaleString("en-CA")}-{weight.grossMax.toLocaleString("en-CA")} lb gross.
            {" "}
            {weight.legal ? "Within the cap." : "Over the cap. Not a feasible load."}
          </p>
        )}
        <h4>{lane.name}</h4>
        <p>{lane.note}</p>
        <p>
          One way about {lane.oneWayKmMin}-{lane.oneWayKmMax} km. Round trip about {lane.roundTripKm} km, {lane.days} days.
          Price about {formatCurrency(lane.priceMin)}-{formatCurrency(lane.priceMax)} plus HST for {lane.cargo}.
        </p>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => onChange({
            lines: lines.map((line, index) => (index === 0 ? { ...line, km: String(lane.oneWayKmMax) } : line)),
          })}
        >
          Put {lane.oneWayKmMax} km on the first line
        </button>
        <p>That is the one-way number used for the {formatCurrency(lane.priceMin)}-{formatCurrency(lane.priceMax)} reference. It does not print this lane on the estimate.</p>
      </div>
    </div>
  );
}
