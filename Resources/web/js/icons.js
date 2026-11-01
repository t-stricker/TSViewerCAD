// Inline-SVG-Icons (20×20, Strichstärke 1.5, currentColor)
const svg = (body) => `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const P = (pts) => pts.map((p) => p.join(',')).join(' ');

// Würfel in Kavalierprojektion: Vorderseite + nach hinten oben-rechts versetzte Rückseite
const F = {
  front:  [[3, 7], [13, 7], [13, 17], [3, 17]],
  top:    [[3, 7], [7, 3], [17, 3], [13, 7]],
  right:  [[13, 7], [17, 3], [17, 13], [13, 17]],
  back:   [[7, 3], [17, 3], [17, 13], [7, 13]],
  left:   [[3, 7], [7, 3], [7, 13], [3, 17]],
  bottom: [[3, 17], [7, 13], [17, 13], [13, 17]],
};
const HIDDEN = '<path d="M7 13V3M7 13H17M7 13L3 17" stroke-dasharray="1.6 1.6" opacity=".55" stroke-width="1.2"/>';
const OUTLINE = `<polygon points="${P(F.front)}"/><path d="M3 7L7 3H17V13L13 17M13 7L17 3"/>`;

function cube(face, { hidden = true } = {}) {
  let fill = '';
  if (face === 'iso') {
    fill = `<polygon points="${P(F.front)}" fill="currentColor" opacity=".18" stroke="none"/>
            <polygon points="${P(F.top)}" fill="currentColor" opacity=".38" stroke="none"/>
            <polygon points="${P(F.right)}" fill="currentColor" opacity=".08" stroke="none"/>`;
  } else if (face) {
    fill = `<polygon points="${P(F[face])}" class="hl" style="fill:var(--accent)" opacity=".85" stroke="none"/>`;
  }
  return svg(fill + (hidden ? HIDDEN : '') + OUTLINE);
}

const solidFill = `<polygon points="${P(F.front)}" fill="currentColor" opacity=".35" stroke="none"/>
  <polygon points="${P(F.top)}" fill="currentColor" opacity=".6" stroke="none"/>
  <polygon points="${P(F.right)}" fill="currentColor" opacity=".15" stroke="none"/>`;

export const ICONS = {
  'view-iso': cube('iso', { hidden: false }),
  'view-front': cube('front'),
  'view-back': cube('back'),
  'view-left': cube('left'),
  'view-right': cube('right'),
  'view-top': cube('top'),
  'view-bottom': cube('bottom'),

  fit: svg('<path d="M3 7V3H7M13 3H17V7M17 13V17H13M7 17H3V13"/><rect x="7" y="7" width="6" height="6" rx="1"/>'),
  persp: svg('<path d="M6 5H14L18 16H2Z"/><path d="M10 5V16M4.3 10.5H15.7" opacity=".6"/>'),
  ortho: svg('<rect x="3" y="4" width="14" height="12" rx="1"/><path d="M10 4V16M3 10H17" opacity=".6"/>'),

  'disp-shaded-edges': svg(solidFill + OUTLINE),
  'disp-shaded': svg(`<polygon points="${P(F.front)}" fill="currentColor" opacity=".55" stroke="none"/>
    <polygon points="${P(F.top)}" fill="currentColor" opacity=".85" stroke="none"/>
    <polygon points="${P(F.right)}" fill="currentColor" opacity=".3" stroke="none"/>`),
  'disp-wire': svg(HIDDEN.replace('opacity=".55"', 'opacity=".9"') + OUTLINE),
  'disp-xray': svg(`<polygon points="${P(F.front)}" fill="currentColor" opacity=".15" stroke="none"/>` + HIDDEN.replace('opacity=".55"', 'opacity=".9" stroke-dasharray="none"') + OUTLINE.replace('<polygon', '<polygon opacity=".7"')),
  section: svg(`<polygon points="3,11 7,7 17,7 13,11" style="fill:var(--danger)" opacity=".75" stroke="none"/>
    <path d="M3 11V17H13V11M13 17L17 13V7" /><path d="M3 11L7 7H17L13 11Z" style="stroke:var(--danger)"/>
    <path d="M7 7V3H17V7M3 11V7L7 3" stroke-dasharray="1.6 1.6" opacity=".5" stroke-width="1.2"/>`),

  navigate: svg('<path d="M5 3L15 10.5L10.5 11.5L13.5 17L11.5 18L8.5 12.5L5 15.5Z" fill="currentColor" fill-opacity=".15"/>'),
  distance: svg('<path d="M3 5V15M17 5V15M5 10H15M5 10L7.5 7.5M5 10L7.5 12.5M15 10L12.5 7.5M15 10L12.5 12.5"/>'),
  faces: svg('<path d="M3 16H17M3 16L13 4"/><path d="M9 16A6 6 0 0 0 7.2 11.2" style="stroke:var(--accent2)"/>'),
  circle: svg('<circle cx="10" cy="10" r="6.5"/><path d="M4 16L16 4" /><circle cx="10" cy="10" r="1" fill="currentColor"/>'),
  info: svg('<circle cx="10" cy="10" r="7.5"/><path d="M10 9V14.5"/><circle cx="10" cy="6" r=".6" fill="currentColor"/>'),

  open: svg('<path d="M2.5 5.5V15.5H17.5V7.5H9.5L7.5 5.5Z"/><path d="M10 9.5V13.5M8 11.5H12"/>'),
  help: svg('<circle cx="10" cy="10" r="7.5"/><path d="M7.8 7.8A2.3 2.3 0 1 1 10 10.5V11.5"/><circle cx="10" cy="14.3" r=".6" fill="currentColor"/>'),
  eye: svg('<path d="M2 10S5 4.5 10 4.5 18 10 18 10 15 15.5 10 15.5 2 10 2 10Z"/><circle cx="10" cy="10" r="2.5"/>'),
  'eye-off': svg('<path d="M2 10S5 4.5 10 4.5 18 10 18 10 15 15.5 10 15.5 2 10 2 10Z" opacity=".45"/><path d="M3 17L17 3"/>'),
  chevron: svg('<path d="M8 5L13 10L8 15"/>'),
  close: svg('<path d="M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5"/>'),
  flip: svg('<path d="M7 3V17M7 3L4 6M7 3L10 6M13 17V3M13 17L10 14M13 17L16 14"/>'),
  trash: svg('<path d="M4 6H16M8 6V4H12V6M5.5 6L6.5 17H13.5L14.5 6"/>'),
};

export const TYPE_ICON = { 'Abstand': 'distance', 'Fläche/Winkel': 'faces', 'Kreis': 'circle', 'Info': 'info' };

// Alle [data-icon]-Elemente befüllen
export function applyIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const ic = ICONS[el.dataset.icon];
    if (ic) el.innerHTML = ic + (el.dataset.label ? `<span>${el.dataset.label}</span>` : '');
  });
}
