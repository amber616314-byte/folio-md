# Folio Theme Package Specification (`folio-theme/v1`)

Folio supports **AI-friendly, zero-code, declarative theme packages** that anyone (or any AI Agent like ChatGPT, Claude, Gemini, or Codex) can generate and install by simply **dragging and dropping** the file onto the Folio window.

---

## Two Supported Formats

### 1. Single-File Theme (`.folio-theme` or `.folio-theme.json`)
Best for instant generation by any chat AI or coding agent. Contains a single UTF-8 JSON manifest with colors, optional syntax highlighting, corner radius, and built-in **texture or animated dynamic backgrounds** (no external assets required).

### 2. Asset Bundle Theme (`.folio-theme.zip`)
Best for rich themes with custom **static wallpapers, animated GIF/WebP backgrounds, or looping muted video backgrounds**.

```text
kyoto-rain.folio-theme.zip
├── theme.json            # Required: same folio-theme/v1 JSON manifest
└── assets/               # Optional: local images or looping video
    ├── bg.webp           # Supported: .png, .jpg, .jpeg, .webp, .gif, .svg
    └── rain-loop.mp4     # Supported: .mp4, .webm (muted autoplay loop)
```

---

## JSON Manifest Schema (`folio-theme/v1`)

A machine-readable [JSON Schema (Draft 2020-12)](./folio-theme.schema.json) is provided for editors, AI-generated packages and CI. The `$schema` value in a Folio manifest is the format marker `folio-theme/v1`, not a URL. In VS Code, associate the schema manually with `*.folio-theme.json` and your bundle's `theme.json` using `json.schemas` (for example, in workspace settings):

```json
{
  "json.schemas": [
    {
      "fileMatch": ["*.folio-theme.json", "**/theme.json"],
      "url": "https://raw.githubusercontent.com/amber616314-byte/folio-md/main/docs/folio-theme.schema.json"
    }
  ]
}
```

Use this association in a dedicated theme-development workspace, so unrelated `theme.json` files are not affected. Save a single-file theme as `.folio-theme.json` for editor JSON support; Folio also accepts `.folio-theme`.

The schema defines canonical authoring input and catches typos, wrong types, unknown fields and out-of-range values. The existing runtime normalizes some noncanonical input (for example, it clamps numeric values and derives missing IDs), so a legacy theme may still import even if it does not pass the strict authoring schema. Archive validation, SVG contents, and readability still require runtime checks. Run `npm run test:theme-schema` to validate the documented examples and starter themes.

### Minimal Valid Example (5 fields only!)
If you only provide `name`, `mode`, and 3 core colors (`bgCanvas`, `textPrimary`, `accent`), Folio automatically derives all secondary colors (sidebar, elevated cards, borders, code blocks, hover states, muted text) harmoniously using `color-mix()`.

```json
{
  "$schema": "folio-theme/v1",
  "id": "matcha-paper",
  "name": "Matcha Paper",
  "nameZh": "抹茶和纸",
  "mode": "light",
  "colors": {
    "bgCanvas": "#F3F6F0",
    "textPrimary": "#243026",
    "accent": "#3E7A52"
  }
}
```

### Full Featured Example (with Syntax Colors + Dynamic Background)

```json
{
  "$schema": "folio-theme/v1",
  "id": "midnight-aurora",
  "name": "Midnight Aurora",
  "nameZh": "极夜极光",
  "author": "Your Name / AI",
  "description": "Deep ink reading surface with slow ambient northern lights.",
  "mode": "dark",
  "radius": "soft",
  "colors": {
    "bgCanvas": "#11161C",
    "bgSidebar": "#0D1217",
    "bgElevated": "#182028",
    "bgCodeBlock": "#0F151B",
    "textHeading": "#EEF4FA",
    "textPrimary": "#D6E0EA",
    "textSecondary": "#8FA1B5",
    "textMuted": "#5E7185",
    "accent": "#5EEAD4",
    "border": "#22303D",
    "codeInlineBg": "#1B2632",
    "codeInlineText": "#7DD3FC"
  },
  "syntax": {
    "keyword": "#C084FC",
    "string": "#6EE7B7",
    "comment": "#64748B",
    "number": "#FBBF24",
    "function": "#60A5FA",
    "type": "#F472B6"
  },
  "background": {
    "type": "aurora",
    "colors": ["#14B8A6", "#6366F1", "#EC4899"],
    "opacity": 0.24,
    "veilOpacity": 0.84,
    "speed": 0.9
  }
}
```

