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

## UI02 Prompt Input presentation (2026-12-21)

The Radix [Prompt Input example](https://ui.shadcn.com/docs/ai-elements/radix/prompt-input)
uses the shadcn/ui Input Group directly. The local `ui/input-group.tsx` adapts
InputGroup, InputGroupTextarea, InputGroupAddon (block-end), and InputGroupText from
the [New York registry source](https://ui.shadcn.com/r/styles/new-york/input-group.json)
(`ui/input-group.tsx` inside that registry entry, downloaded 2026-12-21).
The version is identified by the SHA-256 of the retrieved source:
`6da6459f05d525c8ea765ee666aa51560c7f320309a7bf538ef804c1f01837f8`.
The registry snapshot SHA-256 is
`3bae888339430238002654651bd3eedaf69570254bcd7dbaaf6628db219984d0`.
The adaptation reuses the existing Textarea, follows the local design tokens,
retains vertical resizing and existing footer order, and omits unused input and
button variants and the addon's automatic input focus. CWB retains its own form
submission, draft, attachment and reference behavior.

## UI04 Attachment presentation (2026-12-21)

The [Prompt Input example](https://ui.shadcn.com/docs/ai-elements/radix/prompt-input)
uses the [shadcn/ui Attachment](https://ui.shadcn.com/docs/components/radix/attachment).
The local draft attachment presentation adapts the
[New York v4 registry entry](https://ui.shadcn.com/r/styles/new-york-v4/attachment.json)
retrieved on 2026-12-21. The SHA-256 of `registry/new-york-v4/ui/attachment.tsx` is
`243feb168430d01288586d2460822e7789ffde8ebf2d0c436fa73c59c3d764e5`.
The registry snapshot SHA-256 is
`f956407828a239269d4a23503045f4b300aeeb84c7ff7eb076c07f5d75c9b0b0`.
The adaptation keeps CWB's list semantics, preview sources, ordering, removal
and upload retries. It uses the existing controls and theme. The MIT license
below applies to both Input Group and Attachment.

[shadcn/ui MIT license](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md)

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
