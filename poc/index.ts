import { mkdirSync, writeFileSync } from "node:fs";
import {
  GeoRoutesClient,
  CalculateIsolinesCommand,
  CalculateRouteMatrixCommand,
} from "@aws-sdk/client-geo-routes";
import { fromIni } from "@aws-sdk/credential-providers";
import * as turf from "@turf/turf";

const REGION = "ap-south-1";
const PROFILE = process.env.AWS_PROFILE ?? "careradius";

// [lon, lat]
const MANINAGAR: [number, number] = [72.6006, 22.9961]; // caregiver
const PRAHLAD_NAGAR: [number, number] = [72.5075, 23.0120]; // candidate home A
const SOLA_HOSPITAL: [number, number] = [72.5075, 23.0775]; // hospital near SG Highway / Sola (approx.)
const BOPAL_HOME: [number, number] = [72.4640, 23.0330]; // candidate home B

const client = new GeoRoutesClient({ region: REGION, credentials: fromIni({ profile: PROFILE }) });
mkdirSync("output", { recursive: true });

function summarizeIsoline(res: any, label: string) {
  const status = res.$metadata.httpStatusCode;
  const polygons: number[][][][] = [];
  for (const iso of res.Isolines ?? []) {
    for (const g of iso.Geometries ?? []) if (g.Polygon) polygons.push(g.Polygon);
  }
  let areaKm2 = 0;
  for (const rings of polygons) areaKm2 += turf.area(turf.polygon(rings)) / 1e6;
  return { label, status, polygons: polygons.length, areaKm2 };
}

async function main() {
  const t0 = Date.now();
  const results: string[] = [];

  // 1. Origin-based: caregiver -> home, 15 min car
  const r1 = await client.send(
    new CalculateIsolinesCommand({
      Origin: MANINAGAR,
      Thresholds: { Time: [15 * 60] },
      TravelMode: "Car",
      IsolineGeometryFormat: "Simple",
    }),
  );
  writeFileSync("output/isoline-origin.json", JSON.stringify(r1, null, 2));
  const s1 = summarizeIsoline(r1, "Isoline (Origin) Maninagar, 15 min car");

  // 2. Destination-based: home -> hospital, 10 min car
  const r2 = await client.send(
    new CalculateIsolinesCommand({
      Destination: SOLA_HOSPITAL,
      Thresholds: { Time: [10 * 60] },
      TravelMode: "Car",
      IsolineGeometryFormat: "Simple",
    }),
  );
  writeFileSync("output/isoline-destination.json", JSON.stringify(r2, null, 2));
  const s2 = summarizeIsoline(r2, "Isoline (Destination) Sola hospital, 10 min car");

  // 3. Matrix: 2 homes x 2 anchors
  const homes = [
    { name: "Prahlad Nagar", pos: PRAHLAD_NAGAR },
    { name: "Bopal", pos: BOPAL_HOME },
  ];
  const anchors = [
    { name: "Maninagar (caregiver)", pos: MANINAGAR },
    { name: "Sola hospital", pos: SOLA_HOSPITAL },
  ];
  const r3 = await client.send(
    new CalculateRouteMatrixCommand({
      Origins: homes.map((h) => ({ Position: h.pos })),
      Destinations: anchors.map((a) => ({ Position: a.pos })),
      RoutingBoundary: { Unbounded: true },
      TravelMode: "Car",
    }),
  );
  writeFileSync("output/route-matrix.json", JSON.stringify(r3, null, 2));

  console.log(`\n=== Amazon Location Routes v2 PoC (${REGION}, profile ${PROFILE}) ===`);
  for (const s of [s1, s2]) {
    console.log(`\n${s.label}`);
    console.log(`  HTTP status : ${s.status}`);
    console.log(`  Polygons    : ${s.polygons}`);
    console.log(`  Area (Turf) : ${s.areaKm2.toFixed(2)} km²`);
  }
  console.log(`\nRoute matrix (Car)`);
  console.log(`  HTTP status : ${r3.$metadata.httpStatusCode}`);
  (r3.RouteMatrix ?? []).forEach((row, i) =>
    row.forEach((cell, j) => {
      const mins = cell?.Duration != null ? (cell.Duration / 60).toFixed(1) : "n/a";
      const km = cell?.Distance != null ? (cell.Distance / 1000).toFixed(1) : "n/a";
      console.log(`  ${homes[i].name.padEnd(14)} -> ${anchors[j].name.padEnd(22)} ${mins.padStart(5)} min, ${km} km`);
    }),
  );
  console.log(`\nTotal execution time: ${((Date.now() - t0) / 1000).toFixed(2)} s`);
  console.log(`Raw responses saved to poc/output/ (gitignored)\n`);
}

main().catch((e) => {
  console.error("PoC failed:", e.name, e.message);
  process.exit(1);
});

