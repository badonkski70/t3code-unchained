import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderDriverKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as AgentMcpServers from "./AgentMcpServers.ts";

it.effect(
  "brings references along, leaves written secrets for the user, and lists a shared server once",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const notes = { command: "notes-mcp", args: [] };
      yield* fs.makeDirectory(path.join(home, ".cursor"));
      // Cursor allows comments.
      yield* fs.writeFileString(
        path.join(home, ".cursor", "mcp.json"),
        `{ // mine\n "mcpServers": ${JSON.stringify({
          notes,
          old: { type: "sse", url: "https://old.example" },
          live: { type: "ws", url: "wss://live.example" },
          tracker: {
            type: "http",
            url: "https://tracker.example/mcp",
            headers: {
              Authorization: "Bearer sk-live-123",
              "X-Team": "${TEAM_ID}",
              "X-Key": "${KEY:-sk-live-456}",
              "X-Debug": "",
            },
          },
        })} }`,
      );
      yield* fs.makeDirectory(path.join(home, ".kiro", "settings"), { recursive: true });
      yield* fs.writeFileString(
        path.join(home, ".kiro", "settings", "mcp.json"),
        JSON.stringify({ mcpServers: { notes } }),
      );
      const cursorFile = path.join(home, ".cursor", "mcp.json");
      const kiroFile = path.join(home, ".kiro", "settings", "mcp.json");
      const agentServers = yield* AgentMcpServers.AgentMcpServers;
      const { servers } = yield* agentServers.list.pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
        Effect.provideService(HostProcess.Environment, {
          CURSOR_CONFIG_DIR: path.join(home, "cli"),
        }),
      );
      assert.deepStrictEqual(
        servers.map(({ name, unsupported, sources, transport, valuesToEnter }) => ({
          name,
          unsupported,
          sources,
          transport,
          valuesToEnter,
        })),
        [
          {
            name: "notes",
            unsupported: undefined,
            sources: [
              {
                agent: "Grok Build",
                driver: ProviderDriverKind.make("cursor"),
                file: cursorFile,
              },
              {
                agent: "Kiro",
                driver: ProviderDriverKind.make("kiro"),
                file: kiroFile,
              },
            ],
            transport: { type: "stdio", command: "notes-mcp", args: [], env: [] },
            valuesToEnter: [],
          },
          {
            name: "old",
            unsupported: "sse",
            sources: [
              {
                agent: "Grok Build",
                driver: ProviderDriverKind.make("cursor"),
                file: cursorFile,
              },
            ],
            transport: undefined,
            valuesToEnter: [],
          },
          {
            name: "tracker",
            unsupported: undefined,
            sources: [
              {
                agent: "Grok Build",
                driver: ProviderDriverKind.make("cursor"),
                file: cursorFile,
              },
            ],
            transport: {
              type: "http",
              url: "https://tracker.example/mcp",
              headers: [
                { name: "Authorization", value: "", sensitive: true },
                { name: "X-Team", value: "${TEAM_ID}", sensitive: false },
                { name: "X-Key", value: "", sensitive: true },
                { name: "X-Debug", value: "", sensitive: false },
              ],
            },
            valuesToEnter: ["Authorization header", "X-Key header"],
          },
        ],
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(AgentMcpServers.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    ),
);
