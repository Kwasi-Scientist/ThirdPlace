import { execFileSync } from "node:child_process";
for (const [region, id] of Object.entries({
  brooklyn: 3600369518,
  westchester: 3601838027,
  manhattan: 3602552485,
  queens: 3600369519,
  bronx: 3602552450,
})) {
  if (process.argv.length > 2 && !process.argv.includes(region)) continue;
  const query =
    '[out:json][timeout:120];area(ID)->.a;(nwr(area.a)["amenity"~"^(library|cafe|community_centre|coworking_space)$"]["name"];nwr(area.a)["leisure"="park"]["name"];nwr(area.a)["shop"="books"]["name"];nwr(area.a)["office"="coworking"]["name"];nwr(area.a)["place"="square"]["name"];);out center;'.replace(
      "ID",
      id,
    );
  execFileSync(
    "curl",
    [
      "-fsSL",
      "--retry",
      "2",
      "-A",
      "ThirdPlace/1.0 (Brooklyn local discovery project)",
      "https://overpass-api.de/api/interpreter?data=" +
        encodeURIComponent(query),
      "-o",
      "data/" + region + "-stage.json",
    ],
    { stdio: "inherit" },
  );
}
