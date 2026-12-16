export const MIN_WRANGLER: readonly [number, number, number] = [4, 74, 0];

export function parseWranglerVersion(text: string): [number, number, number] | undefined {
  const match = /(?:^|[^0-9.])(\d+)\.(\d+)\.(\d+)(?![0-9])/.exec(text);
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function supportedWranglerVersion(version: readonly [number, number, number]): boolean {
  const [major, minor, patch] = version;
  const [minMajor, minMinor, minPatch] = MIN_WRANGLER;
  if (major !== minMajor) return major > minMajor;
  if (minor !== minMinor) return minor > minMinor;
  return patch >= minPatch;
}
