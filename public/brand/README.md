# DOAGE Executive Office brand assets

Logo direction: **Ascent**. A geometric D with a brass upward chevron in its counter: the office that moves the executive from coordinating to directing.

All lettering is converted to outlines, so the SVGs render the same everywhere with no font loading.

## Colours

| Token | Light surfaces | Dark surfaces |
| --- | --- | --- |
| Primary (emerald) | `#0F3B32` | background `#0C2A24` |
| Accent (brass) | `#BF9445` | `#D2A957` |
| Ivory | page `#F5F7F5` | text `#F1EFE8` |
| Secondary text | `#4A5B55` | `#A9BBB4` |

## Type

- Wordmark "DOAGE": Montserrat SemiBold (650), tracking +0.12em
- "EXECUTIVE OFFICE": Montserrat Regular, wide tracking, set to the width of DOAGE
- Fonts are Google Fonts, SIL Open Font License

## Files

| File | Use |
| --- | --- |
| `doage-logo-horizontal-on-light.svg/.png` | Main logo on light backgrounds (header, documents) |
| `doage-logo-horizontal-on-dark.svg/.png` | Main logo on dark backgrounds |
| `doage-logo-stacked-on-light.svg/.png`, `...-on-dark` | Square spaces: sign-in screen, splash, social |
| `doage-mark-on-light.svg/.png`, `...-on-dark` | Icon alone, transparent background |
| `doage-mark-mono-black.svg`, `doage-mark-mono-white.svg` | One-colour use: stamps, embossing, watermarks |
| `app-icon.svg`, `app-icon-192.png`, `app-icon-512.png` | PWA icon (rounded) |
| `app-icon-maskable.svg`, `app-icon-maskable-192.png`, `app-icon-maskable-512.png` | PWA maskable icon (full bleed, mark inside safe zone) |
| `apple-touch-icon.png` | iOS home screen, 180 px |
| `favicon.svg`, `favicon.ico`, `favicon-16/32/48.png` | Browser tab |

PNGs of the logos are exported at 2x.

## Next.js wiring

```ts
// app/layout.tsx
export const metadata = {
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon.ico", sizes: "any" },
    ],
    apple: "/brand/apple-touch-icon.png",
  },
  themeColor: "#0C2A24",
};
```

```json
// manifest icons
"icons": [
  { "src": "/brand/app-icon-192.png", "sizes": "192x192", "type": "image/png" },
  { "src": "/brand/app-icon-512.png", "sizes": "512x512", "type": "image/png" },
  { "src": "/brand/app-icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
],
"background_color": "#0C2A24",
"theme_color": "#0C2A24"
```

## Usage

- Keep clear space around the logo of at least the height of the chevron.
- Do not recolour the chevron except in the one-colour marks.
- Minimum size: horizontal logo 120 px wide; mark 16 px.