### Bundled Wallpaper / Video Background Example (`theme.json` inside `.folio-theme.zip`)

```json
{
  "$schema": "folio-theme/v1",
  "id": "ghibli-window",
  "name": "Forest Window",
  "nameZh": "林间书窗",
  "mode": "light",
  "colors": {
    "bgCanvas": "#F6F3EB",
    "textPrimary": "#2B2D28",
    "accent": "#4F7A52"
  },
  "background": {
    "type": "image",
    "asset": "assets/bg.webp",
    "opacity": 0.32,
    "blur": 4,
    "veilOpacity": 0.86
  }
}
```

---

## Field Reference

| Field | Required | Description |
|---|---|---|
| `id` | Optional | Unique slug (`a-z`, `0-9`, `-`, `_`). Auto-generated from `name` if omitted. |
| `name` | **Yes** | Display name (English / default, max 40 chars). |
| `nameZh` | Optional | Chinese display name shown in `zh-CN` UI (max 40 chars). |
| `author` | Optional | Theme author (max 60 chars). |
| `description` | Optional | Theme description (max 200 chars). |
| `mode` | **Yes** | `"light"` or `"dark"`. Guides shadows, code contrast, and default derived tones. |
| `radius` | Optional | `"sharp"` (`4px`), `"soft"` (`8px`, default), or `"rounded"` (`12px`). |
| `colors.bgCanvas` | **Yes** | Primary paper/canvas background color (hex / rgb / rgba / hsl). |
| `colors.textPrimary` | **Yes** | Main body ink color. |
| `colors.accent` | **Yes** | Brand/highlight accent color. |
| `colors.*` | Optional | `bgSidebar`, `bgElevated`, `bgCodeBlock`, `textHeading`, `textSecondary`, `textMuted`, `border`, `codeInlineBg`, `codeInlineText`. |
| `syntax.*` | Optional | `keyword`, `string`, `comment`, `number`, `function`, `type`. |
| `background.type` | Optional | `"none"`, `"grain"`, `"dots"`, `"grid"`, `"aurora"`, `"gradient-mesh"`, `"rain"`, `"snow"`, `"fireflies"`, `"stars"`, `"leaves"`, `"image"`, `"video"`. |
| `background.asset` | If `image`/`video` (optional for particles) | Forward-slash relative path inside `.folio-theme.zip` (e.g. `"assets/bg.webp"`). Image backgrounds may also use an inline base64 `data:image/*` URI (up to 4 MiB); video must be a bundled `.mp4` or `.webm` file. Can also layer a static backdrop beneath `"leaves"` / particle types. |
| `background.position` | Optional | Anchor for image/video/backdrop: `"center"`, `"top"`, `"bottom"`, `"top-left"`, `"top-right"`, `"bottom-left"`, `"bottom-right"`. |
| `background.colors` | Optional | Up to 4 safe CSS colors used by `aurora`, `gradient-mesh`, or particle presets. |
| `background.opacity` | Optional | Background layer opacity from `0.04` to `1.0`. Defaults to `0.32` for images and video or `0.28` for other backgrounds. |
| `background.blur` | Optional | Optional blur in px (`0` to `24`) for image/video layers. |
| `background.veilOpacity` | Optional | Opacity of the paper layer behind the text, from `0.2` to `0.98`. Defaults to `0.86` for images and video or `0.9` for other backgrounds. Higher values hide more of the background. |
| `background.speed` | Optional | Animation speed multiplier (`0.3` to `2.0`, default `1.0`). |

---

## Security & Performance Rules

1. **Zero JavaScript execution**: Folio never executes scripts from theme packages.
2. **Strict CSS color validation**: Every color token is validated against an allowlist (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, `rgb(...)`, `rgba(...)`, `hsl(...)`, `hsla(...)`). Invalid values or CSS injection attempts (`url(...)`, `;`, `{}`) are rejected.
3. **ZIP sandbox**: `.folio-theme.zip` bundles are extracted strictly inside `userData/themes/<id>/` with path-traversal protection, file extension allowlist (`.json`, `.txt`, `.md`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg`, `.mp4`, `.webm`), and a `25 MiB` total uncompressed size cap, `20 MiB` per-entry cap and at most 64 entries.
4. **Power friendly**: Animated backgrounds automatically pause when the Folio window is hidden or minimized, and honor `prefers-reduced-motion`.
