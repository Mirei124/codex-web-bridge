# B3 remote unified workspace validation

B3a is the source/client foundation; B3b shared dock integration and B3c real HTTP acceptance follow. The master checklist is root-owned. No B4/native geometry, group product changes, layout persistence, backend API or credential transport is added.

## B3a ownership and asynchronous boundaries

`DeviceSourceScopes` captures a real primary instance/observed primary epoch, host/worker identity, explicit connect generation, and a separate epoch for observed remote phase/runtime transitions. It does not claim to detect reconnects without any state signal. Unknown primary identity cannot create a writable scope. Management availability preserves the existing failed-primary/service-online recovery path; ordinary writes require writable-ready state. Passing an explicitly read-only scope cannot downgrade a normal mutation.

`DevicesClient` checks ownership before lane waits, at dispatch and before applying results. Mutation state/journal updates and refresh/profile/binding reads are fenced; snapshot outer routing and any inner wire instance identity must agree. Inventory/inspection/connect also keep their original owner tickets. Busy projections reset on source changes; operation tokens prevent old cleanup from touching newer work. A dispatched stale ACK or HTTP rejection remains unknown, while an explicit pre-dispatch failure is distinguished. No request is automatically replayed.

`RemoteConversationPanes` reuses B2 ConversationPaneClient and owner-scoped Quick draft revisions. It requires explicit primary ownership in get(), preserving old send/steer proof and later typing across close, worker reconnect, or primary replacement with identical worker IDs. Quick and execution-preferences caches include that owner. Resident connection synchronization replaces the old pane-cleanup disconnect; hidden chooser callbacks still clear. Global archives identify the original device and primary instance; unknown old-source records are not rebuilt away.

The raw DevicesPage child initializes its client from the actual desktop identity before inventory/inspection effects. Same-ready primary replacement explicitly rereads inventory. No production default owner/connected worker was introduced. Old standalone test fixtures now declare their real primary and connected-worker identities; incomplete envelope fixtures gained the worker runtime identity. Engine-import unknown recovery explicitly simulates a real connected state before readback instead of bypassing the connection gate.

## B3a checks and limitations

- Initial source/client/scope: 15 tests passed; root independently reran them.
- Resident panes4 + source-boundaries11 passed independently; settings sources3 including owner-isolated candidate/unknown proof also passed independently.
- Related first fixture migration run: 25 files /92 tests, seven failures. They identified missing runtime identities, undeclared second worker, absent primary owner, and a simulated import reconnect which had left the actual shared state unknown. They were fixed in the fixtures; original CAS/import/revision/unknown assertions remain.
- Second related run: 95 passed/one import-reconnect fixture failure, subsequently corrected by explicit observed reconnection.
- Full Web foundation run: 98 files, 513 passed/one failed. The new inner-worker snapshot regression caught a real helper-wiring omission in DevicesClient.refresh: the helper was imported, but the old outer-only inline check remained. It was replaced with the shared validator; the assertion was retained.
- After that production fix, nine related files /53 tests passed, including adjacent source/read/pane/Quick/settings/DevicesPage/recovery-management regressions. The full run above is not reported as fully green. B3b will receive another final complete Web run.
- Current typecheck passes; final checkpoint hooks and any last targeted checks are recorded in the worker TODO. No real UI/HTTP fixture acceptance is claimed by the foundation tests.

B3b will reuse the accepted B2 model/view and explicit source pane factories. B3c will provide a fresh primary/two-worker real HTTP fixture with at least two ordinary conversations per worker, matching conversation/Agent IDs across workers, distinct files/history/configuration, controlled execution adapters and one-shot ACK loss. Fixture SSH management is labelled simulated. Root performs independent review and real browser acceptance before cleanup.

## B3b production integration checkpoint (root final UI acceptance pending)

