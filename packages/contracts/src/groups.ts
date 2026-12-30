import { z } from 'zod';

// The files one link opened into (#214) — a magnet of two files or more, the files chosen from a
// file host's folder, a Bunkr album of two files or more — or that one press of "Download all" in the
// extension sent from a page (#940), to be shown as one row (#214).
export const groupSchema = z.object({
  id: z.string(),
  // Its folder's name.
  name: z.string(),
});
export type Group = z.infer<typeof groupSchema>;

// Where a group's files are, for main to open: the engine knows it, the page never does.
export const groupFolderSchema = z.object({ directory: z.string().min(1) });
export type GroupFolder = z.infer<typeof groupFolderSchema>;
