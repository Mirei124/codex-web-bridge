import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import type { NativeSessionAssociation } from "@cwb/runtime-core";
import { watchNativeHistory } from "./watch.js";

const nativeId = "00000000-0000-4000-8000-000000000007";
const secondId = "00000000-0000-4000-8000-000000000008";
const association = (engine: "codex" | "claude", id = nativeId) =>
  ({ engine, nativeId: id }) as NativeSessionAssociation;

it("emits Codex index changes only for the watched identity and ignores unrelated index activity", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns17-index-")));
  const database = new DatabaseSync(join(root, "state_5.sqlite"));
  const changedA = vi.fn();
  const changedB = vi.fn();
  const stops: Array<() => void> = [];
  try {
    database.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, name TEXT, archived INTEGER, freshness INTEGER)");
    const insert = database.prepare("INSERT INTO threads VALUES (?, ?, 0, 0)");
    insert.run(nativeId, "first");
    insert.run(secondId, "second");
    stops.push(await watchNativeHistory(root, association("codex"), undefined, changedA, vi.fn()));
    stops.push(await watchNativeHistory(root, association("codex", secondId), undefined, changedB, vi.fn()));
    const rename = database.prepare("UPDATE threads SET name = ? WHERE id = ?");
    rename.run("middle", nativeId);
    await vi.waitFor(() => expect(changedA).toHaveBeenCalledExactlyOnceWith("index"));
    database.prepare("UPDATE threads SET freshness = freshness + 1 WHERE id = ?").run(nativeId);
    rename.run("final", nativeId);
    await vi.waitFor(() => expect(changedA).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(changedB).not.toHaveBeenCalled();
    expect(changedA).toHaveBeenCalledTimes(2);
  } finally {
    for (const stop of stops) stop();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

it.each(["codex", "claude"] as const)("detects restoration of an unknown %s history path", async (engine) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns17-recovery-")));
  const path =
    engine === "claude"
      ? join(root, "projects", "isolated-project", `${nativeId}.jsonl`)
      : join(root, "sessions", "2026", "12", "29", `rollout-2026-12-29T01-00-00-${nativeId}.jsonl`);
  const change = vi.fn();
  await mkdir(dirname(path), { recursive: true });
  const stop = await watchNativeHistory(root, association(engine), undefined, change, vi.fn(), root, true);
  try {
    await writeFile(join(dirname(path), "other.jsonl"), "unrelated");
    expect(change).not.toHaveBeenCalled();
    await writeFile(path, "only a watch hint");
    await vi.waitFor(() => expect(change).toHaveBeenCalledExactlyOnceWith("history"), { timeout: 5000 });
    stop();
    await writeFile(path, "no signal after closing");
    await new Promise((resolve) => setTimeout(resolve, 220));
    expect(change).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    await rm(root, { recursive: true, force: true });
  }
});

it("does not create SQLite WAL sidecars while inspecting an idle native index", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns17-readonly-index-")));
  try {
    const file = join(root, "state_5.sqlite");
    const database = new DatabaseSync(file);
    database.exec("PRAGMA journal_mode = WAL; CREATE TABLE threads (id TEXT, name TEXT, archived INTEGER)");
    database.prepare("INSERT INTO threads VALUES (?, ?, 0)").run(nativeId, "saved");
    database.close();
    const stop = await watchNativeHistory(root, association("codex"), undefined, vi.fn(), vi.fn());
    try {
      expect(await readdir(root)).toEqual(["state_5.sqlite"]);
    } finally {
      stop();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("uses a scoped legacy index hint without treating SQLite writes as a title change", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns17-legacy-index-")));
  const database = new DatabaseSync(join(root, "state_5.sqlite"));
  const change = vi.fn();
  try {
    database.exec("CREATE TABLE other (value TEXT)");
    const legacy = join(root, "session_index.jsonl");
    const index = (title: string) =>
      `${JSON.stringify({ id: nativeId, thread_name: title })}\n${JSON.stringify({ id: secondId, thread_name: "other" })}\n`;
    await writeFile(legacy, index("old name"));
    const stop = await watchNativeHistory(root, association("codex"), undefined, change, vi.fn());
    try {
      await writeFile(legacy, index("new name"));
      await vi.waitFor(() => expect(change).toHaveBeenCalledExactlyOnceWith("index"));
      for (let i = 0; i < 3; i++) database.prepare("INSERT INTO other VALUES (?)").run(`unrelated ${i}`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(change).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("keeps changed names on the first legacy hint after the preferred SQLite index becomes unreadable", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns17-index-transition-")));
  const database = new DatabaseSync(join(root, "state_5.sqlite"));
  try {
    database.exec("CREATE TABLE threads (id TEXT, name TEXT, archived INTEGER)");
    database.prepare("INSERT INTO threads VALUES (?, ?, 0)").run(nativeId, "original");
    const change = vi.fn();
    const stop = await watchNativeHistory(root, association("codex"), undefined, change, vi.fn());
    try {
      await writeFile(join(root, "state_999.sqlite"), "unreadable index format");
      await writeFile(join(root, "session_index.jsonl"), JSON.stringify({ id: nativeId, thread_name: "renamed" }));
      await vi.waitFor(() => expect(change).toHaveBeenCalledExactlyOnceWith("index"));
    } finally {
      stop();
    }
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
