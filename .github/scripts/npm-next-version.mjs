import { readFileSync } from "node:fs";

const { version: manifestVersion } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);
const { BASE_VERSION, RUN_NUMBER } = process.env;
const stableVersion = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

if (
  !stableVersion.test(manifestVersion) ||
  !stableVersion.test(BASE_VERSION ?? "") ||
  !/^[1-9][0-9]*$/.test(RUN_NUMBER ?? "")
) {
  throw new Error(
    "Expected stable manifest and preview base versions and a positive CI run number",
  );
}

const manifestParts = manifestVersion.split(".").map(BigInt);
const baseParts = BASE_VERSION.split(".").map(BigInt);
const firstDifference = baseParts.findIndex(
  (part, index) => part !== manifestParts[index],
);
if (
  firstDifference === -1 ||
  baseParts[firstDifference] < manifestParts[firstDifference]
) {
  throw new Error(
    `Preview base ${BASE_VERSION} must be ahead of ${manifestVersion}`,
  );
}

console.log(`${BASE_VERSION}-next.${RUN_NUMBER}`);
