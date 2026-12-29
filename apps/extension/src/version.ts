// A stable's fourth number, the highest a browser takes: above every beta of its version.
const STABLE = 65_535;

export interface ManifestVersion {
  // One to four numbers: what the browser compares.
  readonly version: string;
  // What the browser shows.
  readonly version_name: string;
}

// What the manifest says of a version of Scia, as a release's tag writes it without its "v". What
// follows a "+" is shown and not compared: a build made by hand.
export function manifestVersion(version: string): ManifestVersion {
  const [, numbers, beta] = /^(\d+\.\d+\.\d+)(?:-beta\.(\d+))?(?:\+[\w.-]+)?$/.exec(version) ?? [];
  const fourth = beta === undefined ? STABLE : Number(beta);
  if (numbers === undefined || (beta !== undefined && fourth >= STABLE)) {
    throw new Error(`Not a version of Scia: ${version}`);
  }
  return { version: `${numbers}.${String(fourth)}`, version_name: version };
}
