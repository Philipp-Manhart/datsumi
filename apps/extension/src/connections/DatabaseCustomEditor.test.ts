import { expect, it, vi } from "vitest";
import type * as vscode from "vscode";

import { DatabaseCustomEditorProvider } from "./DatabaseCustomEditor";

const executeCommand = vi.hoisted(() =>
  vi.fn<(command: string, node: { connectionId: string }) => Promise<void>>(),
);
vi.mock("vscode", () => ({ commands: { executeCommand } }));

function renderEditor(provider: DatabaseCustomEditorProvider, fsPath: string) {
  const document = provider.openCustomDocument({ fsPath } as vscode.Uri);
  let send!: (message: unknown) => Promise<void>;
  const webview = {
    html: "",
    options: {},
    onDidReceiveMessage(listener: typeof send) {
      send = listener;
    },
  };
  provider.resolveCustomEditor(document, { webview } as unknown as vscode.WebviewPanel);
  return { webview, query: () => send({ type: "query" }), reopen: () => send({ type: "open" }) };
}

it("restricts scripts and styles to a fresh nonce for each database editor", () => {
  const provider = new DatabaseCustomEditorProvider(async () => "example");
  function render() {
    const { webview } = renderEditor(provider, "/data/example.db");
    expect(webview.options).toMatchObject({ enableScripts: true, localResourceRoots: [] });
    const nonce = webview.html.match(/script-src 'nonce-([a-f0-9]+)'/)?.[1];
    expect(nonce).toBeTruthy();
    expect(webview.html).not.toContain("unsafe-inline");
    expect(webview.html).toContain(`style-src 'nonce-${nonce}'`);
    expect(webview.html).toContain(`<style nonce="${nonce}">`);
    expect(webview.html).toContain(`<script nonce="${nonce}">`);
    return nonce;
  }

  expect(render()).not.toBe(render());
});

it("binds New Query to the originating editor even during opening and after a connection switch", async () => {
  const opening = Promise.withResolvers<string | undefined>();
  const provider = new DatabaseCustomEditorProvider((uri) =>
    uri.fsPath === "/a.db" ? opening.promise : Promise.resolve("b"),
  );
  executeCommand.mockClear();
  const { query: queryA } = renderEditor(provider, "/a.db");
  const pending = queryA();
  expect(executeCommand).not.toHaveBeenCalled();
  const { query: queryB } = renderEditor(provider, "/b.db");
  await queryB();
  opening.resolve("a");
  await pending;
  expect(executeCommand.mock.calls).toEqual([
    ["datsumi.newQuery", { connectionId: "b" }],
    ["datsumi.newQuery", { connectionId: "a" }],
  ]);
});

it("never falls back to the active connection and uses the new ID after reopening", async () => {
  executeCommand.mockClear();
  const open = vi
    .fn<(uri: vscode.Uri) => Promise<string | undefined>>()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce("reopened");
  const editor = renderEditor(new DatabaseCustomEditorProvider(open), "/data.db");
  await editor.query();
  expect(executeCommand).not.toHaveBeenCalled();
  await editor.reopen();
  await editor.query();
  expect(executeCommand).toHaveBeenCalledWith("datsumi.newQuery", { connectionId: "reopened" });
});
