https://github.com/user-attachments/assets/562fb90f-17a2-400f-8406-01e130229f8c

# Folio

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

> Quiet reading, focused writing.

**Folio** is a local-first Markdown app for Windows and macOS. Read, edit, and present local files offline without an account. Checking for updates and loading remote content require a network connection.

[**Download the latest release**](https://github.com/amber616314-byte/folio-md/releases/latest) · [Choose a package](#download-and-install) · [v1.6.1 release notes](./docs/releases/v1.6.1.md)

<p align="center">
  <img src="./docs/screenshots/en/hero-light.png" alt="Folio Editorial Reading Mode" width="100%" />
</p>

## Preview Gallery

These screenshots predate v1.4.0. The gear in the upper-right corner now opens Settings.

| Charcoal theme and typography | Adaptive tables up to `1340px` wide |
| :---: | :---: |
| ![Dark Theme and Appearance Settings](./docs/screenshots/en/dark-appearance.png) | ![Smart Adaptive Wide Table](./docs/screenshots/en/smart-table.png) |
| **WYSIWYG Visual Editor (`Visual \| Source`)** | **Real-Time Side-by-Side Split Preview** |
| ![WYSIWYG Visual Editor](./docs/screenshots/en/visual-editor.png) | ![Real-Time Split Preview](./docs/screenshots/en/split-preview.png) |

<p align="center">
  <img src="./docs/screenshots/en/math-mermaid.png" alt="Offline KaTeX Math and Mermaid Diagram Rendering" width="88%" />
  <br />
  <sub>Offline KaTeX math equations, syntax highlighting, and interactive Mermaid diagrams with full-screen zoom.</sub>
</p>

## Reading and editing

- **Read** offers four paper-inspired themes (*Warm Ivory*, *Charcoal*, *Warm Paper*, *Deep Ink*) with adjustable font size and reading width.
- **Split** shows Markdown source alongside a live preview with synchronized scrolling.
- **Edit** lets you edit tables and task lists visually or switch to Markdown source from the toolbar. Choose the default under **Settings → General → Default Editor Mode**.
- **Tables** can expand up to `1340px` at the *Normal* reading width. Folio checks for horizontal overflow and cells taller than three lines. Tables expand automatically only when every table in the document needs the extra room and the window has space. Hover over a table to adjust its width individually.
- **Offline rendering** includes syntax highlighting, KaTeX math, zoomable Mermaid diagrams, GitHub callouts, footnotes, and local images. Folio bundles Source Serif 4, Figtree, and JetBrains Mono.

### Present a Markdown document

Select **Slides** at the top. On the unedited welcome page, Folio opens a four-slide example. On your own documents, entering Slides affects only the active tab and leaves your Markdown intact.

![Folio with slide thumbnails, Markdown source and a live 16:9 preview](./docs/screenshots/en/slides.png)

- **Automatic pagination** starts a slide at each top-level H1 or H2. Folio measures the layout and continues long sections between paragraphs or list items. This affects the presentation and its PDF only. Your Markdown stays unchanged. Select a thumbnail to jump to the corresponding source text.
- **Manual breaks** use `---` on its own line. When present, these boundaries take priority. Headings stay together if they fit and oversized slides can continue onto extra pages. Separators in YAML frontmatter, code, math and quotes stay inside their blocks.
- **Design** with Light, Dark, Business or Academic. Leave the layout on Auto or pick Cover, Body, Columns or Image and text. Use `<!-- folio:column -->` on its own line to start the second column. Folio saves explicit theme and layout choices as HTML comments in your `.md` file.
- **Present** starts from the current slide. Press `F5` to start at the beginning. Use arrows, Space or Page Up / Page Down to navigate and `Esc` to return to editing.
- **Export PDF** produces one 16:9 landscape page per slide. Local images, tables, highlighted code, KaTeX and Mermaid are supported. Folio reduces the font size to fit and flags slides that still overflow or contain missing images or broken diagrams. Resolve these warnings before exporting. Save remote images locally. Switch to Read for a regular document PDF.

### Settings

Click the **gear** in the upper-right corner or press `Ctrl+,`.

- **Typography** lets you choose a built-in pairing, follow the system font, or select a font installed on Windows. Folio remembers your choice between sessions.
- **General → Language** switches between English and 简体中文. Folio uses the system language on first launch.
- **Appearance** includes four starter themes. Import a `.folio-theme` JSON file or `.folio-theme.zip` bundle, or drop it into the window. To customize colors, textures, animations, or local image and video backgrounds, see the [theme package specification](./docs/THEME-SPEC.md) and [JSON Schema](./docs/folio-theme.schema.json).

### Workspace and export

- If another app changes a file while you edit, choose **Save Draft As…** to keep both copies. Session restore also remembers the slide position for saved documents.

- Drop a document or folder into Folio to open it. Folio watches the active document for changes on disk. On startup it restores up to 15 saved tabs and their reading positions, skipping missing files.
- Use the sidebar to browse files, jump to headings, or search Markdown and TXT files across a folder. Search supports UTF-8, GBK, and GB18030. Select a result to jump to the matching passage or source line.
- In a large folder, choose **Search filenames in all folders** to find files inside folders you haven’t expanded. Results include relative paths.
- Open the **Command Palette** with `Ctrl+Shift+P` to switch documents, change themes, or run commands.
- Pin a code block, table, equation, diagram, callout, or selection to **Desktop Reference**. Adjust the floating window’s opacity, collapse it to a strip, or use **Source** to return from a read-only snapshot to a saved document.
- Paste, drop, or choose an image while editing. Folio saves the image beside the document under `assets/<document-name>/` and inserts a relative Markdown link. Move the `assets` folder with the document to keep those links working.
- **Export** offers PDF, standalone HTML, and PNG. PNG preserves typography, colors, and static wallpaper at up to 2× resolution (1,520 px wide). Keep Folio in the foreground on Windows. PNG clips content after 16,000 CSS px of height, so use PDF for longer documents.

## Download and install

Starting with v1.5.0, [GitHub Releases](https://github.com/amber616314-byte/folio-md/releases) offers two Windows editions with the same React interface. Choose the Electron installer for in-app updates. Tauri 2 prompts you to download updates from the release page.

| Platform and edition | Package |
| --- | --- |
| Windows x64 · Electron | `Folio-Setup-<version>.exe` includes an English and Simplified Chinese installer, a choice of destination, and optional Markdown and text file associations. |
| Windows x64 · Electron portable | Run `Folio-Portable-<version>.exe` or extract `Folio-<version>-win-x64.zip` and open `Folio.exe`. |
| Windows x64 · Tauri | Run `Folio-Tauri-Setup-<version>-x64.exe`. |
| Windows x64 · Tauri portable | Extract the entire `Folio-Tauri-<version>-x64.zip` archive and run `folio-tauri.exe`. |
| macOS on Apple silicon · Electron | Open `Folio-<version>-arm64.dmg` and drag Folio to Applications. |
| macOS on Intel · Electron | Use `Folio-<version>-x64.dmg`. |

Both Tauri packages require the Microsoft Edge WebView2 Runtime. Electron and Tauri open the same Markdown files and store preferences, themes, and pinned excerpts separately. If both are running, only one can register the global `Alt+Shift+P` shortcut.

Skip the source archives and `.blockmap` update files. The application packages are unsigned, so Windows SmartScreen or macOS Gatekeeper may show a warning. Verify the repository and compare the SHA-256 digest when provided. See the [Windows upgrade checklist](./docs/UPGRADE-TEST.md) for the installed Electron edition.

## Keyboard shortcuts

On macOS, use `Command` for `Ctrl` and `Option` for `Alt`.

| Shortcut | Action |
| --- | --- |
| `Ctrl+O` / `Ctrl+Shift+O` | Open a file / folder |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save As |
| `Ctrl+N` / `Ctrl+W` | New tab / Close active tab |
| `Ctrl+E` | Cycle through Read, Split, and Edit. Return to Read from Slides |
| `Ctrl+Enter` | Insert a slide after the current one |
| `F5` / `Shift+F5` | Present from the beginning / current slide |
| `Home` / `End` / `Esc` | Jump to first / last slide or leave the show |
| `Ctrl+Shift+F` | Toggle Focus Mode |
| `Ctrl+\` | Toggle the sidebar or the source pane in Slides |
| `Ctrl+F` | Find in the document |
| `Ctrl+Shift+P` | Open the Command Palette |
| `Ctrl+K` | Open the Command Palette when focus is outside an editor or input |
| `Ctrl+,` | Open settings |
| `Alt+Shift+P` | Show or hide Desktop Reference |
| `Ctrl++` / `Ctrl+-` | Increase / decrease font size |

## Development

Use **Node.js 22.12+**. From the repository root, run `npm ci` to install the locked dependencies. Run `npm test` for the [theme schema tests](./scripts/test-theme-schema.cjs) (`npm run test:theme-schema`), TypeScript checks (`npm run typecheck`), Vite build (`npm run build:web`), and [Electron regression suite](./scripts/test-regression.mjs).

### Electron

Run `npm start` to build the frontend and launch Folio. For live development, run `npm run dev:web` in one terminal and launch Electron from a second terminal with `npm run dev:electron` on Windows or `FOLIO_DEV=1 npx electron .` on macOS.

| Command | Output under `release/` |
| --- | --- |
| `npm run pack:win` | Unpacked Windows app at `win-unpacked/Folio.exe` |
| `npm run dist:setup` | Windows NSIS installer |
| `npm run dist:win` | Portable EXE and ZIP |
| `npm run dist:win-all` | All three Windows packages |
| `npm run dist:mac` | Apple silicon and Intel DMGs, built on macOS |

### Tauri 2 for Windows x64

Install stable Rust with the MSVC toolchain, Visual Studio Build Tools with the **Desktop development with C++** workload, and the Microsoft Edge WebView2 Runtime. After `npm ci`, run the following commands from the repository root.

| Command | Purpose |
| --- | --- |
| `npm run dev:tauri` | Start Vite and the Tauri desktop window together |
| `npm run build:tauri` | Build the executable in `src-tauri/target/release/` and the NSIS installer in `src-tauri/target/release/bundle/nsis/` |

For portable use, keep `WebView2Loader.dll` alongside `folio-tauri.exe` if the build produces the DLL. The installer includes the required files automatically.

Run `cargo test --manifest-path src-tauri/Cargo.toml` to check the Rust modules separately.

### Releases

Push a `v<version>` tag matching `package.json` or run the [GitHub Actions release workflow](./.github/workflows/release.yml) on `main` with `publish` selected. After `npm test` on Windows and macOS, the Rust tests, and all builds pass, the workflow publishes Electron packages for both platforms, the Tauri installer and portable ZIP for Windows x64, and SHA-256 checksums. The [Windows upgrade smoke test](./.github/workflows/windows-upgrade-smoke.yml) checks installed Electron builds separately.

## Tech stack

- **Desktop and UI** — Electron or Tauri 2 with Rust, React 19, TypeScript, and Vite
- **Markdown** — `markdown-it`, `highlight.js`, KaTeX, Mermaid, and DOMPurify
- **Visual editing** — Tiptap, ProseMirror, and Turndown

## License

Released under the [MIT License](./LICENSE).
