import { execFileSync } from "node:child_process";
execFileSync("curl", [
  "-fsSL",
  "https://raw.githubusercontent.com/plotly/datasets/master/geojson-counties-fips.json",
  "-o",
  "data/counties-stage.json",
]);
for (const [file, domain, id, select, where] of [
  [
    "county",
    "health.data.ny.gov",
    "cnih-y5dw",
    "facility,facility_address,city,zip_code,location1,nys_health_operation_id,date,permit_expiration_date",
    "county='WESTCHESTER'",
  ],
  [
    "city",
    "data.cityofnewyork.us",
    "43nn-pn8j",
    "distinct boro,zipcode,phone,camis,dba,building,street,latitude,longitude,inspection_date,action",
    "boro in ('Brooklyn','Queens','Manhattan','Bronx') AND cuisine_description='Coffee/Tea'",
  ],
]) {
  const params = new URLSearchParams({
    $select: select,
    $where: where,
    $limit: 50000,
  });
  execFileSync(
    "curl",
    [
      "-fsSL",
      "--retry",
      "2",
      "https://" + domain + "/resource/" + id + ".json?" + params,
      "-o",
      "data/" + file + "-stage.json",
    ],
    { stdio: "inherit" },
  );
}
