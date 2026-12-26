/**
 * Countries by ISO 3166 alpha-2 code, with English names, as BCMS checks them: a code is a country
 * when the platform's region names know it. Groupings and private-use codes are left out.
 */
const NOT_COUNTRIES = new Set(["EU", "EZ", "UN", "ZZ", "AA", "XA", "XB"]);

let cached: Array<{ code: string; name: string }> | null = null;

export function countryOptions() {
  if (cached) return cached;
  const regions = new Intl.DisplayNames(["en"], { type: "region" });
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const found: Array<{ code: string; name: string }> = [];
  for (const a of letters) {
    for (const b of letters) {
      const code = a + b;
      if (NOT_COUNTRIES.has(code) || a === "Q" || a === "X") continue;
      let name: string | undefined;
      try {
        name = regions.of(code);
      } catch {
        name = undefined;
      }
      if (name && name !== code) found.push({ code, name });
    }
  }
  cached = found.sort((x, y) => x.name.localeCompare(y.name));
  return cached;
}
