import { PublicClientApplication } from "@azure/msal-browser";
import { activeCountersPath, activeHaulRatesPath, activeOneDriveFolder, activeQuoteDraftsPath, activeWheelPresetsPath, parentDriveFolder } from "./oneDrivePaths.js";
import { encodeGraphPath, ensureDriveFolder } from "./ensureDriveFolder.js";
import { isAuthReturnUrl } from "./pwaPolicy.js";
import {
  MSAL_INTERACTION_KEY,
  driveFailureMessage,
  isStaleInteractionRecord,
  withTimeout,
} from "./driveStatus.js";
import { activeMailFrom, classifyMailAuthError, interpretMailLogin, normalizeEmail, pickAccounts } from "./mailAccounts.js";
import { markFileSent, plainMailError, writeMailNotice } from "./mailNotice.js";
import { clearPendingMailAll, keepPendingSend, readPendingMailFirst } from "./pendingMail.js";
import { clearPendingBlob, readPendingBlob, savePendingBlob } from "./pendingMailBlob.js";
import { buildEstimatePdfFromExcelFile } from "./estimatePdf.js";
import { buildOutgoingMessage } from "./mailMessage.js";
import {
  clearMailRedirectAll,
  driveAuthority,
  MAIL_AUTHORITY,
  MAIL_POPUP_BRIDGE_MS,
  mailRedirectPendingAny,
  markMailRedirectAll,
  prefersMailRedirect,
  shouldSendByRedirect,
} from "./mailAuthority.js";

const clientId = import.meta.env.VITE_AZURE_CLIENT_ID || "";
const tenantId = import.meta.env.VITE_AZURE_TENANT_ID || "common";
const redirectUri = import.meta.env.VITE_AZURE_REDIRECT_URI || window.location.origin;

const fileScope = "Files.ReadWrite";
const mailScope = "Mail.Send";
const basicScope = "User.Read";
const driveScopes = [basicScope, fileScope];
const mailScopes = [basicScope, mailScope];
const graphEndpoint = "https://graph.microsoft.com/v1.0";
const PENDING_UPLOAD_KEY = "wrights_pending_onedrive_upload";
const SAVE_NOTICE_KEY = "wrights_save_notice";
const MAIL_CONSENT_ATTEMPT_KEY = "wrights_mail_consent_attempt";
const SIGN_IN_RETURN_KEY = "wrights_signin_return";
const SILENT_TOKEN_MS = 12000;
const GRAPH_FETCH_MS = 20000;

let msalApp = null;
let msalMailApp = null;
let msalInitPromise = null;
let lastRedirectError = "";
let lastInteractiveAttemptAt = 0;

function browserStorages() {
  const stores = [];
  try {
    if (typeof localStorage !== "undefined") stores.push(localStorage);
  } catch { /* private mode */ }
  try {
    if (typeof sessionStorage !== "undefined") stores.push(sessionStorage);
  } catch { /* private mode */ }
  return stores;
}

function devicePrefersMailRedirect() {
  if (typeof navigator === "undefined") return false;
  let coarsePointer = false;
  let narrow = false;
  try {
    coarsePointer = window.matchMedia("(pointer: coarse)").matches;
    narrow = window.matchMedia("(max-width: 900px)").matches;
  } catch { /* matchMedia missing */ }
  return prefersMailRedirect({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    coarsePointer,
    narrow,
  });
}

function allowedEmailList() {
  return String(import.meta.env.VITE_ALLOWED_EMAILS || "")
    .split(",")
    .map((value) => normalizeEmail(value))
    .filter(Boolean);
}

function accountChoices(app) {
  return pickAccounts(app.getAllAccounts(), {
    allow: allowedEmailList(),
    mailFrom: activeMailFrom(),
  });
}

function useDriveAccount(app) {
  const { drive } = accountChoices(app);
  if (drive) app.setActiveAccount(drive);
  return drive || null;
}

function getMsalApp() {
  if (!clientId) return null;
  if (!msalApp) {
    msalApp = new PublicClientApplication({
      auth: {
        clientId,
        authority: driveAuthority(tenantId),
        redirectUri,
        navigateToLoginRequestUrl: false,
      },
      cache: {
        cacheLocation: "localStorage",
      },
      system: {
        // MSAL 5 does not read windowHashTimeout, iframeHashTimeout, or
        // loadFrameTimeout. Those old keys left silent sign-in able to sit
        // on a hidden request with no limit this app could enforce.
        iframeBridgeTimeout: 8000,
        redirectNavigationTimeout: 15000,
      },
    });
  }
  return msalApp;
}

function getMailMsalApp() {
  if (!clientId) return null;
  if (!msalMailApp) {
    msalMailApp = new PublicClientApplication({
      auth: {
        clientId,
        authority: MAIL_AUTHORITY,
        redirectUri,
        navigateToLoginRequestUrl: false,
      },
      cache: {
        cacheLocation: "localStorage",
      },
      system: {
        popupBridgeTimeout: MAIL_POPUP_BRIDGE_MS,
      },
    });
  }
  return msalMailApp;
}

async function consumeMailRedirect() {
  const mail = getMailMsalApp();
  const drive = getMsalApp();
  const stores = browserStorages();
  if (!mail) {
    clearMailRedirectAll(stores);
    return;
  }
  try {
    await mail.initialize();
    await mail.handleRedirectPromise();
  } catch (err) {
    lastRedirectError = err?.message || String(err || "Redirect auth failed");
  } finally {
    clearMailRedirectAll(stores);
    if (drive) useDriveAccount(drive);
  }
}

