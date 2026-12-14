# UI files — rendered evidence is the only evidence

Aplica cuando el cambio toca `.tsx`, `.jsx`, `.vue`, `.svelte`, `.css`, `.scss`, `.sass`, `.less`
o un archivo `*.styles.{ts,js}`.

This file renders pixels. Reading the JSX tells you nothing about what a user sees.

## Before writing

Read the project's existing design tokens first — Tailwind config, theme file, CSS
variables — and extend them. Never introduce a one-off hex colour or a magic spacing
value.

## Before reporting the change as done

The change is NOT done until it has been SEEN:

1. Render it in a real browser — the `playwright` or `chrome-devtools` MCP server
   (both are configured in `opencode.jsonc`). Start the dev server the project
   already declares (`pnpm dev`, `pnpm exec expo start`) and point the MCP at its URL.
2. Screenshot it.
3. Judge the rendered result, never the source.
4. Check both themes and the real breakpoints (360, 390, 768, 1024, 1280, 1440 px).

A passing unit test does not close this. Tests assert behaviour; they say nothing
about layout, contrast, overflow, or whether the component is visible at all.

If the change genuinely cannot be rendered here (backend-only build, no dev server,
the user said stop), say so explicitly in one line and stop. Do not claim it is done.
