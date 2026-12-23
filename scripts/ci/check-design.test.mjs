import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { scanDesign } from "../design-rules.mjs";

const script = fileURLToPath(new URL("../check-design.mjs", import.meta.url));
const web = "apps/web/src/workbench/";
const dashboard = "apps/web/src/dashboard/";
function fixture(t, files = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "cwb-design-test-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_CONFIG_COUNT"])
    delete env[key];
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", env }).trim();
  git("init", "-q");
  git("config", "user.name", "Design fixture");
  git("config", "user.email", "fixture@example.invalid");
  function write(path, content) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  write("README.md", "Fixture\n");
  for (const [path, content] of Object.entries(files)) write(path, content);
  git("add", ".");
  git("commit", "-qm", "base");
  return {
    cwd,
    git,
    write,
    run: (...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env }),
  };
}
test("accepts unchanged design debt and catches additions independently of deletions", (t) => {
  const path = web + "example.tsx";
  const f = fixture(t, {
    [path]: `function First() { return <button className="w-[13px]">old</button>; }\n\nfunction Last() { return <div>okay</div>; }\n`,
  });
  assert.equal(f.run().status, 0);
  f.write(
    path,
    `function First() { return <button className="w-[13px]">new copy</button>; }\n\nfunction Last() { return <div>okay</div>; }\n`,
  );
  assert.equal(f.run().status, 0);
  f.write(
    path,
    `function First() { return <div>okay</div>; }\n\nfunction Last() { return <button className="w-[13px]">new</button>; }\n`,
  );
  const result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /example\.tsx:3/);
});
test("checks only the actual index in staged mode and untracked production files in worktree mode", (t) => {
  const path = dashboard + "login.tsx";
  const f = fixture(t, { [path]: "export const Login = () => <div />;\n" });
  f.write(path, "export const Login = () => <input />;\n");
  f.git("add", path);
  f.write(path, "export const Login = () => <div />;\n");
  assert.equal(f.run("--staged").status, 1);
  f.git("add", path);
  f.write(path, "export const Login = () => <select />;\n");
  f.write(web + "new.css", ".bad { color: #abc; padding: 11px; }\n");
  assert.equal(f.run("--staged").status, 0);
  assert.equal(f.run().status, 1);
  assert.match(f.run().stdout + f.run().stderr, /new\.css/);
});

test("detects literal colors, pixels, native controls and public control appearance in real JSX expressions", () => {
  const issues = scanDesign(
    web + "surface.tsx",
    `
import { Button as Action } from "../components/ui/button";
const classes = "flex items-center bg-red-500 h-[8px]";
const good = "普通说明中有 #fff、12px";
export function Surface() {
  return <><button/><button/><select/><input/><textarea/>
    <div className={classes} style={{color: warning ? "#fee" : "#eff", paddingLeft:14, margin:0, backgroundImage:"url(#abc)"}} />
    <div className="bg-[red] min-[777px]:block" style={{color:"tomato"}} />
    <Action className="flex-1 hover:rounded-md h-9 px-2" style={{backgroundColor:"var(--token)"}}/>
    <svg><path fill="url(#aaa)"/></svg>
    <span className="flex-1 ml-auto bg-[url(#abc)]">Text #fff 12px</span>
  </>;
}
`,
  );
  const values = (rule) => issues.filter((issue) => issue.rule === rule).map((issue) => issue.value);
  assert.deepEqual(values("native-control"), ["button", "button", "select", "input", "textarea"]);
  for (const value of ["#fee", "#eff", "tomato", "bg-red-500", "red"])
    assert.ok(values("literal-color").includes(value), value);
  for (const value of ["14", "8px", "777px"]) assert.ok(values("literal-pixel").includes(value), value);
  for (const value of ["rounded-md", "h-9", "px-2", "backgroundColor"])
    assert.ok(values("control-appearance").includes(value), value);
  for (const value of ["#abc", "#aaa", "#fff", "0", "12px", "flex-1", "ml-auto"])
    assert.ok(!issues.some((issue) => issue.value === value), value);
});

