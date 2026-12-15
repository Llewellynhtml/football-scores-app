"use client";

import { useMemo, useSyncExternalStore } from "react";

type Favourite = { kind: "team" | "player"; id: number; name: string; href: string };
const storageKey = "live-sports-football-favourites-v1";

function isFavourite(value: unknown): value is Favourite {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Favourite>;
  const expectedPrefix = item.kind === "team" ? "/teams/" : item.kind === "player" ? "/players/" : null;
  return expectedPrefix !== null
    && Number.isSafeInteger(item.id)
    && Number(item.id) > 0
    && typeof item.name === "string"
    && item.name.trim().length > 0
    && item.name.length <= 120
    && typeof item.href === "string"
    && item.href.startsWith(expectedPrefix)
    && !item.href.includes(":")
    && item.href.length <= 240;
}

export function normalizeFavourites(value: unknown): Favourite[] {
  return Array.isArray(value) ? value.filter(isFavourite).slice(0, 50) : [];
}

function readFavourites(): Favourite[] {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return normalizeFavourites(value);
  } catch { return []; }
}

export function FavouriteButton({ favourite }: { favourite: Favourite }) {
  const saved = useSyncExternalStore(subscribe, () => readFavourites().some((item) => item.kind === favourite.kind && item.id === favourite.id), () => false);
  function toggle() {
    const current = readFavourites();
    const exists = current.some((item) => item.kind === favourite.kind && item.id === favourite.id);
    const next = exists ? current.filter((item) => !(item.kind === favourite.kind && item.id === favourite.id)) : [...current, favourite].slice(-50);
    localStorage.setItem(storageKey, JSON.stringify(next));
    window.dispatchEvent(new Event("football-favourites-changed"));
  }
  return <button className={saved ? "favouriteButton active" : "favouriteButton"} type="button" onClick={toggle} aria-pressed={saved}>{saved ? "★ Saved" : "☆ Add favourite"}</button>;
}

export function FavouritesList() {
  const serialized = useSyncExternalStore(subscribe, () => localStorage.getItem(storageKey) ?? "[]", () => "[]");
  const items = useMemo(() => { try { return normalizeFavourites(JSON.parse(serialized)); } catch { return []; } }, [serialized]);
  if (!items.length) return <div className="emptyState"><h2>No favourites yet</h2><p>Save teams and players from their profile pages. Favourites stay in this browser.</p></div>;
  return <div className="favouritesGrid">{items.map((item) => <a href={item.href} key={`${item.kind}-${item.id}`}><span>{item.kind === "team" ? "Club" : "Player"}</span><strong>{item.name}</strong></a>)}</div>;
}

function subscribe(onStoreChange: () => void) {
  window.addEventListener("football-favourites-changed", onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => { window.removeEventListener("football-favourites-changed", onStoreChange); window.removeEventListener("storage", onStoreChange); };
}
