# Canvas Themes and Visual Design Spec

Approved custom themes and styling guidelines for agent-generated React canvases (`.canvas.tsx`). Agents may pick any of these five palettes (defaulting to **Tron Grid** when no preference is given) or include a top-right theme switcher persisted via canvas state.

## Craft and Layout Rules

- **Flat and minimal:** No `linear-gradient`, no `radial-gradient`, no `box-shadow`, and no decorative emojis (use text labels, flat badges, or clean SVG).
- **Visual hierarchy over uniformity:** Mix open sections (headings + prose/tables directly on the page background) with selective bordered cards. Avoid wrapping every section in identical card chrome.
- **Restrained color:** Most surfaces and text stay neutral; use `primary` and `secondary` accents deliberately. No rainbow coloring.
- **Self-contained polarity:** Always style the root wrapper (`minHeight: "100vh"`, `background: theme.bg`, `color: theme.ink`, `fontFamily: theme.fontFamily`) and inner controls directly from the active `ThemeSpec` so light themes render cleanly inside dark hosts and vice versa.
- **Theme switcher (optional):** A compact pill strip at the top right backed by `useCanvasState("themeId", DEFAULT_THEME_ID)` lets the user flip palettes live.

## Palette Overview

| Theme | ID | Mode | Font | Radius | Page bg | Surface / Alt | Canvas bg | Grid stroke | Primary | Secondary |
|---|---|---|---|---|---|---|---|---|---|---|
| **Miami Daylight** | `miami-daylight` | light | sans | `8px` | `#FFF9F5` | `#FFFFFF` / `#FFF4EE` | `#F0FBFB` | `#D4EFEF` | `#00B4B4` | `#FF4D8D` |
| **Pastel Terminal** | `pastel-terminal` | dark | mono | `6px` | `#1B1B29` | `#242436` / `#2A2A40` | `#171724` | `#2B2B42` | `#8CE6D4` | `#D2A8FF` |
| **Pastel Lab** | `pastel-lab` | light | mono | `6px` | `#F6F4EF` | `#FFFFFF` / `#F0EDE6` | `#FAF9F5` | `#E5E0D5` | `#2F9E8F` | `#8B68D6` |
| **Tron Grid** *(default)* | `tron-grid` | dark | mono | `2px` | `#060A12` | `#0B1220` / `#0F192B` | `#04080F` | `#12263D` | `#00E5FF` | `#FF7A00` |
| **Cyber Blueprint** | `cyber-blueprint` | dark | mono | `3px` | `#0B1A2E` | `#11243E` / `#162D4C` | `#0A1728` | `#1B3B63` | `#7CE0F9` | `#F4D35E` |

## Ready-to-Use TypeScript Definitions

Drop directly into `@homelab/canvas-sdk` or a canvas template:

