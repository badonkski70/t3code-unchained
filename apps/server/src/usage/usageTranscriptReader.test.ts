// oxlint-disable effecttsgo/node-builtin-import -- the reader lists and stats real
// transcript files byte-exactly, mirroring its own deliberate node:fs usage.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";

import {
  listTranscriptFiles,
  physicalSourceIdOf,
  readPhysicalSourceId,
} from "./usageTranscriptReader.ts";

let dir: string;

beforeEach(async () => {
  dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "usage-reader-test-"));
});

afterEach(async () => {
  await NodeFSP.rm(dir, { recursive: true, force: true });
});

describe("compressed transcripts", () => {
  it("discovers nested plain and zstd JSONL files within the requested window", async () => {
    const nested = NodePath.join(dir, "nested");
    await NodeFSP.mkdir(nested);
    const plain = NodePath.join(dir, "active.jsonl");
    const compressed = NodePath.join(nested, "archived.jsonl.zst");
    const old = NodePath.join(nested, "old.jsonl.zst");
    await NodeFSP.writeFile(plain, "{}\n");
    await NodeFSP.writeFile(compressed, NodeZlib.zstdCompressSync("{}\n"));
    await NodeFSP.writeFile(old, NodeZlib.zstdCompressSync("{}\n"));
    await NodeFSP.writeFile(NodePath.join(nested, "unrelated.zst"), "ignored");
    await NodeFSP.writeFile(NodePath.join(nested, "partial.jsonl.zst.tmp"), "ignored");
    await NodeFSP.utimes(old, 1, 1);

    const listed = await listTranscriptFiles(dir, Date.parse("2026-01-01T00:00:00Z"));
    assert.deepStrictEqual(
      listed.files.map((file) => file.path).sort(),
      [plain, compressed].sort(),
    );
    assert.strictEqual(listed.failedPaths, 0);
    assert.isAbove(listed.files.find((file) => file.path === compressed)?.size ?? 0, 0);
  });
});

describe("readPhysicalSourceId", () => {
  const scope = "0123456789abcdef0123456789abcdef";
  const windowsPath = "C:\\Users\\User\\.claude\\projects";

  // One NTFS directory the Windows server reads natively and the WSL server
  // through drvfs. The temp dir stands in for the drive's mount point.
  async function drvfsFixture(extraMounts: (escapedMountPoint: string) => string = () => "") {
    const mountPoint = NodePath.join(dir, "drive c");
    await NodeFSP.mkdir(NodePath.join(mountPoint, "Users", "User", ".claude", "projects"), {
      recursive: true,
    });
    const escaped = mountPoint.replaceAll(" ", "\\040");
    const mountInfoPath = NodePath.join(dir, "mountinfo");
    await NodeFSP.writeFile(
      mountInfoPath,
      [
        "24 1 8:32 / / rw,relatime shared:1 - ext4 /dev/sdc rw,discard",
        `81 24 0:61 / ${escaped} rw,noatime shared:2 - 9p C:\\134 rw,dirsync,aname=drvfs;path=C:\\;uid=1000;gid=1000;symlinkroot=/mnt/,mmap,access=client,msize=65536,trans=fd`,
        extraMounts(escaped),
      ].join("\n"),
    );
    return { mountPoint, mountInfoPath };
  }

  it("names a drvfs directory as the Windows server names it, whatever its typed case", async () => {
    const { mountPoint, mountInfoPath } = await drvfsFixture();
    const wslId = await readPhysicalSourceId(
      `${mountPoint}/users/user/.claude/projects`,
      scope,
      "linux",
      mountInfoPath,
    );
    assert.strictEqual(wslId, physicalSourceIdOf(scope, windowsPath));
  });
});
