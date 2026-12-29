import { CodeXml, Terminal } from "lucide-react";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { NavigationRow } from "../../navigation/row";
import { ItemMedia } from "../../components/ui/item";
import { engineName } from "../engine-label";
import { projectFilterKey, type NavigationFilters } from "../../navigation/filters";

export function nativeTitle(entry: NativeSessionDirectoryEntry) {
  return entry.title || `${engineName(entry.engine)} 原生会话 · ${entry.nativeId.slice(0, 8)}`;
}

export function filterNativeEntries(entries: readonly NativeSessionDirectoryEntry[], filters: NavigationFilters) {
  const search = filters.search.trim().toLocaleLowerCase();
  return entries.filter(
    (entry) =>
      !filters.agentIds.length &&
      (!filters.projectIds.length || filters.projectIds.includes(projectFilterKey(entry.projectId ?? undefined))) &&
      (!search ||
        [nativeTitle(entry), entry.cwd, engineName(entry.engine)].some((term) =>
          term.toLocaleLowerCase().includes(search),
        )),
  );
}

export function NativeNavigationRow({
  entry,
  onOpen,
  selected,
}: {
  entry: NativeSessionDirectoryEntry;
  onOpen(entry: NativeSessionDirectoryEntry): void;
  selected?: boolean;
}) {
  const title = nativeTitle(entry);
  return (
    <NavigationRow
      data-navigation-row="native-conversation"
      aria-label={title}
      aria-current={selected ? "page" : undefined}
      icon={<ItemMedia>{entry.engine === "codex" ? <Terminal aria-hidden /> : <CodeXml aria-hidden />}</ItemMedia>}
      primary={title}
      secondary={`${engineName(entry.engine)} · 原生 · ${entry.cwd}`}
      onClick={() => onOpen(entry)}
    />
  );
}

export function NativeNavigationGroups({
  entries,
  onOpen,
  selected,
}: {
  entries: readonly NativeSessionDirectoryEntry[];
  onOpen(entry: NativeSessionDirectoryEntry): void;
  selected?(entry: NativeSessionDirectoryEntry): boolean;
}) {
  return (
    <>
      {(["codex", "claude"] as const).map((engine) => {
        const sessions = entries.filter((entry) => entry.engine === engine);
        return sessions.length ? (
          <section key={engine} aria-label={`${engineName(engine)} 原生会话`}>
            <h3>{engineName(engine)} · 原生会话</h3>
            {sessions.map((entry) => (
              <NativeNavigationRow key={entry.id} entry={entry} onOpen={onOpen} selected={selected?.(entry)} />
            ))}
          </section>
        ) : null;
      })}
    </>
  );
}
