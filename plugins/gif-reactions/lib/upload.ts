import { experimental_showErrorToast, type PluginRpcClient } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { LocalGif, rpcContract } from "@/server";

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const GIF_MIME_TYPES = new Set(["video/mp4", "image/gif", "video/webm"]);
const GIF_EXTENSION = /\.(mp4|gif|webm)$/i;

export function isGifMimeType(type: string): boolean {
  return GIF_MIME_TYPES.has(type.toLowerCase());
}

export function isGifFile(file: { name: string; type: string }): boolean {
  return isGifMimeType(file.type) || GIF_EXTENSION.test(file.name);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Saves files to the library and returns what was saved; failures are reported in toasts. */
export async function saveGifFiles(
  rpc: PluginRpcClient<typeof rpcContract>,
  files: readonly File[],
): Promise<LocalGif[]> {
  const saved: LocalGif[] = [];
  for (const file of files) {
    if (!isGifFile(file)) {
      toast.error(`"${file.name}" is not an MP4, GIF or WebM file.`);
      continue;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error(`"${file.name}" is larger than 20 MB.`);
      continue;
    }
    try {
      const { item } = await rpc.call("local_upload", {
        filename: file.name,
        mimeType: file.type || undefined,
        base64: arrayBufferToBase64(await file.arrayBuffer()),
      });
      saved.push(item);
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: `Failed to save "${file.name}"` });
    }
  }
  return saved;
}
