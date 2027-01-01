import { randomBytes } from "node:crypto";
import { basename } from "node:path";

import * as vscode from "vscode";

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

class DatabaseCustomDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose(): void {}
}

export class DatabaseCustomEditorProvider implements vscode.CustomReadonlyEditorProvider<DatabaseCustomDocument> {
  constructor(private readonly openInDatsumi: (uri: vscode.Uri) => Promise<string | undefined>) {}

  openCustomDocument(uri: vscode.Uri): DatabaseCustomDocument {
    return new DatabaseCustomDocument(uri);
  }

  resolveCustomEditor(document: DatabaseCustomDocument, webviewPanel: vscode.WebviewPanel): void {
    const name = basename(document.uri.fsPath || document.uri.path);
    const nonce = randomBytes(24).toString("hex");
    webviewPanel.webview.options = { enableScripts: true, localResourceRoots: [] };
    webviewPanel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
  <style nonce="${nonce}">
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      margin: 0;
      padding: 32px;
      display: flex;
      justify-content: center;
    }
    .card {
      max-width: 520px;
      width: 100%;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 8px;
      padding: 20px 24px;
      background: var(--vscode-sideBar-background);
    }
    h1 { font-size: 16px; margin: 0 0 8px; }
    p { font-size: 13px; color: var(--vscode-descriptionForeground); margin: 0 0 16px; line-height: 1.5; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    button {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      border-radius: 4px;
      padding: 6px 12px;
      cursor: pointer;
      font-size: 13px;
    }
    button.secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    button:hover { opacity: 0.92; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(name)}</h1>
    <p>This database is opened in the Datsumi Connections sidebar and Query Results panel.</p>
    <div class="actions">
      <button type="button" id="open">Open in Datsumi</button>
      <button type="button" class="secondary" id="query">New Query</button>
    </div>
  </main>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById("open").addEventListener("click", () => vscode.postMessage({ type: "open" }));
    document.getElementById("query").addEventListener("click", () => vscode.postMessage({ type: "query" }));
  </script>
</body>
</html>`;

    const open = () =>
      this.openInDatsumi(document.uri).catch((error: unknown) => {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
        return undefined;
      });
    let connection = open();
    webviewPanel.webview.onDidReceiveMessage(async (message: unknown) => {
      if (!message || typeof message !== "object" || !("type" in message)) return;
      if (message.type === "open") {
        connection = open();
      } else if (message.type === "query") {
        const connectionId = await connection;
        if (connectionId)
          await vscode.commands.executeCommand("datsumi.newQuery", { connectionId });
      }
    });
  }
}
