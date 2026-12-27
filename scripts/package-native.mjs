import { randomInt } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileDigest } from "./desktop/archive.mjs";
import { privateCache, realDirectory, reviewedDesktopInputs, reviewedNode } from "./desktop/package-inputs.mjs";
import { maxServerManifestBytes, verifyManifestNotices } from "./sea/package-notices.mjs";
import { packageDestination } from "./sea/publication.mjs";
import { buildTool, runBuild } from "./sea/build-tools.mjs";

const platforms = new Map([
  ["linux-x64", "linux-x64"],
  ["mac-arm64", "darwin-arm64"],
  ["darwin-arm64", "darwin-arm64"],
]);

export async function sameBuildServerReview(directory, platform) {
  const { sha256 } = await fileDigest(join(directory, "cwb-server"));
  const { sha256: manifestSha256 } = await fileDigest(join(directory, "manifest.json"), {
    maximum: maxServerManifestBytes,
  });
  await fileDigest(join(directory, "SHA256SUMS"), { maximum: 128 });
  const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
  const sum = await readFile(join(directory, "SHA256SUMS"), "utf8");
  if (
    manifest.formatVersion !== 2 ||
    manifest.product !== "cwb-server" ||
    manifest.target !== platform ||
    manifest.binarySha256 !== sha256 ||
    sum !== `${sha256}  cwb-server\n`
  ) {
    throw Error("The Server built for this Desktop package failed its manifest and checksum verification");
  }
  verifyManifestNotices(manifest.thirdPartyNotices);
  return {
    sha256,
    manifestSha256,
    noticesSha256: manifest.thirdPartyNotices.sha256,
    source: "Built in the same packaging invocation from the current workspace",
  };
}

export function nativePackageOptions(component, args, host, root, env = process.env) {
  const requested = [];
  const custom = new Map();
  let plan = false;
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === "--platform" && !requested.length) {
      while (args[i + 1] && !args[i + 1].startsWith("--")) requested.push(args[++i]);
      if (!requested.length) throw Error("--platform expects linux-x64, mac-arm64, or both");
    } else if (key === "--plan" && !plan) {
      plan = true;
    } else if (
      ["--output-dir", "--cache-dir"].includes(key) &&
      !custom.has(key) &&
      isAbsolute(args[i + 1] ?? "") &&
      !/[\0\r\n]/.test(args[i + 1])
    ) {
      custom.set(key, resolve(args[++i]));
    } else {
      throw Error(`Invalid simplified packaging option: ${key}`);
    }
  }
  const targets = (requested.length ? requested : [host]).map((name) => {
    if (!platforms.has(name)) throw Error(`Unsupported package platform: ${name}. Supported: linux-x64 and mac-arm64.`);
    return platforms.get(name);
  });
  if (new Set(targets).size !== targets.length) throw Error("Package platforms must be distinct");
  if (targets.length > 1 && custom.size) throw Error("Multi-platform packaging cannot use --output-dir or --cache-dir");
  if (!plan && targets.length === 1 && targets[0] !== host)
    throw Error("Packaging requires a native runner per platform. Add --plan for the commands to run on each host.");
  const cacheBase = custom.get("--cache-dir") ?? env.CWB_PACKAGE_CACHE_DIR ?? join(root, "release", ".package-cache");
  if (!isAbsolute(cacheBase) || /[\0\r\n]/.test(cacheBase)) throw Error("Package cache must be an absolute directory");
  return {
    plan,
    matrix: targets.length > 1,
    customOutput: custom.has("--output-dir"),
    jobs: targets.map((platform) => ({
      platform,
      output:
        custom.get("--output-dir") ??
        join(root, "release", `${component}-${displayPlatform(platform)}-<local-date>-<local-time>-<unique>`),
      cache: resolve(cacheBase, platform),
      command: `pnpm package:${component} --platform ${displayPlatform(platform)}`,
    })),
  };
}

