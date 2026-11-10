# UI component provenance

Button, Input, Textarea, Label and Badge were downloaded from the official shadcn/ui new-york registry on 2026-11-10:

- https://ui.shadcn.com/r/styles/new-york/button.json
- https://ui.shadcn.com/r/styles/new-york/input.json
- https://ui.shadcn.com/r/styles/new-york/textarea.json
- https://ui.shadcn.com/r/styles/new-york/label.json
- https://ui.shadcn.com/r/styles/new-york/badge.json

These are actual upstream component sources, adapted only for the local utility import path and repository formatting. Source: https://github.com/shadcn-ui/ui (MIT). The registry is represented by apps/web/components.json for future additions. Tailwind is imported only by the desktop entry; the existing Bridge/Demo entries do not import its reset/theme.

Design tokens: paper #ffffff, navigation #f6f7f8, ink #282a30, muted #646872, action #354f85, divider #e3e5e9; a corresponding dark palette follows the same hierarchy. System UI/CJK typography supports the desktop environment without remote fonts. Three columns encode Agent/conversation identity, conversation work and pending decisions rather than decorative dashboard cards.
