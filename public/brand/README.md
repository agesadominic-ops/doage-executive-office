# DOAGE Executive Office brand assets

Logo direction: **Sovereign**. A classic serif D inside a double gilt frame, like an engraved seal: heritage, discretion and authority.

All lettering is converted to outlines, so the SVGs render the same everywhere with no font loading.

## Colours

| Token | Light surfaces | Dark surfaces |
| --- | --- | --- |
| Primary (navy) | `#0E1A2B` | background `#0E1A2B` |
| Accent (gold) | `#B08D4C` | `#C9A45E` |
| Ivory | page `#F7F4EC` | text `#F4EFE4` |
| Secondary text | `#3C4658` | `#B9BFCB` |

## Type

- Wordmark "DOAGE" and the D monogram: Cormorant Garamond SemiBold (600), tracking +0.16em
- "EXECUTIVE OFFICE": Montserrat Medium, wide tracking, set to the width of DOAGE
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
| `favicon.svg`, `favicon.ico`, `favicon-16/32/48.png` | Browser tab (single, heavier frame so it reads at 16 px) |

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
  themeColor: "#0E1A2B",
};
```

```json
// manifest icons
"icons": [
  { "src": "/brand/app-icon-192.png", "sizes": "192x192", "type": "image/png" },
  { "src": "/brand/app-icon-512.png", "sizes": "512x512", "type": "image/png" },
  { "src": "/brand/app-icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
],
"background_color": "#0E1A2B",
"theme_color": "#0E1A2B"
```

## Usage

- Keep clear space around the logo of at least the width of the gold frame line times four.
- Keep the frame gold and the D in navy or ivory, except in the one-colour marks.
- Minimum size: horizontal logo 120 px wide; mark 16 px.
