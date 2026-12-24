import { mkdir, stat } from 'node:fs/promises';

// Makes the folder, and those above it, when it is not there. On Windows the root of a drive or of
// a share refuses to be made (`EPERM`) though it is there (#522): a refusal counts only where no
// folder stands.
export async function makeFolder(path: string): Promise<void> {
  try {
    await mkdir(path, { recursive: true });
  } catch (error) {
    const standing = await stat(path).catch(() => undefined);
    if (standing?.isDirectory() !== true) throw error;
  }
}
