import { Directory, File, Paths } from "expo-file-system";

/**
 * Where a spoken shift note waits until the agency has it: a folder in the app's private cache.
 * Nothing else can read it, it never goes to a photo library or a share sheet, and each file is
 * deleted the moment the server confirms it (or on sign-out). The cache can be purged by the
 * operating system under storage pressure; a clip lost that way is reported, never silently skipped.
 */

const DIR = "voice-queue";

function folder(): Directory {
  const d = new Directory(Paths.cache, DIR);
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

/** Moves a fresh recording out of the recorder's temp path into the queue folder. */
export function keepRecording(tempUri: string, clientEventId: string): string {
  const src = new File(tempUri);
  const dest = new File(folder(), `${clientEventId}.m4a`);
  if (dest.exists) dest.delete();
  src.move(dest);
  return dest.uri;
}

export function clipExists(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

export function deleteClip(uri: string): void {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // Already gone; nothing to clean.
  }
}

/** Sign-out: every clip, sent or not. */
export function deleteAllClips(): void {
  try {
    const d = new Directory(Paths.cache, DIR);
    if (d.exists) d.delete();
  } catch {
    // Nothing to remove.
  }
}
