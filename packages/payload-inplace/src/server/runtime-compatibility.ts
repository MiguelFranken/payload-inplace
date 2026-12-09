import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** Payload 3.94 and 3.95 patch releases keep the private handler and schema-cache contract used here. */
const supportedPayloadLine = /^3\.9[45]\.\d+$/;
/** Next 16.4.6 and the 16.5 patch line keep the server-function handler contract the bridge aliases. */
const supportedNextLine = /^(?:16\.4\.6|16\.5\.\d+)$/;

/** Private native handlers and schema caches have a narrower contract than semver.
 * Payload, UI and Payload Next must be one exact aligned version from the 3.94.x or 3.95.x line.
 * Reject a mismatched host during Next configuration, before an opaque field/render failure.
 */
export function assertNativeVersions(
  versions: Readonly<
    Record<"payload" | "@payloadcms/ui" | "@payloadcms/next" | "next", string>
  >,
): void {
  const payload = versions.payload;
  if (!supportedPayloadLine.test(payload))
    throw Error(
      `payload-inplace: unsupported payload@${payload}; expected 3.94.x or 3.95.x. Keep the supported Payload/Next packages aligned before enabling the native editor bridge.`,
    );
  if (!supportedNextLine.test(versions.next))
    throw Error(
      `payload-inplace: unsupported next@${versions.next}; expected 16.4.6 or 16.5.x. Keep the supported Payload/Next packages aligned before enabling the native editor bridge.`,
    );
  const expected = {
    "@payloadcms/ui": payload,
    "@payloadcms/next": payload,
  } as const;
  for (const [name, pin] of Object.entries(expected)) {
    const actual = versions[name as keyof typeof expected];
    if (actual !== pin)
      throw Error(
        `payload-inplace: unsupported ${name}@${actual}; expected ${pin}. Keep the supported Payload/Next packages aligned before enabling the native editor bridge.`,
      );
  }
}

/** Read package ownership from a resolved public entry. Package.json is not a
 * supported export in Payload v3, so do not assume a package.json subpath works.
 */
export function nativePackageVersion(entry: string, name: string): string {
  for (
    let directory = dirname(entry);
    directory !== dirname(directory);
    directory = dirname(directory)
  ) {
    const file = join(directory, "package.json");
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8")) as {
      name?: unknown;
      version?: unknown;
    };
    if (pkg.name === name && typeof pkg.version === "string")
      return pkg.version;
  }
  throw Error(
    `payload-inplace: cannot identify installed ${name} from its public entry`,
  );
}
