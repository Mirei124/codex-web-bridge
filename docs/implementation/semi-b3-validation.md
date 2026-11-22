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