export async function initializeOneDriveAuth() {
  const app = getMsalApp();
  if (!app) return;

  if (!msalInitPromise) {
    msalInitPromise = (async () => {
      await app.initialize();
      if (mailRedirectPendingAny(browserStorages())) {
        await consumeMailRedirect();
        useDriveAccount(app);
        return;
      }
      const redirectResult = await app.handleRedirectPromise().catch((err) => {
        lastRedirectError = err?.message || String(err || "Redirect auth failed");
        return null;
      });
      const drive = useDriveAccount(app);
      const redirectEmail = normalizeEmail(redirectResult?.account?.username);
      if (!drive && redirectResult?.account && redirectEmail && redirectEmail !== activeMailFrom()) {
        app.setActiveAccount(redirectResult.account);
      }
    })();
  }
  await msalInitPromise;
}

export async function getSignedInEmail() {
  const app = getMsalApp();
  if (!app) return "";
  await initializeOneDriveAuth();
  const account = useDriveAccount(app);
  if (!account) return "";
  return String(account.username || "").trim();
}

function recoverableAuthReason(err) {
  if (!err) return "";
  if (err.name === "DriveTimeout" || err.code === "timeout") return "timeout";
  const code = String(err.errorCode || err.code || "").toLowerCase();
  const msg = String(err.message || "").toLowerCase();
  if (
    code.includes("interaction_in_progress") ||
    msg.includes("interaction_in_progress") ||
    code.includes("timed_out") ||
    msg.includes("timed_out") ||
    needsInteraction(err)
  ) {
    return "auth-failed";
  }
  return "";
}

function clearStaleInteraction() {
  if (typeof window !== "undefined" && isAuthReturnUrl(window.location.href)) return;
  for (const store of browserStorages()) {
    try {
      const raw = store.getItem(MSAL_INTERACTION_KEY);
      if (isStaleInteractionRecord(raw)) store.removeItem(MSAL_INTERACTION_KEY);
    } catch {
      // Storage can be blocked in private mode.
    }
  }
}

async function silentToken(scopes) {
  const app = getMsalApp();
  if (!app) return { token: "", reason: "not-configured" };
  await initializeOneDriveAuth();
  if (lastRedirectError) {
    lastRedirectError = "";
    return { token: "", reason: "auth-failed" };
  }
  const account = useDriveAccount(app);
  if (!account) return { token: "", reason: "auth-failed" };
  try {
    const silent = await withTimeout(
      app.acquireTokenSilent({ account, scopes }),
      SILENT_TOKEN_MS,
      "Microsoft did not answer in time."
    );
    if (!silent?.accessToken) return { token: "", idToken: "", reason: "auth-failed" };
    return { token: silent.accessToken, idToken: silent.idToken || "", reason: "" };
  } catch (err) {
    const reason = recoverableAuthReason(err);
    if (reason) return { token: "", reason };
    throw err;
  }
}

export async function getIdToken() {
  try {
    const auth = await silentToken([basicScope]);
    return auth.idToken || "";
  } catch {
    return "";
  }
}

function markSignInReturn() {
  try {
    sessionStorage.setItem(SIGN_IN_RETURN_KEY, "1");
  } catch {
    // The invoice draft is also stored, but the return flag is what restores it.
  }
}

export function signInReturnPending() {
  try {
    return sessionStorage.getItem(SIGN_IN_RETURN_KEY) === "1";
  } catch {
    return false;
  }
}

export function consumeSignInReturn() {
  try {
    const pending = signInReturnPending();
    if (pending) sessionStorage.removeItem(SIGN_IN_RETURN_KEY);
    return pending;
  } catch {
    return false;
  }
}

export async function signInToOneDrive() {
  const app = getMsalApp();
  if (!app) {
    return { ok: false, reason: "not-configured", message: driveFailureMessage("not-configured") };
  }
  await initializeOneDriveAuth();
  clearStaleInteraction();
  const allow = allowedEmailList();
  const request = {
    scopes: driveScopes,
    prompt: "select_account",
    loginHint: allow.length === 1 ? allow[0] : undefined,
    redirectUri,
    overrideInteractionInProgress: true,
  };
  if (!devicePrefersMailRedirect()) {
    try {
      const result = await app.loginPopup(request);
      const account = result?.account;
      if (account) app.setActiveAccount(account);
      return { ok: true, email: String(account?.username || "").trim() };
    } catch (err) {
      const kind = classifyMailAuthError(err);
      if (kind === "cancel") return { ok: false, reason: "user-cancelled" };
      if (kind !== "popup-blocked" && kind !== "timeout") {
        clearStaleInteraction();
        const technical = String(err?.message || "");
        return {
          ok: false,
          reason: "auth-failed",
          message: /interaction_in_progress/i.test(technical)
            ? driveFailureMessage("auth-failed")
            : (technical || driveFailureMessage("auth-failed")),
        };
      }
    }
  }
  markSignInReturn();
  await app.loginRedirect({
    ...request,
    redirectStartPage: window.location.href,
  });
  return { ok: false, reason: "redirecting" };
}

export async function beginSignInRedirect() {
  const app = getMsalApp();
  if (!app) return { ok: false, reason: "not-configured" };
  await initializeOneDriveAuth();
  clearStaleInteraction();
  const allow = allowedEmailList();
  await app.loginRedirect({
    scopes: driveScopes,
    loginHint: allow.length === 1 ? allow[0] : undefined,
    prompt: "select_account",
    redirectUri,
    redirectStartPage: window.location.href,
  });
  return { ok: false, reason: "redirecting" };
}