```ts
export type ThemeId =
  | "miami-daylight"
  | "pastel-terminal"
  | "pastel-lab"
  | "tron-grid"
  | "cyber-blueprint";

export type TonePalette = {
  solid: string;
  soft: string;
  text: string;
  border: string;
};

export type ThemeSpec = {
  id: ThemeId;
  name: string;
  mode: "light" | "dark";
  fontFamily: string;
  radius: number;
  bg: string;
  surface: string;
  surfaceAlt: string;
  canvasBg: string;
  grid: string;
  border: string;
  borderAccent: string;
  ink: string;
  inkMuted: string;
  primary: string;
  primarySoft: string;
  primaryText: string;
  secondary: string;
  secondarySoft: string;
  secondaryText: string;
  buttonText: string;
  pass: TonePalette;
  blocker: TonePalette;
  major: TonePalette;
  minor: TonePalette;
  nit: TonePalette;
};

export const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
export const MONO =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

export const DEFAULT_THEME_ID: ThemeId = "tron-grid";

export const THEMES: ThemeSpec[] = [
  {
    id: "miami-daylight",
    name: "Miami Daylight",
    mode: "light",
    fontFamily: SANS,
    radius: 8,
    bg: "#FFF9F5",
    surface: "#FFFFFF",
    surfaceAlt: "#FFF4EE",
    canvasBg: "#F0FBFB",
    grid: "#D4EFEF",
    border: "#E8D7DF",
    borderAccent: "#B5E8E5",
    ink: "#162033",
    inkMuted: "#51607A",
    primary: "#00B4B4",
    primarySoft: "#E4F9F9",
    primaryText: "#007F85",
    secondary: "#FF4D8D",
    secondarySoft: "#FFE8F1",
    secondaryText: "#D62D6C",
    buttonText: "#FFFFFF",
    pass: {
      solid: "#00A896",
      soft: "#E4F9F5",
      text: "#006D65",
      border: "#A5E3DA",
    },
    blocker: {
      solid: "#FF4D8D",
      soft: "#FFE8F1",
      text: "#B81D58",
      border: "#F3B0C9",
    },
    major: {
      solid: "#E07A2B",
      soft: "#FFF0E3",
      text: "#A34F10",
      border: "#F0C39E",
    },
    minor: {
      solid: "#00B4B4",
      soft: "#E4F9F9",
      text: "#007F85",
      border: "#ADE3E3",
    },
    nit: {
      solid: "#7A859C",
      soft: "#F4EFF2",
      text: "#51607A",
      border: "#DCD0D7",
    },
  },
  {
    id: "pastel-terminal",
    name: "Pastel Terminal",
    mode: "dark",
    fontFamily: MONO,
    radius: 6,
    bg: "#1B1B29",
    surface: "#242436",
    surfaceAlt: "#2A2A40",
    canvasBg: "#171724",
    grid: "#2B2B42",
    border: "#363652",
    borderAccent: "#56567A",
    ink: "#E4E8FA",
    inkMuted: "#9BA3C7",
    primary: "#8CE6D4",
    primarySoft: "#223A3B",
    primaryText: "#8CE6D4",
    secondary: "#D2A8FF",
    secondarySoft: "#35294A",
    secondaryText: "#D2A8FF",
    buttonText: "#161622",
    pass: {
      solid: "#8CE6D4",
      soft: "#1F3938",
      text: "#8CE6D4",
      border: "#325F5D",
    },
    blocker: {
      solid: "#FF6B9D",
      soft: "#3D1E31",
      text: "#FFA3C2",
      border: "#743559",
    },
    major: {
      solid: "#F4B06A",
      soft: "#3D2D1E",
      text: "#FFD09E",
      border: "#6E5132",
    },
    minor: {
      solid: "#8CE6D4",
      soft: "#223A3B",
      text: "#8CE6D4",
      border: "#356160",
    },
    nit: {
      solid: "#8B93B8",
      soft: "#2A2A40",
      text: "#B6BDD9",
      border: "#464668",
    },
  },
  {
    id: "pastel-lab",
    name: "Pastel Lab",
    mode: "light",
    fontFamily: MONO,
    radius: 6,
    bg: "#F6F4EF",
    surface: "#FFFFFF",
    surfaceAlt: "#F0EDE6",
    canvasBg: "#FAF9F5",
    grid: "#E5E0D5",
    border: "#DDD7CA",
    borderAccent: "#BBD9D2",
    ink: "#262834",
    inkMuted: "#62667A",
    primary: "#2F9E8F",
    primarySoft: "#E4F4F1",
    primaryText: "#217469",
    secondary: "#8B68D6",
    secondarySoft: "#EFEAFD",
    secondaryText: "#6643B3",
    buttonText: "#FFFFFF",
    pass: {
      solid: "#2F9E8F",
      soft: "#E4F4F1",
      text: "#1B685E",
      border: "#A7D9D0",
    },
    blocker: {
      solid: "#D62D6C",
      soft: "#FCE8F0",
      text: "#A31D50",
      border: "#EBB4C8",
    },
    major: {
      solid: "#D4761A",
      soft: "#FDF1E3",
      text: "#9C540F",
      border: "#E8C39C",
    },
    minor: {
      solid: "#2F9E8F",
      soft: "#E4F4F1",
      text: "#217469",
      border: "#B5DDD6",
    },
    nit: {
      solid: "#7B8098",
      soft: "#ECEAE3",
      text: "#565B70",
      border: "#D4CFC4",
    },
  },
  {
    id: "tron-grid",
    name: "Tron Grid",
    mode: "dark",
    fontFamily: MONO,
    radius: 2,
    bg: "#060A12",
    surface: "#0B1220",
    surfaceAlt: "#0F192B",
    canvasBg: "#04080F",
    grid: "#12263D",
    border: "#183654",
    borderAccent: "#00D8FF",
    ink: "#DCF6FF",
    inkMuted: "#6FA1BA",
    primary: "#00E5FF",
    primarySoft: "#0A2A38",
    primaryText: "#00E5FF",
    secondary: "#FF7A00",
    secondarySoft: "#331C08",
    secondaryText: "#FF9B3D",
    buttonText: "#04080F",
    pass: {
      solid: "#00E5A0",
      soft: "#072B24",
      text: "#4CF5C2",
      border: "#125C4B",
    },
    blocker: {
      solid: "#FF3B6B",
      soft: "#330D1B",
      text: "#FF7A9B",
      border: "#6E1C38",
    },
    major: {
      solid: "#FF7A00",
      soft: "#331C08",
      text: "#FFA64D",
      border: "#6B3A0E",
    },
    minor: {
      solid: "#00E5FF",
      soft: "#0A2A38",
      text: "#00E5FF",
      border: "#145773",
    },
    nit: {
      solid: "#5C85A3",
      soft: "#0F192B",
      text: "#8EB4CF",
      border: "#1F3F5E",
    },
  },
  {
    id: "cyber-blueprint",
    name: "Cyber Blueprint",
    mode: "dark",
    fontFamily: MONO,
    radius: 3,
    bg: "#0B1A2E",
    surface: "#11243E",
    surfaceAlt: "#162D4C",
    canvasBg: "#0A1728",
    grid: "#1B3B63",
    border: "#234978",
    borderAccent: "#6FD6FF",
    ink: "#E8F4FF",
    inkMuted: "#8BB1D6",
    primary: "#7CE0F9",
    primarySoft: "#163854",
    primaryText: "#7CE0F9",
    secondary: "#F4D35E",
    secondarySoft: "#3B3418",
    secondaryText: "#F4D35E",
    buttonText: "#0A1728",
    pass: {
      solid: "#4CE0A8",
      soft: "#123837",
      text: "#72F0BE",
      border: "#23645C",
    },
    blocker: {
      solid: "#FF5C8A",
      soft: "#3B1B30",
      text: "#FF94B2",
      border: "#733052",
    },
    major: {
      solid: "#F4A259",
      soft: "#3B2B1C",
      text: "#FFC185",
      border: "#70502E",
    },
    minor: {
      solid: "#7CE0F9",
      soft: "#163854",
      text: "#7CE0F9",
      border: "#2B6491",
    },
    nit: {
      solid: "#6C91B8",
      soft: "#162D4C",
      text: "#A5C4E4",
      border: "#2A5282",
    },
  },
];
```

