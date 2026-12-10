import { WanderlogError } from "../errors.js";

export type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

export function textResult(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

export function errorResult(err: unknown): ToolResult {
  const text =
    err instanceof WanderlogError
      ? err.toUserMessage()
      : `Unexpected error: ${(err as Error).message}`;
  return { content: [{ type: "text", text }], isError: true };
}