export async function signOutRedirect() {
  const app = getMsalApp();
  if (!app) return;
  await initializeOneDriveAuth();
  const account = useDriveAccount(app) || app.getActiveAccount() || undefined;
  await app.logoutRedirect({
    account,
    postLogoutRedirectUri: redirectUri,
  });
}

let lastTokenReason = "auth-failed";

async function getFilesTokenSilent() {
  try {
    const auth = await silentToken([fileScope]);
    lastTokenReason = auth.token ? "" : (auth.reason || "auth-failed");
    return auth.token || null;
  } catch (err) {
    const reason = recoverableAuthReason(err);
    if (reason) {
      lastTokenReason = reason;
      return null;
    }
    throw err;
  }
}

async function getAccessToken(scopes = [fileScope]) {
  const auth = await silentToken(scopes);
  lastTokenReason = auth.token ? "" : (auth.reason || "auth-failed");
  return auth.token || null;
}

function missingTokenResult() {
  return { ok: false, reason: lastTokenReason || "auth-failed" };
}

async function graphFetch(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GRAPH_FETCH_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === "AbortError") {
      const timeout = new Error("OneDrive did not answer in time. Check your connection and try again.");
      timeout.name = "DriveTimeout";
      timeout.code = "timeout";
      throw timeout;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function graphFailure(err, fallback) {
  if (err?.code === "timeout" || err?.name === "DriveTimeout") return { ok: false, reason: "timeout" };
  return { ok: false, reason: fallback };
}

function resolveTargetPath(kind = "invoice") {
  return activeOneDriveFolder(kind);
}

function buildUploadUrl(fileName, kind = "invoice") {
  const targetPath = resolveTargetPath(kind);
  if (!targetPath) return null;
  const encodedPath = encodeGraphPath(targetPath);
  const encodedName = encodeURIComponent(fileName);
  return `${graphEndpoint}/me/drive/root:/${encodedPath}/${encodedName}:/content`;
}

export function isOneDriveGraphConfigured(kind = "invoice") {
  return Boolean(clientId && resolveTargetPath(kind));
}

export async function queuePendingOneDriveUpload(fileName, blob, kind = "invoice") {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const base64 = toBase64(arrayBuffer);
    sessionStorage.setItem(
      PENDING_UPLOAD_KEY,
      JSON.stringify({
        fileName,
        kind,
        contentType: blob.type || "application/octet-stream",
        base64,
      })
    );
  } catch {
    // ignore queue failures
  }
}

export function clearPendingOneDriveUpload() {
  sessionStorage.removeItem(PENDING_UPLOAD_KEY);
}

function fromBase64ToBlob(base64, contentType = "application/octet-stream") {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: contentType });
}

export function consumeSaveNotice() {
  const note = sessionStorage.getItem(SAVE_NOTICE_KEY) || "";
  if (note) sessionStorage.removeItem(SAVE_NOTICE_KEY);
  return note;
}

export async function resumePendingOneDriveUpload() {
  const raw = sessionStorage.getItem(PENDING_UPLOAD_KEY);
  if (!raw) return { ok: false, reason: "none" };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed?.fileName || !parsed?.base64) return { ok: false, reason: "invalid-pending" };
    const blob = fromBase64ToBlob(parsed.base64, parsed.contentType || "application/octet-stream");
    const result = await uploadBlobToOneDrive(parsed.fileName, blob, parsed.kind || "invoice");
    if (result.ok) {
      clearPendingOneDriveUpload();
      const location = result.parentPath
        ? `${result.parentPath.replace("/drive/root:", "")}/${result.name}`
        : parsed.fileName;
      sessionStorage.setItem(SAVE_NOTICE_KEY, `File saved to OneDrive: ${location}`);
    }
    return result;
  } catch {
    return { ok: false, reason: "resume-failed" };
  }
}

export async function uploadBlobToOneDrive(fileName, blob, kind = "invoice") {
  if (!isOneDriveGraphConfigured(kind)) {
    return { ok: false, reason: "not-configured", kind };
  }

  const token = await getAccessToken([fileScope]);
  if (!token) return missingTokenResult();

  const url = buildUploadUrl(fileName, kind);
  if (!url) return { ok: false, reason: "invalid-path" };

  let folderReady;
  try {
    folderReady = await ensureDriveFolder(graphFetch, {
      graphEndpoint,
      token,
      folderPath: resolveTargetPath(kind),
    });
  } catch (err) {
    return graphFailure(err, "folder-check-failed");
  }
  if (!folderReady.ok) return folderReady;

  let res;
  try {
    res = await graphFetch(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
      },
      body: blob,
    });
  } catch (err) {
    return graphFailure(err, "upload-failed");
  }

  if (res.status === 401 || res.status === 403) {
    return { ok: false, reason: "auth-failed", status: res.status };
  }
  if (!res.ok) {
    return { ok: false, reason: "upload-failed", status: res.status };
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  return {
    ok: true,
    webUrl: payload?.webUrl || "",
    id: payload?.id || "",
    name: payload?.name || fileName,
    parentPath: payload?.parentReference?.path || "",
  };
}

