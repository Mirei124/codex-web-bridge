import { NativeEngineIcon } from "./engine-icon";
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
  sourceLabel,
  offline,
  disabled,
}: {
  entry: NativeSessionDirectoryEntry;
  onOpen(entry: NativeSessionDirectoryEntry): void;
  selected?: boolean;
  sourceLabel?: string;
  offline?: boolean;
  disabled?: boolean;
}) {
  const title = nativeTitle(entry);
  return (
    <NavigationRow
      data-navigation-row="native-conversation"
      disabled={disabled}
      aria-label={title}
      aria-current={selected ? "page" : undefined}
      icon={
        <ItemMedia>
          <NativeEngineIcon engine={entry.engine} />
        </ItemMedia>
      }
      primary={title}
      secondary={[engineName(entry.engine), sourceLabel, offline ? "离线" : undefined, entry.cwd]
        .filter(Boolean)
        .join(" · ")}
      onClick={() => onOpen(entry)}
    />
  );
}
