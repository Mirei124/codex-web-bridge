import type { NativeSessionEngine } from "@cwb/runtime-core";
import codex from "./assets/codex.svg";
import claude from "./assets/claude.svg";

export function NativeEngineIcon({ engine }: { engine: NativeSessionEngine }) {
  return <img src={engine === "codex" ? codex : claude} alt="" className="size-full object-contain" />;
}