export async function listOneDriveFiles(kind = "invoice", startsWith = "") {
  if (!isOneDriveGraphConfigured(kind)) return { ok: false, reason: "not-configured" };
  const token = await getAccessToken([fileScope]);
  if (!token) return missingTokenResult();
  const folder = resolveTargetPath(kind);
  if (!folder) return { ok: false, reason: "invalid-path" };
  const encodedPath = encodeGraphPath(folder);
  const url = `${graphEndpoint}/me/drive/root:/${encodedPath}:/children?$top=200`;
  let res;
  try {
    res = await graphFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return graphFailure(err, "list-failed");
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth-failed", status: res.status };
  if (!res.ok) return { ok: false, reason: "list-failed", status: res.status };
  const payload = await res.json().catch(() => ({}));
  const values = Array.isArray(payload?.value) ? payload.value : [];
  const filtered = values
    .filter((v) => v?.file && String(v.name || "").toLowerCase().startsWith(String(startsWith || "").toLowerCase()))
    .map((v) => ({
      id: v.id,
      name: v.name,
      size: Number(v.size || 0),
      updatedAt: v.lastModifiedDateTime ? new Date(v.lastModifiedDateTime).getTime() : 0,
      webUrl: v.webUrl || "",
      parentPath: v.parentReference?.path || "",
    }));
  filtered.sort((a, b) => b.updatedAt - a.updatedAt);
  return { ok: true, files: filtered };
}

export async function downloadOneDriveFile(kind = "invoice", fileName = "") {
  if (!isOneDriveGraphConfigured(kind)) return { ok: false, reason: "not-configured" };
  const token = await getAccessToken([fileScope]);
  if (!token) return missingTokenResult();
  const folder = resolveTargetPath(kind);
  if (!folder) return { ok: false, reason: "invalid-path" };
  const encodedPath = encodeGraphPath(folder);
  const encodedName = encodeURIComponent(fileName);
  const url = `${graphEndpoint}/me/drive/root:/${encodedPath}/${encodedName}:/content`;
  let res;
  try {
    res = await graphFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return graphFailure(err, "download-failed");
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth-failed", status: res.status };
  if (!res.ok) return { ok: false, reason: "download-failed", status: res.status };
  const blob = await res.blob();
  return { ok: true, blob };
}

export async function downloadOneDriveFileById(kind = "invoice", itemId = "") {
  if (!isOneDriveGraphConfigured(kind)) return { ok: false, reason: "not-configured" };
  const token = await getAccessToken([fileScope]);
  if (!token) return missingTokenResult();
  if (!itemId) return { ok: false, reason: "invalid-path" };

  const url = `${graphEndpoint}/me/drive/items/${encodeURIComponent(itemId)}/content`;
  let res;
  try {
    res = await graphFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return graphFailure(err, "download-failed");
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth-failed", status: res.status };
  if (!res.ok) return { ok: false, reason: "download-failed", status: res.status };
  const blob = await res.blob();
  return { ok: true, blob };
}

export async function deleteOneDriveFile(kind = "invoice", fileName = "") {
  if (!isOneDriveGraphConfigured(kind)) return { ok: false, reason: "not-configured" };
  const token = await getAccessToken([fileScope]);
  if (!token) return missingTokenResult();
  const folder = resolveTargetPath(kind);
  if (!folder) return { ok: false, reason: "invalid-path" };
  const encodedPath = encodeGraphPath(folder);
  const encodedName = encodeURIComponent(fileName);
  const url = `${graphEndpoint}/me/drive/root:/${encodedPath}/${encodedName}`;
  let res;
  try {
    res = await graphFetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return graphFailure(err, "delete-failed");
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth-failed", status: res.status };
  if (!res.ok && res.status !== 204) return { ok: false, reason: "delete-failed", status: res.status };
  return { ok: true };
}

export async function deleteOneDriveFileById(kind = "invoice", itemId = "") {
  if (!isOneDriveGraphConfigured(kind)) return { ok: false, reason: "not-configured" };
  const token = await getAccessToken([fileScope]);
  if (!token) return missingTokenResult();
  if (!itemId) return { ok: false, reason: "invalid-path" };

  const url = `${graphEndpoint}/me/drive/items/${encodeURIComponent(itemId)}`;
  let res;
  try {
    res = await graphFetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return graphFailure(err, "delete-failed");
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth-failed", status: res.status };
  if (!res.ok && res.status !== 204) return { ok: false, reason: "delete-failed", status: res.status };
  return { ok: true };
}

function toBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function needsInteraction(err) {
  const code = String(err?.errorCode || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code.includes("interaction_required") ||
    code.includes("consent_required") ||
    code.includes("invalid_grant") ||
    code.includes("login_required") ||
    msg.includes("interaction_required") ||
    msg.includes("consent_required") ||
    msg.includes("invalid_grant") ||
    msg.includes("login_required")
  );
}

async function beginMailRedirect() {
  const senderAddress = activeMailFrom();
  const mail = getMailMsalApp();
  if (!mail) return { ok: false, reason: "not-configured", senderAddress };
  const now = Date.now();
  if (now - lastInteractiveAttemptAt < 30000) {
    return {
      ok: false,
      reason: "mail-signin-required",
      senderAddress,
      details: "The Microsoft sign-in page is already opening. Finish it, then this email sends itself.",
    };
  }
  lastInteractiveAttemptAt = now;
  try { sessionStorage.setItem(MAIL_CONSENT_ATTEMPT_KEY, String(now)); } catch { /* storage blocked */ }
  markMailRedirectAll(browserStorages());
  try {
    await mail.initialize();
    await mail.loginRedirect({
      scopes: mailScopes,
      loginHint: senderAddress,
      prompt: "select_account",
      authority: MAIL_AUTHORITY,
      redirectUri,
      redirectStartPage: window.location.href,
    });
  } catch (err) {
    clearMailRedirectAll(browserStorages());
    throw err;
  }
  return { ok: false, reason: "mail-redirecting", senderAddress };
}

async function loginMailPopup() {
  const senderAddress = activeMailFrom();
  const mail = getMailMsalApp();
  const drive = getMsalApp();
  if (!mail) return { ok: false, reason: "not-configured", senderAddress };
  await mail.initialize();
  let result = null;
  try {
    result = await mail.loginPopup({
      scopes: mailScopes,
      prompt: "select_account",
      loginHint: senderAddress,
      authority: MAIL_AUTHORITY,
      redirectUri,
    });
  } catch (err) {
    const kind = classifyMailAuthError(err);
    if (kind === "cancel") return { ok: false, reason: "user-cancelled", senderAddress };
    if (kind === "popup-blocked" || kind === "timeout") return { ok: false, reason: "use-redirect", senderAddress };
    return {
      ok: false,
      reason: "auth-failed",
      senderAddress,
      details: err?.message || "Microsoft sign-in failed.",
    };
  } finally {
    if (drive) useDriveAccount(drive);
  }

  const check = interpretMailLogin(result?.account, senderAddress);
  if (!check.ok) return check;
  if (result?.accessToken) return { ok: true, token: result.accessToken };
  try {
    const silent = await mail.acquireTokenSilent({
      account: result.account,
      scopes: mailScopes,
      authority: MAIL_AUTHORITY,
    });
    if (!silent?.accessToken) {
      return { ok: false, reason: "auth-failed", senderAddress, details: "Microsoft did not return a mail token." };
    }
    return { ok: true, token: silent.accessToken };
  } catch (err) {
    return {
      ok: false,
      reason: "auth-failed",
      senderAddress,
      details: err?.message || "Microsoft did not return a mail token.",
    };
  } finally {
    if (drive) useDriveAccount(drive);
  }
}

async function getMailToken({ interactive = "popup" } = {}) {
  const drive = getMsalApp();
  const mail = getMailMsalApp();
  if (!drive || !mail) return { ok: false, reason: "not-configured", senderAddress: activeMailFrom() };
  await initializeOneDriveAuth();
  await mail.initialize();
  const { mailAccount } = accountChoices(mail);
  useDriveAccount(drive);
  const wantsRedirect = interactive === "redirect" || devicePrefersMailRedirect();
  if (mailAccount) {
    try {
      const silent = await mail.acquireTokenSilent({
        account: mailAccount,
        scopes: mailScopes,
        authority: MAIL_AUTHORITY,
      });
      useDriveAccount(drive);
      if (silent?.accessToken) return { ok: true, token: silent.accessToken };
    } catch (err) {
      useDriveAccount(drive);
      if (interactive === "none" || (!needsInteraction(err) && !wantsRedirect)) {
        return {
          ok: false,
          reason: "auth-failed",
          senderAddress: activeMailFrom(),
          details: err?.message || "Microsoft did not grant Send mail.",
        };
      }
    }
  } else if (interactive === "none") {
    return {
      ok: false,
      reason: "wrong-mailbox",
      senderAddress: activeMailFrom(),
      details: "Microsoft came back without the business mailbox.",
    };
  }

  if (interactive === "none") {
    return { ok: false, reason: "auth-failed", senderAddress: activeMailFrom(), details: "Send mail still needs a sign-in." };
  }
  if (wantsRedirect) return { ok: false, reason: "use-redirect", senderAddress: activeMailFrom() };
  const popup = await loginMailPopup();
  if (popup.reason === "use-redirect" || popup.reason === "popup-blocked") {
    return { ok: false, reason: "use-redirect", senderAddress: activeMailFrom() };
  }
  return popup;
}

async function persistAndRedirectMail(fields) {
  const stores = browserStorages();
  const kept = await keepPendingSend({
    record: {
      ...fields,
      senderAddress: activeMailFrom(),
      regenerate: fields.regenerate === true,
    },
    blob: fields.blob,
    storages: stores,
    blobStore: { save: savePendingBlob },
  });
  if (!kept.ok) {
    return {
      ok: false,
      reason: "keep-failed",
      senderAddress: activeMailFrom(),
      details: "The email could not be kept while Microsoft opens. Press Send again.",
    };
  }
  writeMailNotice({
    state: "sending",
    from: activeMailFrom(),
    fileName: fields.listFileName,
    message: `Sending from ${activeMailFrom()}...`,
  });
  try {
    const redirected = await beginMailRedirect();
    return redirected.reason === "mail-signin-required" ? redirected : { ok: false, reason: "mail-redirecting", senderAddress: activeMailFrom() };
  } catch (err) {
    clearPendingMailAll(stores);
    await clearPendingBlob();
    clearMailRedirectAll(stores);
    return {
      ok: false,
      reason: "auth-failed",
      senderAddress: activeMailFrom(),
      details: err?.message || "Microsoft sign-in did not finish.",
    };
  }
}

async function deliverMail({ token, to, cc, subject, body, fileName, blob }) {
  let senderAddress = activeMailFrom();
  try {
    const meRes = await fetch(`${graphEndpoint}/me?$select=mail,userPrincipalName`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (meRes.ok) {
      const me = await meRes.json();
      senderAddress = String(me?.mail || me?.userPrincipalName || senderAddress).trim();
    }
  } catch {
    // The send still uses the business mailbox token.
  }

  if (normalizeEmail(senderAddress) !== activeMailFrom()) {
    return {
      ok: false,
      reason: "wrong-mailbox",
      senderAddress: activeMailFrom(),
      signedInAs: senderAddress,
    };
  }

    const arrayBuffer = await blob.arrayBuffer();
    const contentBytes = toBase64(arrayBuffer);
    const payload = {
      message: buildOutgoingMessage({
        fromAddress: senderAddress,
        subject,
        body,
        to,
        cc,
        fileName,
        contentType: blob.type || "",
        contentBytes,
      }),
      saveToSentItems: true,
    };

    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 45000);
    let res = await fetch(`${graphEndpoint}/me/sendMail`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    clearTimeout(abortTimer);
    const app = getMsalApp();
    if (app) useDriveAccount(app);

    if (!res.ok) {
      let details = "";
      try {
        const errorBody = await res.json();
        details = errorBody?.error?.message || "";
      } catch {
        try {
          details = await res.text();
        } catch {
          details = "";
        }
      }
      return { ok: false, reason: "send-failed", status: res.status, details: details || "Microsoft refused the message.", senderAddress };
    }
    return { ok: true, senderAddress, status: res.status };
}

export async function sendGraphEmailWithAttachment({
  to,
  cc = "",
  subject,
  body,
  fileName,
  blob,
  listFileName = "",
  kind = "estimate",
  itemId = "",
  customerName = "",
  regenerate = false,
}) {
  try {
    if (!clientId) return { ok: false, reason: "not-configured", senderAddress: activeMailFrom() };
    if (!to || !subject || !fileName || !blob) return { ok: false, reason: "invalid-input", senderAddress: activeMailFrom() };

    writeMailNotice({
      state: "sending",
      from: activeMailFrom(),
      fileName: listFileName || fileName,
      message: `Sending from ${activeMailFrom()}...`,
    });

    const mobile = devicePrefersMailRedirect();
    const mailAuth = await getMailToken({ interactive: mobile ? "redirect" : "popup" });
    if (!mailAuth?.token) {
      if (shouldSendByRedirect({ mobile, authKind: mailAuth?.reason })) {
        return persistAndRedirectMail({
          kind,
          listFileName: listFileName || fileName,
          attachmentName: fileName,
          itemId,
          to,
          cc,
          subject,
          body,
          customerName,
          blob,
          regenerate: regenerate === true,
        });
      }
      return mailAuth?.reason
        ? mailAuth
        : { ok: false, reason: "auth-failed", senderAddress: activeMailFrom(), details: "Microsoft sign-in did not finish." };
    }

    return deliverMail({ token: mailAuth.token, to, cc, subject, body, fileName, blob });
  } catch (err) {
    const message = err?.name === "AbortError"
      ? "Send request timed out. Please retry."
      : (err?.message || String(err || "Unknown auth error"));
    return {
      ok: false,
      reason: "auth-failed",
      senderAddress: activeMailFrom(),
      details: message,
    };
  }
}

async function rebuildMailAttachment(pending) {
  const kind = pending.kind === "invoice" ? "invoice" : "estimate";
  const name = pending.listFileName || pending.attachmentName || "";
  if (pending.regenerate !== false) {
    try {
      let downloaded = null;
      if (pending.itemId) downloaded = await downloadOneDriveFileById(kind, pending.itemId);
      if (!downloaded?.ok && name) downloaded = await downloadOneDriveFile(kind, name);
      if (downloaded?.ok && downloaded.blob) {
        const excel = /\.(xlsx|xlsm|xls)$/i.test(name);
        if (kind === "estimate" && excel) {
          const file = new File([downloaded.blob], name, { type: downloaded.blob.type || "application/octet-stream" });
          const pdf = await buildEstimatePdfFromExcelFile(file);
          if (pdf) {
            const pdfName = pending.attachmentName || name.replace(/\.(xlsx|xlsm|xls)$/i, ".pdf");
            return { blob: pdf, fileName: pdfName };
          }
        } else {
          return { blob: downloaded.blob, fileName: pending.attachmentName || name };
        }
      }
    } catch {
      // The saved copy below is used when OneDrive cannot be opened.
    }
  }
  if (pending.contentBase64) {
    return {
      blob: fromBase64ToBlob(pending.contentBase64, pending.contentType),
      fileName: pending.attachmentName || name,
    };
  }
  const stored = await readPendingBlob();
  if (!stored?.blob) return null;
  return { blob: stored.blob, fileName: stored.fileName || pending.attachmentName || name };
}

export async function ensureBusinessMailbox(fields = {}) {
  if (!clientId) return { ok: false, reason: "not-configured", senderAddress: activeMailFrom() };
  if (!devicePrefersMailRedirect()) return { ok: true };
  const mailAuth = await getMailToken({ interactive: "redirect" });
  if (mailAuth?.token) return { ok: true };
  if (!shouldSendByRedirect({ mobile: true, authKind: mailAuth?.reason })) {
    return mailAuth?.reason
      ? mailAuth
      : { ok: false, reason: "auth-failed", senderAddress: activeMailFrom() };
  }
  if (fields.regenerate !== true && !fields.blob) return { ok: true };
  return persistAndRedirectMail(fields);
}

function announceMailResult(result) {
  if (typeof window === "undefined" || typeof window.alert !== "function") return;
  if (result?.ok) {
    window.alert(`Sent from ${result.senderAddress || activeMailFrom()}.`);
    return;
  }
  window.alert(plainMailError(result));
}

export async function resumePendingMailSend() {
  const stores = browserStorages();
  const stored = await readPendingBlob();
  const pending = readPendingMailFirst(stores) || stored?.descriptor || null;
  if (!pending) return { ok: false, reason: "none" };
  const fail = async (result) => {
    clearPendingMailAll(stores);
    await clearPendingBlob();
    writeMailNotice({
      state: "error",
      fileName: pending.listFileName,
      message: plainMailError(result),
    });
    announceMailResult(result);
    return result;
  };
  try {
    if (lastRedirectError) {
      const details = lastRedirectError;
      lastRedirectError = "";
      return await fail({ ok: false, reason: "auth-failed", senderAddress: activeMailFrom(), details });
    }
    const mailAuth = await getMailToken({ interactive: "none" });
    if (!mailAuth?.token) {
      return await fail(mailAuth?.reason ? mailAuth : {
        ok: false,
        reason: "wrong-mailbox",
        senderAddress: activeMailFrom(),
      });
    }
    const attachment = await rebuildMailAttachment(pending);
    if (!attachment?.blob) {
      return await fail({
        ok: false,
        reason: "auth-failed",
        senderAddress: activeMailFrom(),
        details: "The file could not be opened after sign-in. Press Send again.",
      });
    }
    const result = await deliverMail({
      token: mailAuth.token,
      to: pending.to,
      cc: pending.cc,
      subject: pending.subject,
      body: pending.body,
      fileName: attachment.fileName || pending.attachmentName || pending.listFileName,
      blob: attachment.blob,
    });
    if (!result.ok) return await fail(result);
    clearPendingMailAll(stores);
    await clearPendingBlob();
    markFileSent(pending.listFileName);
    writeMailNotice({
      state: "sent",
      from: result.senderAddress,
      fileName: pending.listFileName,
      message: "Sent",
    });
    announceMailResult(result);
    return result;
  } catch (err) {
    return await fail({
      ok: false,
      reason: "auth-failed",
      senderAddress: activeMailFrom(),
      details: err?.message || "The email could not be finished after sign-in.",
    });
  }
}

export function isGraphClientConfigured() {
  return Boolean(clientId);
}

function countersFilePath() {
  return activeCountersPath();
}

export function sharedCounterPath() {
  return countersFilePath();
}

function createJsonDrive(filePath, messages) {
  const encoded = encodeGraphPath(filePath);
  const itemUrl = `${graphEndpoint}/me/drive/root:/${encoded}`;

  function authError() {
    const code = lastTokenReason === "timeout" ? "timeout" : "auth-failed";
    const err = new Error(code === "timeout" ? messages.timeout : messages.authFailed);
    err.code = code;
    return err;
  }

  return {
    async read() {
      if (!clientId) {
        const err = new Error(messages.notConfigured);
        err.code = "not-configured";
        throw err;
      }
      const token = await getFilesTokenSilent();
      if (!token) throw authError();
      let metaRes;
      try {
        metaRes = await graphFetch(itemUrl, { headers: { Authorization: `Bearer ${token}` } });
      } catch (err) {
        const error = new Error(err?.code === "timeout" ? messages.timeout : messages.readFailed);
        error.code = err?.code === "timeout" ? "timeout" : "read-failed";
        throw error;
      }
      if (metaRes.status === 404) return { found: false };
      if (metaRes.status === 401 || metaRes.status === 403) {
        const err = new Error(messages.authFailed);
        err.code = "auth-failed";
        throw err;
      }
      if (!metaRes.ok) {
        const err = new Error(messages.readFailed);
        err.code = "read-failed";
        throw err;
      }
      const meta = await metaRes.json().catch(() => ({}));
      let contentRes;
      try {
        contentRes = await graphFetch(`${itemUrl}:/content`, { headers: { Authorization: `Bearer ${token}` } });
      } catch (err) {
        const error = new Error(err?.code === "timeout" ? messages.timeout : messages.readFailed);
        error.code = err?.code === "timeout" ? "timeout" : "read-failed";
        throw error;
      }
      if (contentRes.status === 404) return { found: false };
      if (contentRes.status === 401 || contentRes.status === 403) {
        const err = new Error(messages.authFailed);
        err.code = "auth-failed";
        throw err;
      }
      if (!contentRes.ok) {
        const err = new Error(messages.readFailed);
        err.code = "read-failed";
        throw err;
      }
      const value = await contentRes.json().catch(() => null);
      if (!value || typeof value !== "object") {
        const err = new Error(messages.invalid);
        err.code = "invalid-file";
        throw err;
      }
      return { found: true, etag: meta.eTag || contentRes.headers.get("etag") || "", value };
    },

    async write({ etag, create, value }) {
      const token = await getFilesTokenSilent();
      if (!token) throw authError();
      const headers = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      };
      if (create) headers["If-None-Match"] = "*";
      else if (etag) headers["If-Match"] = etag;
      let folderReady;
      try {
        folderReady = await ensureDriveFolder(graphFetch, {
          graphEndpoint,
          token,
          folderPath: parentDriveFolder(filePath),
        });
      } catch (err) {
        const error = new Error(err?.code === "timeout" ? messages.timeout : messages.folderFailed);
        error.code = err?.code === "timeout" ? "timeout" : "folder-create-failed";
        throw error;
      }
      if (!folderReady.ok) {
        const err = new Error(messages.folderFailed);
        err.code = "folder-create-failed";
        throw err;
      }
      let res;
      try {
        res = await graphFetch(`${itemUrl}:/content`, {
          method: "PUT",
          headers,
          body: JSON.stringify(value),
        });
      } catch (err) {
        const error = new Error(err?.code === "timeout" ? messages.timeout : messages.writeFailed);
        error.code = err?.code === "timeout" ? "timeout" : "write-failed";
        throw error;
      }
      if (res.status === 409 || res.status === 412) return { ok: false, conflict: true };
      if (res.status === 401 || res.status === 403) {
        const err = new Error(messages.authFailed);
        err.code = "auth-failed";
        throw err;
      }
      if (!res.ok) {
        const err = new Error(messages.writeFailed);
        err.code = "write-failed";
        throw err;
      }
      return { ok: true, conflict: false, etag: res.headers.get("etag") || "" };
    },
  };
}

const COUNTER_DRIVE_MESSAGES = {
  notConfigured: "Microsoft sign-in is not configured, so numbers stay on this device.",
  authFailed: "Microsoft sign-in expired or is missing. These are the last numbers on this device, and a new invoice number is not issued until you click Sign in again at the top of the page.",
  timeout: "Microsoft did not answer in time. These are the last numbers on this device, and a new invoice number was not issued. Check your connection, or click Sign in again.",
  readFailed: "Could not read the shared number counter on OneDrive. Check your connection and try again. No new number was issued.",
  invalid: "The shared counter file on OneDrive could not be read. No new number was issued.",
  folderFailed: "Could not open the Disposal Solutions folder on OneDrive. No new number was issued. Nothing was moved.",
  writeFailed: "Could not save the shared number counter on OneDrive. No new number was issued.",
};

export function createCounterDrive() {
  return createJsonDrive(countersFilePath(), COUNTER_DRIVE_MESSAGES);
}

export function sharedWheelPresetsPath() {
  return activeWheelPresetsPath();
}

export function createWheelPresetDrive() {
  return createJsonDrive(activeWheelPresetsPath(), {
    notConfigured: "Microsoft sign-in is not configured, so wheel prices stay on this device.",
    authFailed: "Microsoft sign-in expired or is missing, so wheel prices stored on OneDrive could not be opened. Click Sign in again at the top of the page. Prices already saved in this browser are listed below.",
    timeout: "Microsoft did not answer in time, so wheel prices stored on OneDrive could not be opened. Prices already saved in this browser are listed below.",
    readFailed: "Could not read saved wheel prices on OneDrive. This browser is still using its own copy.",
    invalid: "The wheel price file on OneDrive could not be read. This browser is still using its own copy.",
    folderFailed: "Could not open the Disposal Solutions folder on OneDrive. Wheel prices stay on this browser. Nothing was moved.",
    writeFailed: "Could not save wheel prices on OneDrive. They are still saved on this browser.",
  });
}

export function sharedHaulRatesPath() {
  return activeHaulRatesPath();
}

export function quoteDraftsFolderPath() {
  return activeQuoteDraftsPath();
}

export function createHaulRateDrive() {
  return createJsonDrive(activeHaulRatesPath(), {
    notConfigured: "Microsoft sign-in is not configured, so haul prices stay on this device.",
    authFailed: "Microsoft sign-in expired or is missing, so haul prices stored on OneDrive could not be opened. Click Sign in again at the top of the page. Prices already saved in this browser are listed below.",
    timeout: "Microsoft did not answer in time, so haul prices stored on OneDrive could not be opened. Prices already saved in this browser are listed below.",
    readFailed: "Could not read saved haul prices on OneDrive. This browser is still using its own copy.",
    invalid: "The haul price file on OneDrive could not be read. This browser is still using its own copy.",
    folderFailed: "Could not open the Disposal Solutions folder on OneDrive. Haul prices stay on this browser. Nothing was moved.",
    writeFailed: "Could not save haul prices on OneDrive. They are still saved on this browser.",
  });
}

export async function listQuoteDraftFiles() {
  if (!clientId) return { ok: false, reason: "not-configured", files: [] };
  const token = await getAccessToken([fileScope]);
  if (!token) return { ...missingTokenResult(), files: [] };
  const folder = activeQuoteDraftsPath();
  const url = `${graphEndpoint}/me/drive/root:/${encodeGraphPath(folder)}:/children?$top=200`;
  let res;
  try {
    res = await graphFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return { ...graphFailure(err, "list-failed"), files: [] };
  }
  if (res.status === 404) {
    try {
      await ensureDriveFolder(graphFetch, { graphEndpoint, token, folderPath: folder });
    } catch {
      // The folder can be created later. An empty list is still safe.
    }
    return { ok: true, files: [] };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth-failed", status: res.status, files: [] };
  if (!res.ok) return { ok: false, reason: "list-failed", status: res.status, files: [] };
  const payload = await res.json().catch(() => ({}));
  const values = Array.isArray(payload?.value) ? payload.value : [];
  const files = values
    .filter((item) => item?.file && String(item.name || "").toLowerCase().endsWith(".json"))
    .map((item) => ({
      id: item.id,
      name: item.name,
      size: Number(item.size || 0),
      updatedAt: item.lastModifiedDateTime ? new Date(item.lastModifiedDateTime).getTime() : 0,
    }));
  files.sort((a, b) => b.updatedAt - a.updatedAt);
  return { ok: true, files };
}

export async function downloadQuoteDraftFile(fileName = "") {
  if (!clientId) return { ok: false, reason: "not-configured" };
  const token = await getAccessToken([fileScope]);
  if (!token) return missingTokenResult();
  const safeName = String(fileName || "").trim();
  if (!safeName || safeName.includes("/") || safeName.includes("\\")) return { ok: false, reason: "invalid-path" };
  const url = `${graphEndpoint}/me/drive/root:/${encodeGraphPath(activeQuoteDraftsPath())}/${encodeURIComponent(safeName)}:/content`;
  let res;
  try {
    res = await graphFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return graphFailure(err, "download-failed");
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "auth-failed", status: res.status };
  if (!res.ok) return { ok: false, reason: "download-failed", status: res.status };
  const text = await res.text();
  return { ok: true, text, name: safeName };
}
