import { expect, it, vi } from "vitest";

import { ClipboardBuffer, copySelection } from "./ClipboardBuffer";

it("counts JSON framing, line breaks and multibyte values across pages", () => {
  const buffer = new ClipboardBuffer(Buffer.byteLength('["é",\n"猫"]'));
  buffer.append('["é"');
  buffer.append(',\n"猫"');
  buffer.append("]");
  expect(buffer.toString()).toBe('["é",\n"猫"]');
  expect(() => buffer.append(" ")).toThrow(/64 MiB/);
});

it("refuses an oversized multibyte selection before touching the clipboard", async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>();
  await expect(copySelection("猫".repeat(22_369_622), { writeText })).rejects.toThrow(/64 MiB/);
  expect(writeText).not.toHaveBeenCalled();
});
