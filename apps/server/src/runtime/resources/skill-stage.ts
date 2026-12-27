import { lstatSync, mkdirSync, opendirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { NativeSkill, ResourceVersion } from "@cwb/runtime-core";
import { ensurePrivateDirectory, readMarkdown } from "../markdown-files.js";
import { record, resourceId, ResourceError } from "./mcp-definition.js";
import { readSkillSource } from "./skill-source.js";
import type { SkillDefinition } from "./skill-store.js";
interface Entry extends ResourceVersion {
  contentHash: string;
  nativeName: string;
}
interface Manifest {
  version: 1;
  executionId: string;
  entries: Entry[];
}
export function exceedsSkillStageLimits(bytes: number, entries: number) {
  return bytes > 64 * 1024 * 1024 || entries > 5000;
}

function exactDirectory(path: string, expected: readonly string[]): void {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Invalid generated directory");
  const remaining = new Set(expected),
    handle = opendirSync(path);
  try {
    let entry;
    while ((entry = handle.readSync()))
      if (!remaining.delete(entry.name)) throw new Error("Unexpected generated entry");
  } finally {
    handle.closeSync();
  }
  if (remaining.size) throw new Error("Missing generated entry");
}
/** Synchronous bounded preparation under the core Agent lease: no late async publisher can survive cancellation. */
export class SkillStager {
  private readonly root: string;
  constructor(private readonly resourceDirectory: string) {
    this.root = join(resourceDirectory, "skill-stages");
  }
  private directory(agentId: string): string {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(agentId)) throw new ResourceError("Agent 标识无效。");
    return join(this.root, agentId);
  }
  private checkRoot(): void {
    ensurePrivateDirectory(this.resourceDirectory);
    ensurePrivateDirectory(this.root);
  }
  private descriptors(directory: string, entries: readonly Entry[]): NativeSkill[] {
    return entries.map((entry) => {
      const pluginName = "skill-" + entry.id.replaceAll("-", ""),
        pluginPath = join(directory, "resources", pluginName),
        root = join(pluginPath, "skills"),
        path = join(root, entry.nativeName, "SKILL.md");
      return { name: entry.nativeName, path, root, pluginPath, pluginName };
    });
  }
  prepare(agentId: string, executionId: string, definitions: readonly SkillDefinition[]): readonly ResourceVersion[] {
    this.checkRoot();
    const directory = this.directory(agentId),
      temporary = join(this.root, `.${agentId}.${randomUUID()}.preparing`),
      backup = join(this.root, `.${agentId}.${randomUUID()}.previous`);
    const names = new Set<string>();
    let bytes = 0,
      entries = 0;
    const snapshots = definitions.map((definition) => {
      const snapshot = readSkillSource(definition.sourceRoot),
        info = snapshot.inspection;
      if (names.has(info.nativeName))
        throw new ResourceError("该 Agent 选择了重复的原生 Skill 名称，请保留一项或修改来源名称。", 409);
      names.add(info.nativeName);
      bytes += info.bytes;
      entries += info.files.length + info.directories.length;
      if (exceedsSkillStageLimits(bytes, entries))
        throw new ResourceError("本轮 Skill 总量超过 64 MiB 或 5000 个文件/目录限制。", 413);
      return { definition, snapshot };
    });
    let moved = false,
      published = false;
    try {
      ensurePrivateDirectory(temporary);
      ensurePrivateDirectory(join(temporary, "resources"));
      const manifest: Manifest = {
        version: 1,
        executionId,
        entries: snapshots.map(({ definition, snapshot }) => ({
          id: definition.id,
          revision: definition.revision,
          contentHash: snapshot.inspection.hash,
          nativeName: snapshot.inspection.nativeName,
        })),
      };
      const targets = this.descriptors(temporary, manifest.entries);
      for (let n = 0; n < snapshots.length; n++) {
        const snapshot = snapshots[n]!.snapshot,
          target = targets[n]!,
          skillRoot = join(target.root, target.name);
        mkdirSync(skillRoot, { recursive: true, mode: 0o700 });
        mkdirSync(join(target.pluginPath, ".claude-plugin"), { mode: 0o700 });
        writeFileSync(
          join(target.pluginPath, ".claude-plugin/plugin.json"),
          JSON.stringify({ name: target.pluginName, version: "1.0.0" }),
          { flag: "wx", mode: 0o600 },
        );
        for (const path of snapshot.inspection.directories)
          mkdirSync(join(skillRoot, path), { recursive: true, mode: 0o700 });
        for (const info of snapshot.inspection.files)
          writeFileSync(join(skillRoot, info.path), snapshot.contents.get(info.path)!, {
            flag: "wx",
            mode: info.executable ? 0o700 : 0o600,
          });
      }
      writeFileSync(join(temporary, "manifest.json"), JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
      try {
        const info = lstatSync(directory);
        if (!info.isDirectory() || info.isSymbolicLink())
          throw new ResourceError("Skill 运行目录无效，需要核对后重试。", 422);
        renameSync(directory, backup);
        moved = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      renameSync(temporary, directory);
      published = true;
      if (moved) rmSync(backup, { recursive: true });
      return manifest.entries.map(({ nativeName: _, ...ref }) => ref);
    } catch (error) {
      if (!published && moved) {
        try {
          renameSync(backup, directory);
        } catch {
          /* Leave the only surviving snapshot available for explicit review. */
        }
      }
      if (error instanceof ResourceError) throw error;
      throw new ResourceError("无法准备本轮 Skill 文件，尚未启动原生执行；请检查运行目录。", 422);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  verify(agentId: string, executionId: string, refs: readonly ResourceVersion[]): NativeSkill[] {
    this.checkRoot();
    const directory = this.directory(agentId);
    try {
      const directoryInfo = lstatSync(directory);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) throw new Error();
      exactDirectory(directory, ["manifest.json", "resources"]);
      const value: unknown = JSON.parse(readMarkdown(join(directory, "manifest.json")).text);
      if (
        !record(value) ||
        value.version !== 1 ||
        value.executionId !== executionId ||
        !Array.isArray(value.entries) ||
        value.entries.length !== refs.length
      )
        throw new Error();
      const entries = value.entries as Entry[];
      for (let n = 0; n < entries.length; n++) {
        const item = entries[n],
          ref = refs[n];
        if (
          !record(item) ||
          !resourceId(item.id) ||
          !ref ||
          item.id !== ref.id ||
          item.revision !== ref.revision ||
          item.contentHash !== ref.contentHash ||
          typeof item.nativeName !== "string" ||
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.nativeName)
        )
          throw new Error();
      }
      const descriptors = this.descriptors(directory, entries);
      exactDirectory(
        join(directory, "resources"),
        descriptors.map((item) => item.pluginName),
      );
      for (let n = 0; n < descriptors.length; n++) {
        const item = descriptors[n]!;
        exactDirectory(item.pluginPath, [".claude-plugin", "skills"]);
        exactDirectory(join(item.pluginPath, ".claude-plugin"), ["plugin.json"]);
        exactDirectory(item.root, [item.name]);
        const skillRoot = join(item.root, item.name),
          skillInfo = lstatSync(skillRoot);
        if (!skillInfo.isDirectory() || skillInfo.isSymbolicLink()) throw new Error();
        const inspected = readSkillSource(skillRoot).inspection;
        if (inspected.hash !== refs[n]!.contentHash || inspected.nativeName !== item.name) throw new Error();
        const plugin = JSON.parse(readMarkdown(join(item.pluginPath, ".claude-plugin/plugin.json")).text);
        if (
          !record(plugin) ||
          plugin.name !== item.pluginName ||
          plugin.version !== "1.0.0" ||
          Object.keys(plugin).some((key) => !["name", "version"].includes(key))
        )
          throw new Error();
      }
      return descriptors;
    } catch {
      throw new ResourceError("本轮固定的 Skill 运行文件缺失或已变化，不会读取当前来源替代重试版本。", 422);
    }
  }
}