test("CSS analysis accepts variable references and token declarations, checks named colors and global rules", () => {
  const warnings = scanDesign(
    web + "example.css",
    `
/* #fff; padding: 90px */
.demo { color: tomato; background: rgb(1, 2, 3); width: 9px; }
@media (min-width: 400px) { .demo { color: var(--foreground); } }
`,
  );
  assert.equal(warnings.filter((issue) => issue.rule === "global-style").length, 4);
  assert.deepEqual(
    warnings.filter((issue) => issue.rule === "literal-color").map((issue) => issue.value),
    ["tomato", "rgb(1,2,3)"],
  );
  assert.deepEqual(
    warnings.filter((issue) => issue.rule === "literal-pixel").map((issue) => issue.value),
    ["9px", "400px"],
  );
  const module = web + "allowed.module.css";
  assert.deepEqual(
    scanDesign(
      module,
      "/* Pseudo-element styling */\n.demo::after {color:var(--foreground);width:var(--space);background:rgb(var(--rgb));content:'12px #fff';}",
    ),
    [],
  );
  assert.equal(
    scanDesign(module, ".demo::after { color: tomato; }").filter((issue) => issue.rule === "module-reason").length,
    1,
  );
  assert.equal(scanDesign(web + "tokens.css", ":root {--cool:#abc; --size: 17px;}").length, 0);
  assert.ok(scanDesign(web + "tokens.css", ":root { color:#abc; }").some((issue) => issue.rule === "literal-color"));
  assert.ok(scanDesign(web + "tokens.css", ".page { --local:#abc; }").some((issue) => issue.rule === "global-style"));
  assert.deepEqual(
    scanDesign(web + "components/ui/button.tsx", 'const Z = () => <button className="bg-background h-9"/>;'),
    [],
  );
});

test("same-line duplication, formatting, deletion and committed comparisons are incremental", (t) => {
  const path = web + "page.tsx";
  const css = web + "styles.css";
  const f = fixture(t, {
    [path]: 'const View=()=> <button className="bg-[#fff]">old</button>;\n',
    [css]: ".x{color:rgb(1,2,3)}\n",
  });
  const base = f.git("rev-parse", "HEAD");
  f.write(path, 'const View = () => (\n  <button className="bg-[#fff]">new</button>\n);\n');
  f.write(css, ".x {\n  color: rgb(1, 2, 3);\n}\n");
  assert.equal(f.run().status, 0, f.run().stderr);
  f.write(path, 'const View = () => (<><button className="bg-[#fff]">one</button><button>two</button></>);\n');
  const result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /native-control/);
  f.git("add", path, css);
  f.git("commit", "-qm", "second");
  assert.equal(f.run().status, 0);
  assert.equal(f.run("--base", base, "--committed").status, 1);
  assert.equal(f.run("--base", "not-a-ref").status, 2);
  f.git("rm", path);
  assert.equal(f.run("--staged").status, 0);
});

test("new shared production sources are checked while test fixtures and ordinary copy are ignored", (t) => {
  const f = fixture(t);
  f.write("apps/web/src/shared/fixture.test.tsx", "<button style={{color:'red'}}/>");
  f.write("apps/web/src/workbench/browser-test-bridge.ts", "const sample = '#abc';");
  assert.equal(f.run().status, 0);
  f.write("apps/web/src/shared/view.tsx", "const View = () => <input/>;");
  assert.equal(f.run().status, 1);
  assert.match(f.run().stderr, /shared\/view\.tsx/);
});

test("full audit scans unchanged production files and the standalone Tailwind entry in every mode", (t) => {
  const css = "apps/web/tailwind.css";
  const f = fixture(t, {
    [web + "old.tsx"]: "export const Old = () => <button />;\n",
    [css]: ".legacy { padding: 14px }\n",
  });
  assert.equal(f.run().status, 0);
  for (const args of [[], ["--staged"], ["--committed"]]) {
    const result = f.run("--all", ...args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /old\.tsx.*native-control/);
    assert.match(result.stderr, /tailwind\.css.*literal-pixel/);
  }
});

test("foundation exemptions are exact and bounded including priority", (t) => {
  const css = "apps/web/tailwind.css";
  const foundation = "@layer base { :root { color-scheme: light; } }\n";
  const f = fixture(t, { [css]: foundation });
  assert.equal(f.run("--all").status, 0);
  f.write(css, foundation + foundation);
  assert.equal(f.run("--all").status, 1);
  assert.equal(f.run().status, 1);
  f.write(css, foundation.replace("light", "light !important"));
  assert.equal(f.run("--all").status, 1);
  f.write(web + "other.css", foundation);
  f.write(css, foundation);
  assert.equal(f.run("--all").status, 1);
});

test("native DOM control creation is audited outside the shared component layer", () => {
  const issues = scanDesign(web + "surface.tsx", 'const field = document.createElement("textarea");');
  assert.equal(issues.filter((item) => item.rule === "native-control").length, 1);
  assert.equal(
    scanDesign(web + "surface.tsx", 'const field = anchor.ownerDocument.createElement("button");').filter(
      (item) => item.rule === "native-control",
    ).length,
    1,
  );
});

test("audits hardcoded sizes on imported Lucide icons and named color CSS property writes", () => {
  const findings = scanDesign(
    web + "button-icon.tsx",
    `import { Search as Icon } from "lucide-react";
  const sample = <Icon size={17} />;
  element.style.setProperty("color", "tomato");
  const input = <Input size={8} />;
  `,
  );
  assert.ok(findings.some((item) => item.rule === "literal-pixel" && item.value === "17"));
  assert.ok(findings.some((item) => item.rule === "literal-color" && item.value === "tomato"));
  assert.ok(!findings.some((item) => item.rule === "literal-pixel" && item.value === "8"));
});
