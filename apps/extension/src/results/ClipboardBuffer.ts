const clipboardLimit = 64 * 1024 * 1024;

function checkedSize(text: string, previous: number, limit: number): number {
  const size = previous + Buffer.byteLength(text);
  if (size > limit)
    throw new Error(
      "The selection exceeds the 64 MiB clipboard budget. Nothing was copied. Narrow the query or export the data.",
    );
  return size;
}

/** Webview message lengths are measured in UTF-16 code units, not UTF-8 bytes. */
export async function copySelection(
  text: string,
  clipboard: { writeText(value: string): PromiseLike<void> },
): Promise<void> {
  checkedSize(text, 0, clipboardLimit);
  await clipboard.writeText(text);
}

/** Count the UTF-8 bytes that will actually reach the clipboard, including framing. */
export class ClipboardBuffer {
  private readonly parts: string[] = [];
  private bytes = 0;

  constructor(private readonly limit = clipboardLimit) {}

  append(text: string): void {
    this.bytes = checkedSize(text, this.bytes, this.limit);
    this.parts.push(text);
  }

  toString(): string {
    return this.parts.join("");
  }
}
