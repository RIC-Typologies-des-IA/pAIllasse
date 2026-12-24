function slugify(value) {
  return String(value || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
}
export function createTextAnchor(value, start, end) {
  const text = String(value ?? ""), from = Math.max(0, Math.min(text.length, Number(start) || 0)), to = Math.max(from, Math.min(text.length, Number(end) || 0));
  if (from === to) return null;
  return { type: "text-range", version: 2, offsetEncoding: "utf-16", start: from, end: to, quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - 48), from), suffix: text.slice(to, Math.min(text.length, to + 48)) };
}
export function parseMarkdownSections(value) {
  const text = String(value ?? ""), lines = text.split("\n"), headings = [];
  let offset = 0, fence = null;
  for (const line of lines) {
    const trimmed = line.trimStart();
    const fenceMatch = trimmed.match(/^~{3,}/) || (trimmed.startsWith(String.fromCharCode(96).repeat(3)) ? [trimmed.slice(0, 3)] : null);
    if (fenceMatch) {
      const marker = trimmed[0];
      fence = fence === marker ? null : (fence || marker);
      offset += line.length + 1;
      continue;
    }
    if (!fence) {
      const match = line.match(/^(#{1,6})\s+(.+?)\s*$/);
      if (match) {
        const rawTitle = match[2].trim(), explicit = rawTitle.match(/\s+\{#([A-Za-z0-9._:-]+)\}\s*$/);
        headings.push({ level: match[1].length, title: explicit ? rawTitle.slice(0, explicit.index).trim() : rawTitle, explicitId: explicit?.[1] || null, start: offset, headingStart: offset + match[1].length + 1, headingEnd: offset + line.length });
      }
    }
    offset += line.length + 1;
  }
  const used = new Map();
  return headings.map((heading, index) => {
    const baseId = heading.explicitId || slugify(heading.title), count = (used.get(baseId) || 0) + 1;
    used.set(baseId, count);
    const next = headings.slice(index + 1).find(item => item.level <= heading.level);
    return { id: count === 1 ? baseId : baseId + "-" + count, level: heading.level, title: heading.title, start: heading.start, headingStart: heading.headingStart, headingEnd: heading.headingEnd, contentStart: heading.headingEnd + 1, end: next ? next.start : text.length };
  });
}
export function createSectionAnchor(value, sectionId) {
  const text = String(value ?? ""), section = parseMarkdownSections(text).find(item => item.id === sectionId);
  if (!section) throw new Error("Section introuvable : " + sectionId);
  const quote = text.slice(section.headingStart, section.headingEnd);
  return { type: "section", version: 1, sectionId: section.id, title: section.title, start: section.headingStart, end: section.headingEnd, quote, prefix: text.slice(Math.max(0, section.headingStart - 48), section.headingStart), suffix: text.slice(section.headingEnd, Math.min(text.length, section.headingEnd + 48)), offsetEncoding: "utf-16" };
}
export function resolveSectionAnchor(value, anchor) {
  const sections = parseMarkdownSections(value);
  if (!anchor || typeof anchor !== "object") return { status: "unanchored" };
  const exact = sections.find(section => section.id === anchor.sectionId);
  if (exact) return { status: "resolved", section: exact, start: exact.headingStart, end: exact.headingEnd, exact: true };
  const title = String(anchor.title || anchor.quote || "").replace(/^#+\s*/, "").trim();
  if (!title) return { status: "orphaned" };
  const matches = sections.filter(section => section.title === title);
  if (matches.length === 1) return { status: "resolved", section: matches[0], start: matches[0].headingStart, end: matches[0].headingEnd, exact: false };
  return matches.length ? { status: "ambiguous" } : { status: "orphaned" };
}
export function resolveTextAnchor(value, anchor) {
  const text = String(value ?? "");
  if (!anchor) return { status: "unanchored" };
  if (typeof anchor === "object" && anchor.type === "section") return resolveSectionAnchor(text, anchor);
  if (typeof anchor === "string") {
    if (!anchor) return { status: "unanchored" };
    const at = text.indexOf(anchor);
    return at < 0 ? { status: "orphaned" } : text.indexOf(anchor, at + 1) >= 0 ? { status: "ambiguous" } : { status: "resolved", start: at, end: at + anchor.length };
  }
  const quote = String(anchor.quote ?? "");
  if (!quote) return { status: "orphaned" };
  const start = Number(anchor.start), end = Number(anchor.end);
  if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end >= start && text.slice(start, end) === quote) return { status: "resolved", start, end, exact: true };
  const matches = [];
  let cursor = 0;
  while ((cursor = text.indexOf(quote, cursor)) !== -1) {
    const prefix = String(anchor.prefix ?? ""), suffix = String(anchor.suffix ?? "");
    const left = prefix ? text.slice(Math.max(0, cursor - prefix.length), cursor) : "";
    const right = suffix ? text.slice(cursor + quote.length, cursor + quote.length + suffix.length) : "";
    const score = (prefix && left.endsWith(prefix) ? 1 : 0) + (suffix && right.startsWith(suffix) ? 1 : 0);
    matches.push({ start: cursor, end: cursor + quote.length, score });
    cursor += Math.max(1, quote.length);
  }
  if (!matches.length) return { status: "orphaned" };
  matches.sort((a, b) => b.score - a.score);
  if (matches.length > 1 && matches[0].score === matches[1].score) return { status: "ambiguous" };
  return { status: "resolved", start: matches[0].start, end: matches[0].end, exact: false };
}
export function describeTextAnchor(anchor) {
  if (!anchor) return "";
  if (typeof anchor === "string") return anchor;
  if (anchor.type === "section") return "Section « " + (anchor.title || anchor.sectionId) + " »";
  return anchor.quote ? "« " + anchor.quote + " » (caractères " + anchor.start + "–" + anchor.end + ")" : "";
}
