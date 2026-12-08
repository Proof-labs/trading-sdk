import { readFileSync } from "node:fs";

const { version: manifestVersion } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);
const baseVersion = readFileSync(
  new URL("../npm-next-base", import.meta.url),
  "utf8",
).trim();
const { RUN_NUMBER } = process.env;
const stableVersion = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

if (
  !stableVersion.test(manifestVersion) ||
  !stableVersion.test(baseVersion) ||
  !/^[1-9][0-9]*$/.test(RUN_NUMBER ?? "")
) {
  throw new Error(
    "Expected stable manifest and preview base versions and a positive CI run number",
  );
}

const manifestParts = manifestVersion.split(".").map(BigInt);
const baseParts = baseVersion.split(".").map(BigInt);
const firstDifference = baseParts.findIndex(
  (part, index) => part !== manifestParts[index],
);
if (
  firstDifference === -1 ||
  baseParts[firstDifference] < manifestParts[firstDifference]
) {
  throw new Error(
    `Update .github/npm-next-base: ${baseVersion} must be ahead of ${manifestVersion}`,
  );
}

console.log(`${baseVersion}-next.${RUN_NUMBER}`);
