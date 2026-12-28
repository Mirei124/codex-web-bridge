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
document. The former legacy card and divider aliases were removed in UI23 after their last consumers were migrated.
Menus and dialogs keep their host window's theme through the portal container.

## Save notifications (2026-12-27)

[The shared toaster](ui/sonner.tsx) follows the [shadcn/ui Radix Sonner pattern](https://ui.shadcn.com/docs/components/radix/sonner) (MIT) and uses the [Sonner package](https://github.com/emilkowalski/sonner) (MIT). The workbench supplies its current light or dark theme and shared tokens.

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
R1 did not replace any existing workbench controls. UI23 removed the unused Radix Select and ScrollArea components and direct dependencies after production migrated to Native Select and shared scrolling layouts. The registry URLs above remain historical provenance.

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
submission, draft, attachment and reference behavior. UI54 removed the registry textarea
adaptation after production messages and first-send drafts moved to the shared
ProseMirror-backed ComposerEditor. The original source and hashes above remain
provenance for the surviving Input Group code.

The single-line layout uses InputGroupInput and the inline-end addon from the same
[Input Group pattern](https://ui.shadcn.com/docs/components/radix/input-group).
[PasswordInput](ui/password-input.tsx) pairs that layout with the installed
[Radix Password Toggle Field](https://www.radix-ui.com/primitives/docs/components/password-toggle-field)
(MIT) and resets visibility when focus leaves the form or window.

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

## UI05 Message presentation (2026-12-21)

The [Message example](https://ui.shadcn.com/docs/ai-elements/radix/message)
composes Message, Bubble and message actions. The [Tool example](https://ui.shadcn.com/docs/ai-elements/radix/tool)
uses Trace and [Code Block](https://ui.shadcn.com/docs/components/radix/code-block).
The following official registry sources were retrieved on 2026-12-21
and adapted under the shadcn/ui MIT license above. These hashes identify the
exact upstream source files in each registry entry.

| Source                                                                                                                               | SHA-256                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| [New York v4 Message](https://ui.shadcn.com/r/styles/new-york-v4/message.json), `registry/new-york-v4/ui/message.tsx`                | `64e9ae0f9d1e268b0ed7b738a53d374d273fe1e7e2dd7b35ad7417e50a9bbe6c` |
| [New York v4 Bubble](https://ui.shadcn.com/r/styles/new-york-v4/bubble.json), `registry/new-york-v4/ui/bubble.tsx`                   | `df1e461e33e835b7f69296939c2325e8cd76941b5ec69375d80d639793c5c4e2` |
| [New York v4 Context Menu](https://ui.shadcn.com/r/styles/new-york-v4/context-menu.json), `registry/new-york-v4/ui/context-menu.tsx` | `bcde5df1ed9887bb050f0badabfb5f79912eb53bdc883dbe6c003d05914d99a4` |
| [Radix Nova Trace](https://ui.shadcn.com/r/styles/radix-nova/trace.json), `registry/radix-nova/ui/trace.tsx`                         | `17f86b0e19fcfc7a8277061efa8c1af9b8f779436f60e1adb70c95f3e20b4468` |
| [Radix Nova Code Block](https://ui.shadcn.com/r/styles/radix-nova/code-block.json), `registry/radix-nova/ui/code-block.tsx`          | `24eb7eaf7af4a2fcc24b73e541a0ead1f7e2476346de571c8091b33bb55f06b7` |

The local Message and Bubble use the needed role alignment and muted
bubble structure, preserving shared reading width and current font preference.
The shared Context Menu reuses the installed Radix package, existing portal
container, and explicit Escape focus return. The Tool disclosure adapts the Trace
line/icon/title presentation while retaining the existing native details and
the same trace records. Code Block retains the safe Markdown parser, existing
clipboard strategies and theme. It renders plain source text without adding
the registry's optional syntax highlighting dependency or line-number
transforms. CWB keeps its existing messages, actions, reading position, and
engine runtime. The existing Attachment component also renders historical
images and references; the original upload/read and reference operations remain
unchanged.

## UI06 confirmation and questionnaire presentation (2026-12-21)

The [Radix Confirmation example](https://ui.shadcn.com/docs/ai-elements/radix/confirmation)
composes Item and explicit Button actions. The local Confirmation uses the same
bordered-content structure with native details, retaining CWB's request anchors
and execution response guards. The Radix Nova Questionnaire registry
(`https://ui.shadcn.com/r/styles/radix-nova/questionnaire.json`,
source SHA-256 `acab176cf33c468e511765472d9c847fa52eb9165daf37ae84721ae92408f721`)
was reviewed. Its own answer state and navigation are not imported because CWB
already handles the engine's actual question IDs, multiple answers, confidential
inputs and custom answers.

The shared controls adapt the official MIT shadcn/ui New York v4 registry
sources retrieved 2026-12-21 (source SHA-256):

- [Checkbox](https://ui.shadcn.com/r/styles/new-york-v4/checkbox.json) —
  `ba0ac64064e2d8fa7299d53e9e84b9a4772fef8dd4cf6170c56d3030a1d69941`
- [Native Select](https://ui.shadcn.com/r/styles/new-york-v4/native-select.json) —
  `4bdbce5575dce610fed747df4547a3d494713f4df8d28e09b3ccee62e4d72f93`
- [Item](https://ui.shadcn.com/r/styles/new-york-v4/item.json) —
  `9ade8136f010284b7ec0142f52606616dd4b23798012e75a9fc6aac1fb2d792e`

Checkbox uses the exact direct Radix Checkbox package instead of the aggregate
Radix package. Native Select keeps the platform selection UI and required form
semantics. The Item adaptation uses its default row layout and a real button
for a selectable multiline item. Local styling uses shared tokens and avoids
unused variants. The shadcn/ui MIT license above applies.

## UI07 Public trace presentation (2026-12-21)

The [Radix Nova Trace registry](https://ui.shadcn.com/r/styles/radix-nova/trace.json)
retrieved in UI05 supplies the trace line, title, description and disclosure
presentation. The local `ui/trace.tsx` adapts those primitives using the same
MIT source snapshot recorded above, with native details so the app retains its
existing lazy per-attempt retrieval. Existing Button, Input, PanelHeader,
IconButton and wrapped raw text presentation are reused. The time axis marker
is a local shared control with a separate interactive hit area and visible
time shape; its geometry, event sequence and observed versus engine durations
come from CWB's existing timing functions. No provider/runtime code or record
collection is imported, and no dependency or Button variant is added.

## UI08 Conversation entry (2026-12-21)

The first-message settings card and empty-session / welcome state adapt the
MIT shadcn/ui New York v4 registry sources retrieved on 2026-12-21:

- [Card](https://ui.shadcn.com/r/styles/new-york-v4/card.json), source SHA-256
  `ef8305b12c3112dab42a4708b41b1ebcc042fa5ab4c20f039da8d45b09ed5059`
- [Empty](https://ui.shadcn.com/r/styles/new-york-v4/empty.json), source SHA-256
  `54f529ccf72c18c4b5abd5586a7cf1f2a4c8d207aac366029d66ed095cb2965d`

The local components use the existing semantic tokens and only the necessary
registry parts. EmptyTitle supports the actual heading as a child. Shared Radix
Tabs retains its normal roving focus in the main document; the local detached
window path corrects Radix's global document lookup for navigation keys using
the owning tab list's document. The shared Select Trigger adds the approved
content size for a leading avatar and a shrinking value label, leaving its
normal size unchanged. This Select Trigger was later retired when the first-message flow moved to an Agent grid, and removed in UI23. No package or new runtime was added in UI08.

## UI09C Shared management forms (2026-12-22)

[Field](ui/field.tsx) follows the [shadcn/ui Field composition](https://ui.shadcn.com/docs/components/radix/field)
under the shadcn/ui MIT license cited above. It uses the existing Radix Slot
to preserve fieldsets and legends. The grid responds to the available panel
width, with descriptions and errors under their associated controls. Forms
reuse the existing Label, Input, Textarea, Native Select and Checkbox components.
Field values, validation and submission remain with the calling forms.

[Switch](ui/switch.tsx) adapts the default size of the MIT-licensed
[shadcn/ui New York v4 Switch](https://github.com/shadcn-ui/ui/blob/main/apps/v4/registry/new-york-v4/ui/switch.tsx)
with the direct MIT-licensed [Radix Switch](https://www.radix-ui.com/primitives/docs/components/switch)
dependency. It shares the workbench theme and exposes the switch role for
immediate settings. Options submitted with a form still use Checkbox.

## UI09D Shared status and source selection (2026-12-22)

[Status messages](ui/status.tsx) compose the existing Empty components and
distinguish connection notices, form errors and list read states.
[SourcePickerDialog](ui/source-picker.tsx) composes the existing Dialog,
ItemButton, Input, Label, FieldDescription and Button. It renders in the
invoking window and returns focus to the originating control. Callers own
the selected device, directory reads, authorization and response validation.
These compositions add no external component dependency.

## UI09E Inline details (2026-12-22)

[DetailSplit](ui/detail-split.tsx) adapts the existing workbench list and detail
layout using Tailwind container queries. DetailTableRegion preserves native
table semantics and gives keyboard users a named scrolling region. The
navigation hook uses the owning window's ResizeObserver and native scrolling
to reveal the current control. The plan list reuses the existing compact
ItemButton. This work introduces no external dependency.

## UI10 Navigation (2026-12-22)

[NavigationAction](ui/navigation-action.tsx) composes the existing IconButton
with the shared sidebar action colors. The rail supplies the expanded state,
accessible name and optional short caption. WindowScrollableDialog applies
viewport limits to the existing Dialog. DetachedScrollableDialog reuses its
visual classes with the browser's modal dialog so that focus and tab order
belong to the detached document. Quick navigation shares the same Input,
NativeSelect and ItemButton for device selection and grouped results. The
workbench owns shortcuts, focus restoration and device routing. No external
dependency was added.

## UI11 Workspace previews (2026-12-22)

[TextPreview](ui/text-preview.tsx) presents raw file contents and Git diffs
in a named, keyboard-scrollable preformatted region. It keeps whitespace
and uses plain text children. The existing message CodeBlock includes a
copy action and language header that do not belong in these previews.
Workspace rows reuse the compact ItemButton. The surrounding workbench
keeps FlexLayout responsible for tab selection, resizing and transfers.

## UI13 Agent management (2026-12-22)

[ManagementTabs](ui/management.tsx) reads the management container's layout
direction and passes it to Radix. Use the `navigation` variant on both
[TabsList and TabsTrigger](ui/tabs.tsx) so arrow keys follow the visible
orientation. Keep actions outside the tab list. Use the `destructive`
[menu item](ui/dropdown-menu.tsx) for archiving and the default item for
restoring. [AvatarDisplay](ui/avatar-preview.tsx) owns the small, default
and title sizes. AvatarPreview uses the large size. Agent-specific image
lookup and upload validation stay in the profile feature.
