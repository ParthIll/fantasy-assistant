// The app's look: a dark "night game" palette with a mint accent. Position colors
// make rows easy to scan; they're our own, not any other app's.
export const C = {
  bg: "#0B0F14",
  card: "#141A22",
  cardHi: "#1B2330",
  line: "#253041",
  text: "#E8EEF5",
  sub: "#93A1B3",
  faint: "#5F6E82",
  accent: "#3DDC97",
  accentDim: "#1F5E45",
  warn: "#F2B84B",
  bad: "#F0616D",
  good: "#3DDC97",
  link: "#7CC4FF",
};

export const POS_COLOR: Record<string, string> = {
  QB: "#E07BE0",
  RB: "#57C7F2",
  WR: "#F2A65A",
  TE: "#9B8CFF",
  K: "#A0AEC0",
  DEF: "#7FD1AE",
  FLEX: "#5F6E82",
};

export const space = (n: number) => n * 4;

export const font = {
  h1: { fontSize: 26, fontWeight: "800" as const, color: C.text },
  h2: { fontSize: 18, fontWeight: "700" as const, color: C.text },
  h3: { fontSize: 15, fontWeight: "700" as const, color: C.text },
  body: { fontSize: 15, color: C.text },
  sub: { fontSize: 13, color: C.sub },
  tiny: { fontSize: 11, color: C.faint, letterSpacing: 0.4 },
  num: { fontSize: 15, fontWeight: "700" as const, color: C.text, fontVariant: ["tabular-nums" as const] },
};
