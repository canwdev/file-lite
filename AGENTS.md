---
description: 
alwaysApply: true
---

# File Lite

## Overview

A lightweight web file manager with a Go backend implementation. `README.md` is the project's main document.

## Language

Write new documents and code comments in English.

Translate into Chinese only after every other part of the task is done, so the English text is stable first. The scope is the root `README.md` and the first-level files in `docs/` (`docs/*.md`). Do not translate nested directories such as `docs/design/`. Chinese translations live in `docs/zh-CN/`, including the Chinese copy of the root README (`docs/zh-CN/README.md`). English stays at the original path.

## Frontend architecture

- Stack: Vite + Vue 3 + TypeScript
- Package manager: bun
- Development/build steps: see `frontend/README.md`
- Core interaction: WebUI-based file manager: `frontend/src/views/FileManager`
- Opening specific file types with apps: `frontend/src/views/Apps`

  Folder layout of `views/Apps` — keep it in three parts:

  - The root holds the shell only: the catalog and lifecycle modules (`apps.ts`, `registry.ts`, `apps-store.ts`, `app-launch.ts`, `use-file-lite-menu.ts`) and the window components (`AppsEntry`, `AppSdkProvider`, `AppEscToClose`). No app body goes there.
  - One PascalCase folder per app, even when it is a single component (`TextEditor/TextEditor.vue`), so a private module has an obvious home next to the app that owns it.
  - Code shared by more than one app goes to `media/` for the player stack (components, subtitle, screenshot, sibling-file lookup) or `plugins/` for the plugin host and icon. A shared module never sits loose at the root.