## Semantic Tone Mapping

Use the 5 per-theme `TonePalette` objects (`pass`, `blocker`, `major`, `minor`, `nit`) for status callouts, table row accents (`borderLeft: 3px solid tone.solid`), and pill badges (`background: tone.soft`, `color: tone.text`, `border: 1px solid tone.border`):

- `pass` -> success / healthy / passing
- `blocker` -> critical / fail / error
- `major` -> warning / high-priority
- `minor` -> info / primary notice
- `nit` -> muted / low-priority / neutral

## Theme switcher snippet

```tsx
const [themeId, setThemeId] = useCanvasState<ThemeId>("themeId", DEFAULT_THEME_ID);
const theme = THEMES.find((t) => t.id === themeId) ?? THEMES.find((t) => t.id === DEFAULT_THEME_ID)!;

// Top-right pill strip
<div style={{ display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
  {THEMES.map((t) => {
    const active = t.id === theme.id;
    return (
      <button
        key={t.id}
        onClick={() => setThemeId(t.id)}
        style={{
          background: active ? theme.primarySoft : theme.surface,
          color: active ? theme.primaryText : theme.inkMuted,
          border: `1px solid ${active ? theme.primary : theme.border}`,
          borderRadius: theme.radius,
          fontFamily: theme.fontFamily,
          fontSize: 11,
          padding: "4px 10px",
          cursor: "pointer",
        }}
      >
        {t.name}
      </button>
    );
  })}
</div>
```

The `THEMES` / `ThemeSpec` / `TonePalette` definitions above are paste-in (flat file, no helper module); keep them in the canvas file and drop only the tones you do not use.
