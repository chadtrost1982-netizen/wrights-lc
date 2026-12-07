import { useEffect, useRef, useState } from "react";
import { loadSharedHaulBook, saveSharedHaulBook } from "./haulRateDrive.js";

function noteFor(result) {
  if (!result) return "";
  if (result.error) return result.error;
  if (result.shared) return "These are shared across your signed-in devices.";
  return "Saved on this device. They will join OneDrive the next time Microsoft sign-in is available.";
}

export function useHaulBook() {
  const [book, setBook] = useState(null);
  const bookRef = useRef(null);
  const [note, setNote] = useState("Loading haul rates...");

  useEffect(() => {
    let active = true;
    loadSharedHaulBook().then((result) => {
      if (!active) return;
      bookRef.current = result.book;
      setBook(result.book);
      setNote(noteFor(result));
    }).catch((err) => {
      if (!active) return;
      setNote(err?.message || "Could not load haul rates. Click Sign in again at the top of the page.");
    });
    return () => {
      active = false;
    };
  }, []);

  const apply = async (change) => {
    const current = bookRef.current;
    if (!current) return null;
    const next = change(current);
    bookRef.current = next;
    const saved = await saveSharedHaulBook(next);
    bookRef.current = saved.book;
    setBook(saved.book);
    setNote(noteFor(saved));
    return saved;
  };

  return { book, note, apply };
}