- API definitions: `frontend/src/api`
- Pure SCSS UI framework: `@canwdev/vgo-ui` — use native HTML where possible; `element-plus` is used in a few places
- Icons: `unplugin-icons` with the `@iconify-json/mdi` set. Prefer the directly imported component (`<i-mdi-folder />`) whenever the name is a literal — it is compiled in and needs nothing else. `MdiIcon` (and a context menu's `icon:` field) takes a *name* that is resolved at runtime through `mdiIconRegistry` in `frontend/src/utils/icons.ts`, and an unregistered name silently falls back to a question-mark file icon instead of failing the build. **Every new name handed to `MdiIcon` or to a menu `icon:` must be registered**: import `~icons/mdi/<name>` and add the entry to that registry.
- `@vueuse/core` for persistence and common hooks such as `useStorage`, `useDebounceFn`, etc.
- UI copy goes through `$t`: messages live under the single-level `file_lite_i18n` namespace in `frontend/src/i18n/locales/<locale>/index.json`. en-US is the base language and every other locale falls back to it for keys it has not translated yet; locale files are loaded on demand (`loadLocaleMessages`), so a new locale is one JSON file plus an entry in `localeOptions`. Templates use the injected `$t`; scripts get the same function from `@/i18n` through unplugin-auto-import. The interface language is stored in `file_lite_settings_store`. Add new non-technical copy by editing that file directly, and **reuse an existing entry whenever it already says the same thing** instead of adding a second key. **Only en-US and zh-CN are maintained by default**: when adding or changing copy, keep those two in sync and leave every other supported locale (zh-TW, ja-JP, ru-RU) untouched unless the user explicitly asks for it to be translated; untranslated keys fall back to English. Technical strings stay as literals: thrown errors, messages in `hooks/` and `api/`, `useShortcut`'s `description`, key names, and pure format strings. Trailing ellipses are concatenated at the call site (`ELLIPSIS`) instead of living in the catalog
- The project-wide version is defined in `frontend/src/enum/version.ts`; the `const Version` in `config.go` must be updated to keep in sync

### Style contract

Components only write layout (flex / grid / positioning / sizing); visual expression always comes from vgo-ui primitives and tokens. **Before creating any new button / panel / list class, check the "Style Overview" page of the vgo-ui docs** (`vgo-ui/docs/src/views/docs/styles.md`) — it is the single vocabulary.

- Buttons: `.vgo-button` + `--primary` / `--danger` / `--text` / `--overlay` / `--overlay-light`, orthogonal with `--icon` / `--round` / `--sm` / `--lg`; the selected state uses `.is-active`.
- Panels: `.vgo-panel` (card), `--flat` (toolbar / header / footer), `--overlay` and `--overlay-light` (floating over images/videos; pick by the brightness of the underlying media — neither flips with the theme). There is no fifth variant.
- List rows: `.vgo-list-item` + `.is-active` / `.is-disabled`. Also `.vgo-empty`, `.vgo-badge`, `.vgo-progress`.
- Spacing / font size / icons / control height / z-index / duration always use `--vgo-space-*`, `--vgo-font-*`, `--vgo-icon-*`, `--vgo-control-*`, `--vgo-z-*`, `--vgo-duration-*`.

Banned: literal colors, literal `border-radius`, custom `box-shadow`, `backdrop-filter`, gradient backgrounds, `var(--el-*)`, `var(--vgo-x, #hex)` fallbacks, non-scoped `<style>`.

`bun run lint` runs `scripts/check-styles.mjs` to enforce the rules above; any violation fails. Two exemption mechanisms:

- Immersive / 3D / lyric-orchestration "atmosphere layers" are exempt per file; the list lives in the script's `FULLY_EXEMPT`.
- Exempt a single line or declaration by writing `// vgo-allow: reason` above it; the reason must be clear.

Note that the theme-layer selector is `body.vgo-theme-default .vgo-x` (specificity 0,2,1), which a flat single scoped class cannot beat. To override a themed property (typically `--flat`'s `border: 0`), nest one more parent selector.

### E2E tests

`e2e/` is a separate Playwright sub-project that drives the built app in a real browser (see `e2e/README.md`).

- **Do not add or run E2E tests unless the user asks.** A small change — copy, styling, a menu entry, a debug fixture — is verified by reading the code and running `bun run lint` / `bun run type-check`, plus the Go tests next to whatever backend code it touches. The suite rebuilds the frontend, embeds it and starts a server, so it costs about a minute for a one-line change.
- When the user does ask for tests, or the change is large enough that reading it is not enough (dialogs, task lifecycle, upload/download flows), add the case to `e2e/` and run **only the affected spec** first (`cd e2e && node scripts/run-tests.mjs tests/0x-....spec.ts`). Run the whole suite only when asked.
- Keep the suite worth its cost: test the user-visible contract (the clipboard, the files on disk, the dialogs on screen), not the implementation. The three bugs it did find were only visible in a browser.
- Screenshots come from the tests (`e2e/screenshots/`) and are what the docs embed; when a test is removed, its screenshot goes too, and the docs reference is dropped with them.
- `expect.poll` fails immediately when its callback throws instead of retrying, so waiting for an asynchronous result must read through a non-throwing helper (`readTextIfExists` in `e2e/tests/helpers.ts`).
- Things that cannot be driven from a browser (file-operations primitives, task state machine, HTTP handlers) belong in Go tests next to the code.

## Changelog

`CHANGELOG.md` lives at the repository root and is **minimal**: only record changes users can perceive, one item per thing.

- Newest version first. Add the item under the latest version heading.
- Groups appear only as needed, with no empty headings: `### UI` / `### Features` / `### Fixes` / `### Engineering`. `Engineering` only holds things that affect the development workflow (guardrails, build, lint); purely internal refactors are not recorded.
- Use one sentence to say what change the user sees; do not list which files or class names changed — that is git log's job.
- When a change is specific to the frontend or the backend, say which side (frontend / backend).
- Start every list item with a short bold summary label, then a colon, then the one-sentence description. Example: `- **Icons**: ...`, `- **Fix**: ...`, `- **UI**: ...`. Keep labels short and consistent.
- The version number must match in two places and be changed together at release: `frontend/src/enum/version.ts` and `const Version` in `backend-go/config/config.go`.

## Git

Never add a `Co-authored-by` trailer to a commit message, The commit is the repository author's alone.

## Go backend architecture

The `backend-go` folder is the backend implementation;

- Stack: Echo
- Development/build steps: see `backend-go/README.md`
- Config file loading: `backend-go/config`
- Auth: JWT, short-lived tickets, cookies, IP rate limiting — `backend-go/middlewares`
- Core routes: `backend-go/routes/files.go`
