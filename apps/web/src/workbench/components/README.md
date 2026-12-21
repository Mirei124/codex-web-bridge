# UI component provenance

Button, Input, Textarea, Label and Badge were downloaded from the official shadcn/ui new-york registry on 2026-11-10:

- https://ui.shadcn.com/r/styles/new-york/button.json
- https://ui.shadcn.com/r/styles/new-york/input.json
- https://ui.shadcn.com/r/styles/new-york/textarea.json
- https://ui.shadcn.com/r/styles/new-york/label.json
- https://ui.shadcn.com/r/styles/new-york/badge.json

These are actual upstream component sources, adapted only for the local utility import path and repository formatting. Source: https://github.com/shadcn-ui/ui (MIT). The registry is represented by apps/web/components.json for future additions. Tailwind is imported by the shared workbench stylesheet used by Electron and Dashboard; the reference Demo retains its own stylesheet.

Design tokens and Tailwind 4 mappings live in [tokens.css](../tokens.css).
Electron and Dashboard share the Claude + palette on the root of every workbench
document. Legacy card and divider names are aliases of the semantic tokens.
Menus and dialogs keep their host window's theme through the portal container.

## R1 additions (2026-11-21)

Dialog, Tabs, Select, Tooltip, DropdownMenu and ScrollArea were retrieved from the same
official MIT-licensed new-york registry:

- https://ui.shadcn.com/r/styles/new-york/dialog.json
- https://ui.shadcn.com/r/styles/new-york/tabs.json
- https://ui.shadcn.com/r/styles/new-york/select.json
- https://ui.shadcn.com/r/styles/new-york/tooltip.json
- https://ui.shadcn.com/r/styles/new-york/dropdown-menu.json
- https://ui.shadcn.com/r/styles/new-york/scroll-area.json

They retain the registry's Radix primitives, forwardRef APIs and `cn` composition used
by Button. Local adaptations: utility import paths, formatting, explicit Tailwind 4
`var(...)` values and border colors, a keyboard-focusable ScrollArea viewport, an
active-tab outline in forced colors mode, and small decorative inline SVG symbols in
`ui/primitive-icons.tsx` instead of adding an icon dependency. The optional animation
plugin utilities are omitted rather than adding an unapproved runtime dependency.
Only the six corresponding Radix packages were added, with exact direct versions and
lockfile integrity hashes. These primitives are available for later feature migrations;
R1 does not replace any existing workbench controls.