export function matrixCommand(component, { branch, head, remoteHead, origin, status }) {
  if (status)
    throw Error("Multi-platform CI packages the pushed source. Commit or set aside build-input changes first.");
  if (!branch || !/^[a-f0-9]{40,64}$/.test(head) || head !== remoteHead)
    throw Error("Push the current branch at HEAD before dispatching packaging CI.");
  const repo = origin.match(
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/,
  )?.[1];
  if (!repo) throw Error("Multi-platform CI requires origin to be a GitHub repository.");
  return [
    "workflow",
    "run",
    "native-packages.yml",
    "--repo",
    repo,
    "--ref",
    branch,
    "-f",
    `component=${component}`,
    "-f",
    `expected_sha=${head}`,
  ];
}

async function dispatchMatrix(component, root) {
  const git = await buildTool("git");
  const runGit = (...options) => runBuild(git, options, { cwd: root }).trim();
  const status = runGit(
    "status",
    "--porcelain",
    "--untracked-files=normal",
    "--",
    "apps",
    "assets/brand",
    "packages",
    "scripts",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.base.json",
    ".node-version",
    ".npmrc",
    ".github/workflows/native-packages.yml",
  );
  if (status)
    throw Error("Multi-platform CI packages the pushed source. Commit or set aside build-input changes first.");
  const branch = runGit("branch", "--show-current");
  if (!branch) throw Error("Check out a pushed branch before dispatching packaging CI.");
  const args = matrixCommand(component, {
    branch,
    head: runGit("rev-parse", "HEAD"),
    remoteHead: runGit("ls-remote", "origin", `refs/heads/${branch}`).split(/\s+/)[0],
    origin: runGit("remote", "get-url", "origin"),
    status,
  });
  runBuild(await buildTool("gh"), args, { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
  console.info("Packaging CI requested for the pushed commit. Download both packages from the workflow run artifacts.");
}

export async function packageNative(component, args, packagers, root) {
  const { plan, jobs, matrix, customOutput } = nativePackageOptions(
    component,
    args,
    `${process.platform}-${process.arch}`,
    root,
  );
  if (plan) {
    console.info(JSON.stringify({ component, artifactCreated: false, jobs }, null, 2));
    return;
  }
  if (matrix) return dispatchMatrix(component, root);
  const [{ platform, output, cache }] = jobs;
  if (customOutput) return buildNative(component, platform, output, cache, packagers, root);
  return withDefaultPackageOutput(root, platform, component, (destination) =>
    buildNative(component, platform, destination, cache, packagers, root),
  );
}

const displayPlatform = (platform) => (platform === "darwin-arm64" ? "mac-arm64" : platform);
const suffixCharacters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function releaseDirectoryName(component, platform, date = new Date()) {
  const pad = (number) => String(number).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}`;
  const suffix = Array.from({ length: 6 }, () => suffixCharacters[randomInt(suffixCharacters.length)]).join("");
  return `${component}-${displayPlatform(platform)}-${day}-${time}-${suffix}`;
}

export async function withDefaultPackageOutput(root, platform, component, build) {
  const releaseRoot = join(root, "release");
  await realDirectory(releaseRoot, 0o755);
  return build(join(releaseRoot, releaseDirectoryName(component, platform)));
}

async function buildNative(component, platform, output, cache, packagers, root) {
  const { parent } = await packageDestination(output);
  const assets = await privateCache(cache);
  const node = await reviewedNode(assets, platform);
  const target = ["--target", platform];
  runBuild(process.execPath, [join(root, "scripts/build.mjs"), component], {
    cwd: root,
    timeout: 300_000,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (component !== "desktop") {
    return packagers[component]([...target, "--node", node, "--output-dir", output]);
  }

  const inputs = await reviewedDesktopInputs(assets, platform);
  const work = await mkdtemp(join(parent, ".package-server-"));
  try {
    const server = join(work, "server");
    await packagers.server([...target, "--node", node, "--output-dir", server], { quiet: true });
    const sameBuildServer = await sameBuildServerReview(server, platform);
    await packagers.desktop([...target, ...inputs, "--server-package", server, "--output-dir", output], {
      sameBuildServer,
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
