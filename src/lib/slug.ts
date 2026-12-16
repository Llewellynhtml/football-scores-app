export function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function teamUrl(name: string, id?: number) {
  const slug = slugify(name);
  return Number.isSafeInteger(id) && Number(id) > 0 ? `/teams/${slug}-${id}` : `/teams/${slug}`;
}

export function teamIdFromSlug(slug: string) {
  const match = slug.match(/-(\d+)$/);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id >= 1 && id <= 2_147_483_647 ? id : null;
}

export function playerUrl(name: string, id: number) {
  return `/players/${slugify(name)}-${id}`;
}

export function matchUrl(home: string, away: string, id: number) {
  return `/matches/${slugify(home)}-vs-${slugify(away)}-${id}`;
}

export function fixtureIdFromSlug(slug: string) {
  const match = slug.match(/-(\d+)$/);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id >= 1 && id <= 2_147_483_647 ? id : null;
}

export function humanizeSlug(slug: string) {
  return slug
    .replace(/-\d+$/, "")
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
