import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { parsers } from "prettier/plugins/markdown";

const markdown = (name) => extname(name).toLowerCase() === ".md";
const remote = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

function walk(node, visit) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function headingText(node) {
  return node.value ?? node.alt ?? node.children?.map(headingText).join("") ?? "";
}

function slug(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\p{Pd}\s]/gu, "")
    .replace(/\s/g, "-");
}

async function inspectMarkdown(file) {
  const source = await readFile(file, "utf8");
  const document = await parsers.markdown.parse(source);
  const anchors = new Set();
  const links = [];
  const definitions = new Map();
  const references = [];
  walk(document, (node) => {
    const line = node.position?.start.line ?? 1;
    if (["link", "image", "definition"].includes(node.type)) links.push({ url: node.url, line });
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === "linkReference") references.push({ identifier: node.identifier, line });
    if (node.type === "heading") {
      const base = slug(headingText(node));
      let anchor = base;
      for (let suffix = 1; anchors.has(anchor); suffix++) anchor = `${base}-${suffix}`;
      anchors.add(anchor);
    }
    if (node.type === "html") {
      for (const tag of node.value.matchAll(/<([a-z][\w:-]*)\b[^>]*>/gi)) {
        for (const attribute of tag[0].matchAll(/\s(id|name|href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
          const [, name, doubleQuoted, singleQuoted, unquoted] = attribute;
          const value = doubleQuoted ?? singleQuoted ?? unquoted;
          const attributeName = name.toLowerCase();
          if (attributeName === "id" || (attributeName === "name" && tag[1].toLowerCase() === "a")) anchors.add(value);
          if (attributeName === "href" || attributeName === "src") links.push({ url: value, line });
        }
      }
    }
  });
  const referenceLinks = references
    .filter(({ identifier }) => definitions.has(identifier))
    .map(({ identifier, line }) => ({ url: definitions.get(identifier), line }));
  return { source, anchors, links, referenceLinks };
}

function validDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function linkTarget(root, file, url) {
  const hash = url.indexOf("#");
  const address = hash === -1 ? url : url.slice(0, hash);
  const path = decodeURIComponent(address.split("?")[0]);
  return {
    target: path ? resolve(path.startsWith("/") ? root : dirname(file), path.replace(/^\/+/, "")) : file,
    anchor: hash === -1 ? "" : decodeURIComponent(url.slice(hash + 1)),
  };
}

export async function checkDocs(root) {
  const issues = [];
  const cache = new Map();
  const errors = (file, line, message) => issues.push(`${relative(root, file)}:${line}: ${message}`);
  const modules = resolve(root, "docs/developer/modules");
  const archive = resolve(root, "docs/developer/archive");
  const within = (directory, path) => {
    const name = relative(directory, path);
    return name !== ".." && !name.startsWith(`..${sep}`) && !isAbsolute(name);
  };
  const getStats = (path) =>
    stat(path).catch((error) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
      throw error;
    });
  const read = (file) => {
    if (!cache.has(file)) cache.set(file, inspectMarkdown(file));
    return cache.get(file);
  };
  const rootFiles = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && markdown(entry.name))
    .map((entry) => resolve(root, entry.name));
  const docs = (await readdir(resolve(root, "docs"), { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && markdown(entry.name))
    .map((entry) => resolve(entry.parentPath, entry.name));

  for (const file of [...rootFiles, ...docs].sort()) {
    const { source, links, referenceLinks } = await read(file);
    for (const { url, line } of links) {
      if (remote.test(url)) continue;
      let target, anchor;
      try {
        ({ target, anchor } = linkTarget(root, file, url));
      } catch {
        errors(file, line, `Invalid URI encoding: ${url}`);
        continue;
      }
      if (!within(root, target) || !(await getStats(target))) {
        errors(file, line, `Missing internal target: ${url}`);
      } else if (anchor && markdown(target) && !(await read(target)).anchors.has(anchor)) {
        errors(file, line, `Missing heading or anchor: ${url}`);
      }
    }

    if (!within(modules, file)) continue;
    const header = source.match(
      /^#[^\r\n]+\r?\n(?:[ \t]*\r?\n)*>[ \t]*状态：([^|\r\n]+)\|[ \t]*最后核对：(\d{4}-\d{2}-\d{2})[ \t]*(?:\r?\n>[ \t]*)*\r?\n>[ \t]*对应代码：([^\r\n]+)(?:\r?\n>[ \t]*)*\r?\n>[ \t]*历史记录：([^\r\n]*)/u,
    );
    if (!header || header[1].trim() !== "现行" || !validDate(header[2])) {
      errors(file, 1, "Module requires 状态：现行, a valid 最后核对 date, 对应代码 and 历史记录 beneath its title.");
      continue;
    }
    const headerLines = header[0].split(/\r?\n/);
    const codeLine = headerLines.findIndex((line) => /^>[ \t]*对应代码：/.test(line)) + 1;
    const code = header[3].split(/[,，]/u).map((entry) => entry.trim());
    for (const entry of code) {
      const path = entry.match(/^`([^`]+)`$/u)?.[1];
      const target = path && resolve(root, path);
      if (!path || isAbsolute(path) || !within(root, target) || !(await getStats(target))) {
        errors(file, codeLine, `Missing or invalid module code path: ${entry}`);
      }
    }
    const historyLine = headerLines.length;
    const historyLinks = [...links, ...referenceLinks].filter(({ line }) => line === historyLine);
    if (!historyLinks.length) errors(file, historyLine, "Module history requires a Markdown link into the archive.");
    for (const { url } of historyLinks) {
      let target;
      try {
        if (!remote.test(url)) ({ target } = linkTarget(root, file, url));
      } catch {
        // The general link check has already reported the invalid URI.
      }
      if (
        !target ||
        !within(archive, target) ||
        target === archive ||
        !(await getStats(target)) ||
        !within(await realpath(archive), await realpath(target))
      ) {
        errors(file, historyLine, `Module history must point into the archive: ${url}`);
      }
    }
  }
  return issues;
}

if (import.meta.main) {
  const issues = await checkDocs(resolve(import.meta.dirname, ".."));
  if (issues.length) {
    console.error(issues.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Documentation links and module metadata are valid.");
  }
}
