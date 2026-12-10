// Procedural SVG war machines, one silhouette family per boss type, plus intent and card icons.

const P = {
  hull: "#1b2433",
  hull2: "#273246",
  edge: "#3b4a63",
  eye: "#ff4d4d",
  amber: "#fbbf24",
};

function tracks(y: number) {
  let wheels = "";
  for (let i = 0; i < 6; i++)
    wheels += `<circle cx="${62 + i * 27}" cy="${y + 15}" r="10" fill="${P.hull}" stroke="${P.edge}" stroke-width="3"/>`;
  return `<rect x="42" y="${y}" width="176" height="30" rx="15" fill="#10161f" stroke="${P.edge}" stroke-width="3"/>${wheels}`;
}

function legs(y: number) {
  return [60, 200]
    .map(
      (x) =>
        `<path d="M${x} ${y} l${x < 130 ? -18 : 18} 36 l${x < 130 ? 10 : -10} 34" fill="none" stroke="${P.edge}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join("");
}

function rotors(y: number) {
  return [70, 190]
    .map(
      (x) =>
        `<g class="rotor" style="transform-origin:${x}px ${y}px"><ellipse cx="${x}" cy="${y}" rx="44" ry="6" fill="${P.edge}" opacity=".7"/></g><rect x="${x - 4}" y="${y}" width="8" height="18" fill="${P.edge}"/>`,
    )
    .join("");
}

function barrels(n: number, y: number, len: number) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const yy = y + (i - (n - 1) / 2) * 12;
    s += `<rect x="${200}" y="${yy - 4}" width="${len}" height="8" rx="3" fill="${P.hull2}" stroke="${P.edge}" stroke-width="2"/>`;
  }
  return s;
}

function eye(cx: number, cy: number, r = 9) {
  return `<circle class="eye" cx="${cx}" cy="${cy}" r="${r}" fill="${P.eye}"/><circle cx="${cx}" cy="${cy}" r="${r * 2.4}" fill="${P.eye}" opacity=".18" class="eyeglow"/>`;
}

/** 0 IRONCLAD tank · 1 HAILSTORM gunship · 2 BLACK WIDOW walker · 3 SWARM QUEEN carrier ·
 *  4 SIEGEBREAKER heavy tank · 5 THUNDERHEAD gunship · 6 MORTAR KING walker · 7 ORBITAL platform */
export function bossSvg(type: number) {
  const fam = type % 4;
  let body = "";
  if (fam === 0) {
    const big = type >= 4;
    body = `${tracks(160)}
      <path d="M50 160 L70 112 H200 L222 160 Z" fill="${P.hull}" stroke="${P.edge}" stroke-width="3"/>
      <rect x="92" y="${big ? 66 : 78}" width="${big ? 104 : 88}" height="${big ? 50 : 40}" rx="10" fill="${P.hull2}" stroke="${P.edge}" stroke-width="3"/>
      ${barrels(big ? 2 : 1, big ? 90 : 98, big ? 62 : 54)}
      ${eye(122, big ? 90 : 98)}`;
  } else if (fam === 1) {
    body = `${rotors(52)}
      <path d="M40 112 Q60 78 130 74 Q206 74 226 106 L230 126 Q160 150 70 138 Z" fill="${P.hull}" stroke="${P.edge}" stroke-width="3"/>
      <path d="M40 112 L10 98 L14 126 Z" fill="${P.hull2}" stroke="${P.edge}" stroke-width="3"/>
      <rect x="96" y="132" width="68" height="16" rx="5" fill="${P.hull2}" stroke="${P.edge}" stroke-width="2"/>
      ${barrels(type >= 4 ? 3 : 2, 140, 30).replace(/x="200"/g, 'x="164"')}
      ${eye(196, 102)}`;
  } else if (fam === 2) {
    body = `${legs(140)}${legs(132).replace(/M60/g, "M84").replace(/M200/g, "M176")}
      <ellipse cx="130" cy="112" rx="88" ry="44" fill="${P.hull}" stroke="${P.edge}" stroke-width="3"/>
      <rect x="96" y="66" width="68" height="34" rx="8" fill="${P.hull2}" stroke="${P.edge}" stroke-width="3"/>
      ${barrels(2, 82, type >= 4 ? 56 : 40).replace(/x="200"/g, 'x="164"')}
      ${eye(112, 112, 7)}${eye(148, 112, 7)}`;
  } else {
    body = `<path d="M30 130 L80 82 H180 L230 130 L180 150 H80 Z" fill="${P.hull}" stroke="${P.edge}" stroke-width="3"/>
      <circle cx="130" cy="114" r="${type >= 4 ? 36 : 28}" fill="${P.hull2}" stroke="${P.edge}" stroke-width="3"/>
      <path d="M130 78 V40 M112 50 h36" stroke="${P.edge}" stroke-width="6" stroke-linecap="round"/>
      ${[50, 210].map((x) => `<rect x="${x - 14}" y="134" width="28" height="30" rx="4" fill="${P.hull2}" stroke="${P.edge}" stroke-width="2"/>`).join("")}
      ${eye(130, 114, 12)}`;
  }
  return `<svg viewBox="0 0 260 200" class="bossSvg" aria-hidden="true">
    <defs><radialGradient id="ground" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ff4d4d" stop-opacity=".18"/><stop offset="1" stop-color="#ff4d4d" stop-opacity="0"/></radialGradient></defs>
    <ellipse cx="130" cy="192" rx="120" ry="12" fill="url(#ground)"/>${body}</svg>`;
}

export const INTENT_ICON = [
  // STRIKE: crosshair
  `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>`,
  // SHIELD
  `<svg viewBox="0 0 24 24"><path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  // CHARGE: bolt
  `<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z" fill="currentColor"/></svg>`,
  // SALVO: rockets
  `<svg viewBox="0 0 24 24"><path d="M5 19l4-10 4 10M11 19l4-10 4 10" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 5v2M15 5v2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
];

export const ACTION_ICON = [
  `<svg viewBox="0 0 24 24"><path d="M4 18h16M6 14l2-8M12 14V5M18 14l-2-8" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`,
  `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>`,
  `<svg viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  `<svg viewBox="0 0 24 24"><path d="M14 4a5 5 0 0 0-5 6l-6 6 3 3 6-6a5 5 0 0 0 6-5l-3 2-3-3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  `<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>`,
];
