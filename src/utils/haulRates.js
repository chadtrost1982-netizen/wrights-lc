import {
  booksEqual,
  defaultHaulBook,
  mergeHaulBooks,
  normalizeHaulBook,
} from "./haulRateCore.js";

const BOOK_KEY = "haul_rate_book";
const ATTEMPTS = 8;

let chain = Promise.resolve();
let driveFactory = () => null;

export function setHaulDriveFactory(factory) {
  driveFactory = typeof factory === "function" ? factory : () => null;
}

function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function storage() {
  if (typeof localStorage === "undefined") return null;
  return localStorage;
}

function readJson(key, fallback) {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function readCachedHaulBook() {
  const cached = readJson(BOOK_KEY, null);
  if (!cached) return defaultHaulBook();
  return mergeHaulBooks(defaultHaulBook(), cached);
}

export function writeCachedHaulBook(book) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(BOOK_KEY, JSON.stringify(normalizeHaulBook(book)));
  } catch {
    // A full browser cache should not block a quote.
  }
}

function defaultDrive(drive) {
  if (drive !== undefined) return drive;
  return driveFactory();
}

async function casWrite(drive, desired) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const current = await drive.read();
    const remote = current.found ? normalizeHaulBook(current.value) : defaultHaulBook();
    const merged = mergeHaulBooks(remote, desired);
    if (current.found && booksEqual(remote, merged)) {
      writeCachedHaulBook(merged);
      return { ok: true, book: merged, shared: true };
    }
    const written = await drive.write({
      create: !current.found,
      etag: current.etag,
      value: merged,
    });
    if (written?.conflict) continue;
    if (!written?.ok) throw new Error("Could not save haul prices on OneDrive.");
    writeCachedHaulBook(merged);
    return { ok: true, book: merged, shared: true };
  }
  throw new Error("Could not save haul prices because they changed on another device. Try again.");
}

export async function loadSharedHaulBook({ drive } = {}) {
  return enqueue(async () => {
    const local = readCachedHaulBook();
    const resolved = defaultDrive(drive);
    if (!resolved) {
      writeCachedHaulBook(local);
      return { ok: true, book: local, shared: false };
    }
    try {
      const current = await resolved.read();
      const remote = current.found ? normalizeHaulBook(current.value) : defaultHaulBook();
      const merged = mergeHaulBooks(remote, local);
      if (!current.found || !booksEqual(remote, merged)) {
        const saved = await casWrite(resolved, merged);
        return { ...saved, ok: true };
      }
      writeCachedHaulBook(merged);
      return { ok: true, book: merged, shared: true };
    } catch (err) {
      return {
        ok: false,
        book: local,
        shared: false,
        error: err?.message || "Could not read saved haul prices on OneDrive.",
      };
    }
  });
}

export async function commitHaulBook(book, drive) {
  return casWrite(drive, normalizeHaulBook(book));
}

export async function saveSharedHaulBook(book, { drive } = {}) {
  return enqueue(async () => {
    const desired = normalizeHaulBook(book);
    writeCachedHaulBook(desired);
    const resolved = defaultDrive(drive);
    if (!resolved) return { ok: true, book: desired, shared: false };
    try {
      return await casWrite(resolved, desired);
    } catch (err) {
      return {
        ok: false,
        book: readCachedHaulBook(),
        shared: false,
        error: err?.message || "Could not save haul prices on OneDrive.",
      };
    }
  });
}
