import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  downloadQuoteDraftFile,
  isGraphClientConfigured,
  listQuoteDraftFiles,
  quoteDraftsFolderPath,
} from "../utils/oneDriveGraph";
import { OPEN_QUOTE_DRAFT_KEY, draftScreenBanner, parseQuoteDraft, sourceLabel } from "../utils/quoteDraftCore";

export default function QuoteDraftList() {
  const navigate = useNavigate();
  const configured = isGraphClientConfigured();
  const [files, setFiles] = useState([]);
  const [note, setNote] = useState(configured ? "Checking OneDrive…" : "Microsoft sign-in is not configured, so OneDrive drafts stay unread on this device.");
  const [localError, setLocalError] = useState("");

  const openDraft = (draft) => {
    sessionStorage.setItem(OPEN_QUOTE_DRAFT_KEY, JSON.stringify(draft));
    navigate("/quote-builder");
  };

  useEffect(() => {
    if (!configured) return undefined;
    let active = true;
    const load = async () => {
      const listed = await listQuoteDraftFiles();
      if (!active) return;
      if (!listed.ok) {
        setNote(listed.reason === "auth-failed"
          ? "Sign in again at the top of the page to read quote drafts."
          : "Could not read quote drafts on OneDrive.");
        setFiles([]);
        return;
      }
      const parsed = [];
      for (const file of listed.files.slice(0, 40)) {
        const downloaded = await downloadQuoteDraftFile(file.name);
        if (!active) return;
        if (!downloaded.ok) {
          parsed.push({ fileName: file.name, ok: false, errors: ["Could not open this file."], draft: null });
          continue;
        }
        try {
          parsed.push(parseQuoteDraft(JSON.parse(downloaded.text), file.name));
        } catch {
          parsed.push({ fileName: file.name, ok: false, errors: ["This file is not JSON."], draft: null });
        }
      }
      if (!active) return;
      setFiles(parsed);
      setNote(parsed.length
        ? "These are not sent. Open one, check the price, then save it yourself."
        : `No drafts yet. Put one JSON file per inquiry in ${quoteDraftsFolderPath()}.`);
    };
    load();
    return () => {
      active = false;
    };
  }, [configured]);

  const openLocalFile = async (file) => {
    setLocalError("");
    if (!file) return;
    try {
      const parsed = parseQuoteDraft(JSON.parse(await file.text()), file.name);
      if (!parsed.draft) {
        setLocalError(parsed.errors.join(" "));
        return;
      }
      openDraft(parsed.draft);
    } catch {
      setLocalError("That file is not a quote draft.");
    }
  };

  return (
    <div className="settings-card win-panel">
      <h3>Unsent quote drafts</h3>
      <p>Inquiries from Facebook Marketplace, the website, email, or the phone land here as JSON files. Nothing in this list is emailed.</p>
      <p>Folder: {quoteDraftsFolderPath()}</p>
      <p>{note}</p>
      {files.map((item) => (
        <div className="file-list-row" key={item.fileName || item.draft?.fileName} style={{ padding: "8px 0", borderBottom: "1px solid #d4d4d4" }}>
          <strong>{item.draft?.customerName || item.fileName}</strong>
          {item.draft ? (
            <p>
              {sourceLabel(item.draft.source)} · {item.draft.pickup || "Pickup not set"} to {item.draft.dropoff || "drop-off not set"}
              {item.draft.distanceKm != null ? ` · ${item.draft.distanceKm} km` : ""}
            </p>
          ) : null}
          {item.draft ? <p>{draftScreenBanner(item.draft)}</p> : null}
          {item.errors?.length ? <p>{item.errors.join(" ")}</p> : null}
          {item.draft ? (
            <button type="button" className="btn-primary" style={{ width: "auto" }} onClick={() => openDraft(item.draft)}>
              Open and price
            </button>
          ) : null}
        </div>
      ))}
      <label htmlFor="local-quote-draft">Open a JSON file from this device</label>
      <input
        id="local-quote-draft"
        type="file"
        accept="application/json,.json"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          openLocalFile(file);
        }}
      />
      {localError ? <p>{localError}</p> : null}
    </div>
  );
}
