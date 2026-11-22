# B2 primary unified dock validation

Scope: B2a `5eef438` resident send/steer intents and B2b primary ordinary conversation/workspace docking. Remote B3, navigation width/native geometry B4, refresh persistence and group panes remain outside this checkpoint. Root alone maintains the master checklist and gives independent acceptance.

## Source and lifecycle boundaries

`PrimaryConversationPane` projects the immutable primary instance/conversation and its fixed Agent. Each pane has its own binding read and existing settings client; visible panes refresh their bindings after returning from configuration. Quick source drafts and edit revisions remain resident; the B2a client owns send/steer pending proof across tab destruction. A late acknowledgement cannot clear later typing. The side navigation retains original pending/released records even after the final tab closes.

`PrimaryDock` uses FlexLayout 0.11.2 for one or two horizontal groups. Its memory-only registry maps short UUID panel IDs to explicit conversation IDs and kinds. There is no layout persistence, path/configuration serialization or backend change. Closing tabs is presentation only. Empty groups collapse through library behavior; an entirely empty workspace has an explicit notice and only explicit navigation/open recreates the requested tab. Model callbacks distinguish user selection from programmatic opening/title updates to avoid route loops.

Workspace panes reuse independent `WorkspaceClient` read lanes and its existing gate. Every gate confirms the original primary instance/epoch before and after IO. Hiding an ordinary tab preserves directory/preview; source loss stops reads. Activity actions also use the original source gate. Presentation context closes hidden settings portals independently of the library's memoized hidden content. Browser remains on its exclusive route, with existing 246px/native bounds and cover protocol unchanged.

## Regression evidence

- B2a eight related files: 45 tests passed; root independently ran pane11 + registry4. Direct ACK uses the existing submit/steer transaction contract; readback still requires original intent evidence and keeps redacted/not-found results unknown.
- Final B2b model3 + production UI3 passed. Coverage includes two distinct Agent bindings/drafts, send in flight across close/reopen, later draft retention, both bindings reloaded after configuration, title updates preserving route/closed tabs, empty workspace and explicit reopen, split → single → split, and same-ID source-cache isolation.
- Browser/navigation/Claude/central-pane four files: 33 passed before the final additional title/empty test. Existing browser hide-ACK lifecycle tests remain intact.
- Web typecheck exit 0 after the final production fixes. Final full-Web result: 95 files / 493 tests passed, exit 0. This run preceded the final landmark/flex micro-fixes; those changes then passed UI3 + Workbench16, message exchange9 + trace5 + settings integration2, final semantic-group UI3, and Web typecheck, all exit 0.

The first full run had 489 pass/3 fail: Browser fixture lacked a real instance identity; a Back assertion selected a hidden resident input before history committed; a Claude assertion assumed the old always-visible activity sidebar. Fixtures/assertions now match the explicit source/visible-pane/activity-entry contracts. A separate new empty-state regression found a real product bug (an empty library tabset still occupies the JSON row); the view now checks actual tab children and keeps the test unchanged.

An earlier Quick test stalled in nwsapi selector optimization for the initial oversized hex panel DOM ID. A debugger stack from the isolated worker identified the regex path. Short registry-assigned UUID panel IDs fixed it; Quick8 and the original first-send/draft assertions pass. No navigation or unknown-state assertion was relaxed. Temporary debug code was removed. jsdom receives a viewport only for `.primary-dock`; real sizing, drag, clipping and native occlusion are not claimed by those tests.

## Isolated HTTP acceptance fixture

Private directory: `/tmp/cwb-worker-b2`. Dashboard `http://127.0.0.1:19021`; private password file `dashboard-password` (contents never recorded). Primary19020 is real RuntimeService/SQLite/HTTP with controlled engine callbacks, separate Alpha/Beta Agents and bindings, and dedicated real Git directories. It uses no vendor/user credentials. `ids.json`, `metrics.mjs`, `requests.jsonl`, `faults.jsonl` retain reproducible identities and request evidence. Root owns a separate browser session and `/tmp/cwb-root-b2-*` evidence.

19022 is a loopback fault proxy to the unchanged primary. Creating `drop-next-execution-ack` drops one successful executions response only, never replays the request; `faults.jsonl` records the upstream202. Root independently verified close-all/reopen preserves the original unknown send and blocks duplicate submission, editing a newer draft remains possible, and one explicit original snapshot query restores sending without clearing that newer draft.

Root's current baseline is five executions: two original running plus three queued (two explicit root UI sends, one ACK-loss send), cancel0. Root verified actual mouse split, independent two-pane drafts, file preview → conversation → file retention, split collapse, same source URL, title updates, real Git commit/diff and hidden settings portal teardown. Final CSS/narrow/contrast review passed independently. Root explicitly authorized normal completion and cleanup after the final artifact.

## Fresh production artifact

`/tmp/cwb-worker-b2/ui-checkpoint` was built from final production sources with private production environment/provenance checks. Notices/provenance validation passed: 666 source inputs, 35 assets, 25 original dependency declarations; Semi ui/icons/foundation 2.105.0 MIT. The Dashboard was restarted with these assets; the original Server instance and fault proxy stayed running. New password uses the same private file path.

Final artifact provenance SHA256: `f6d06b8e285e86fd3708349ad417cab99bda5fb8b4f5d91adef35bfe7be2f192`.

## Root final independent UI acceptance

Root verified both themes, actual mouse split and collapse, file-directory/preview retention, true history/commit/diff, title updates without URL changes, close-all/explicit reopen with drafts retained, both visible panes accepting independent input, and the ACK-loss flow described above. At 1280×633 both Send buttons ended at622.75. At360, split content remained720 within a310-wide workspace scroller; scrolling410 reached the right Send, with document width360. Single-pane two-theme Send bounds were bottom729.75<740 and right348<360. Empty workspace was visibly explained.

Two panes now have distinct message-region and composer-form accessible names using the conversation title/ID; textbox labels remain “消息”. Stable light/dark split axe checks had zero violations. History selected-button checks had zero violations/incomplete in both themes. The workspace button group gained explicit role=group, with a final regression. Semi closed settings popover trigger aria-controls (aria-haspopup=dialog) is a known incomplete: root manually expanded it, confirmed the referenced target exists, and verified Escape closes it; no library-wide workaround was added.

Two additional empty layout-only conversations tested a real project row and unbound-Agent warning together. No execution or existing binding was changed. Actual1280 and360 composer bounds remained622.75<633 and729.75<740/right348/document360. Screenshots `project-layout1280.png`, `binding-warning1280.png`, `binding-warning360.png` were viewed by the implementation agent; root also viewed the narrow warning case.

## Cleanup

Root authorized cleanup after acceptance. All five controlled executions were completed normally before shutdown, with cancel0 and exactly five original executions POSTs. Only this batch’s verified Dashboard/proxy/Server PIDs were stopped;19020–19022 were confirmed closed. The first strict shutdown attempt reported the proxy still alive because its upstream SSE outlived the closed Dashboard. Closing the completed primary before waiting for the proxy resolved the dependency; the final cleanup exited 0 with process/port evidence. Temporary `dashboard-password` and `primary-token` were deleted; the implementation browser session was closed. Evidence remains in `/tmp/cwb-worker-b2/{final-metrics.json,cleanup-evidence.json,requests.jsonl,faults.jsonl}` alongside screenshots and build provenance. Earlier fixture environments were untouched.

OS native physical occlusion is not tested by this batch and remains pending. No B3/B4 implementation was started.