The shared dock extraction is commit `a0de945`. Remote ordinary conversations now use that same FlexLayout model/view and two-group policy. `RemoteConversationDock` keeps a separate in-memory model for primary owner/host/worker; observed connection epochs fence IO without rebuilding its draft/proof owner. Explicit navigation carries a nonce, so same-ID reopening works while polling/title updates cannot reopen closed tabs. The hidden outer region explicitly collapses. Group-specific presentation and unrelated management forms keep their existing branch.

`RemoteConversationPane` projects the fixed conversation's Agent, engine, binding, settings, draft and messages. Each active pane independently queues its own binding read rather than relying on DevicesClient.refresh, which may decline a duplicate concurrent refresh. Returning from configuration or reconnecting rechecks the binding. `RemoteWorkspacePane` has its own WorkspaceClient/read lane; ordinary tab visibility does not stop and discard previews, while source/cwd/epoch changes invalidate reads. Files, Git, history and activity remain reachable from each conversation.

`RemoteExecutionActions` owns original cancel/reconcile/respond UUIDs outside panes. Dispatch and readback retain their immutable source; token checks prevent late original replies, including pre-dispatch errors, from clearing a newer check. Unknown operations remain visible in global archives after closing tabs. Read-only reconciliation matches the broker operation's original UUID/action/execution target; accepted/rejected operation receipts release only this operation lock, never invent execution recovery. Recovery-only management retains stop/reconcile; approval responses still require writable scope and can be explicitly rejected in recovery mode. The shared ActivityPanel has no separate approval-disabled prop; this is a visible rejection, not permission to dispatch.

Directory selection captures the original source scope, conversation and nonce. A newer picker, hidden pane or hidden workspace cancels an undispatched chooser. Late callbacks cannot apply to the new intent. `changeDirectory` supplies the expected request UUID/action to the shared mutation gate. No automatic retry or source-authority downgrade is added. Old remote-conversation-layout feature rules had no remaining consumers and were removed; no native browser geometry changed.

Checks before this checkpoint:

- Complete Web: 101 files /523 tests, exit0. This run includes the new directory intent regressions and excludes the subsequently added recovery-only Activity UI test.
- Final targeted: remote dock3 + navigation5 + action archive1 =9 tests, exit0; fresh Web typecheck exit0. Root independently reran those nine successfully.
- Remote action3 tests cover late success and late pre-dispatch rejection during a newer original-receipt check, plus approval execution-target verification without replay. Root independently passed them.
- Earlier integration run had 29 pass/one obsolete sidebar-entry assertion. The test now opens the actual Files dock entry and verifies only the visible source was read, instead of expecting the removed sidebar toggle. One new dock test initially selected a hidden resident textbox; it now queries the visible textbox. No scope/unknown assertion was weakened.
- Self-review found recovery-only management accidentally gated by ordinary writable availability; the gate now uses management availability, and the new actual Activity cancellation regression preserves zero ordinary sends.

Fresh isolated fixture: Dashboard19033, primary19030, WorkerA19031, WorkerB19032, fault proxy19034 under `/tmp/cwb-worker-b3`. Real RuntimeService/SQLite/HTTP routing; two worker ordinary conversations and matching Agent/conversation IDs across devices. Engines and SSH management are controlled fixtures, not real providers or SSH hosts. Each worker's original cwd has a distinct nested evidence file and real Git history. Private passwords/tokens are not copied into repository docs. Read-only `metrics.mjs`, IDs/targets and request logs remain available for root acceptance. No cleanup or final B3 acceptance is claimed yet.

The first Dashboard launch preceded connection-file creation and was restarted after readiness. Correcting the ACK proxy's route matcher required only its restart: SIGTERM left its upstream SSE alive, so the verified fixture proxy received ordinary SIGINT and the replacement now destroys upstream requests when responses close. The three Server instances/tasks were preserved. An unauthenticated health readiness probe was unsuitable; authenticated fixture metrics subsequently returned HTTP200. These fixture issues are not product changes.
