import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const titles = [
  "manhattan",
  "bronx",
  "brooklyn",
  "queens",
  "westchester",
].flatMap((r) =>
  JSON.parse(readFileSync("data/" + r + "-stage.json"))
    .elements.map((e) => e.tags.wikimedia_commons)
    .filter((v) => v?.startsWith("File:")),
);
if (titles.length)
  execFileSync("curl", [
    "-fsSL",
    "-A",
    "ThirdPlace/1.0 (NY local discovery)",
    "https://commons.wikimedia.org/w/api.php?" +
      new URLSearchParams({
        action: "query",
        format: "json",
        prop: "imageinfo",
        iiprop: "url|extmetadata",
        iiurlwidth: "640",
        titles: titles.join("|"),
      }),
    "-o",
    "data/photos-stage.json",
  ]);
