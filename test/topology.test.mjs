// Premises the map code takes on trust, checked against the shipped files.
//
// wind.js and js/detail-worker.js decode each topology's objects.land as the land polygon
// instead of merging objects.countries and repairing ring winding at runtime. That is only
// the same picture while world-atlas keeps building land as that merge, and while the three
// 10m rings it ships wound backwards stay rewound in public/data/countries-10m.json. A
// fresh copy of the upstream file would bring them back, and d3-geo reads a backwards ring
// as "the sphere minus the ring": the ocean layers' charcoal fill floods the whole globe.
// Rewind such a polygon by reversing each of its rings' arc lists and complementing every
// index (i → ~i) inside objects.land.
//
// orthoInverter (wind.js) stands in for projection.invert on every rendered pixel, so it
// is held to d3's own answer here, limb and off-disc annulus included.
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const d3 = require("../public/libs/d3.v7.min.js");
const topojson = require("../public/libs/topojson-client.min.js");
const τ = 2 * Math.PI;

async function topology(name) {
    return JSON.parse(await readFile(new URL(`../public/data/${name}`, import.meta.url), "utf8"));
}

for (const name of ["countries-110m.json", "countries-50m.json", "countries-10m.json"]) {
    test(`${name}: land is the countries merge, with no ring wound backwards`, async () => {
        const t = await topology(name);
        assert.equal(t.objects.land.geometries.length, 1);
        const land = topojson.feature(t, t.objects.land.geometries[0]).geometry;
        assert.equal(land.type, "MultiPolygon");

        const backwards = land.coordinates.filter(p => d3.geoArea({type: "Polygon", coordinates: p}) > τ);
        assert.equal(backwards.length, 0, "a land polygon claims more than half the sphere");

        // The merge, with exactly the repair the page used to apply at runtime.
        const merged = topojson.merge(t, t.objects.countries.geometries);
        for (const poly of merged.coordinates) {
            if (d3.geoArea({type: "Polygon", coordinates: poly}) > τ) poly.forEach(ring => ring.reverse());
        }
        assert.deepEqual(land, merged);
    });
}

test("orthoInverter agrees with projection.invert, on the disc and past the limb", async () => {
    const wind = await readFile(new URL("../public/js/wind.js", import.meta.url), "utf8");
    const start = wind.indexOf("    function orthoInverter() {");
    const end = wind.indexOf("\n    }\n", start) + 7;
    assert.ok(start > 0 && end > start, "orthoInverter not found in wind.js");
    const projection = d3.geoOrthographic().clipAngle(90).precision(0.5);
    const scope = vm.createContext({d3, projection, Math});
    vm.runInContext(wind.slice(start, end), scope);

    let random = 12345;   // fixed sequence: a failure must reproduce
    const next = () => (random = (random * 1103515245 + 12345) % 2147483648) / 2147483648;
    const out = [0, 0];
    for (let trial = 0; trial < 30; trial++) {
        const r = 50 + next() * 6000;
        projection.rotate([next() * 360 - 180, next() * 180 - 90, trial % 3 ? 0 : next() * 40 - 20])
            .scale(r).translate([300 + next() * 600, 200 + next() * 400]);
        const invert = scope.orthoInverter();
        const [tx, ty] = projection.translate();
        for (let k = 0; k < 2000; k++) {
            const a = next() * τ, d = r * Math.sqrt(next()) * 1.003;   // a sliver past the limb too
            const x = tx + d * Math.cos(a), y = ty + d * Math.sin(a);
            const want = projection.invert([x, y]);
            invert(x, y, out);
            let dλ = Math.abs(want[0] - out[0]);
            if (dλ > 180) dλ = 360 - dλ;
            const error = Math.max(dλ * Math.cos(want[1] * Math.PI / 180), Math.abs(want[1] - out[1]));
            assert.ok(error < 1e-9, `off by ${error}° at (${x}, ${y}), rotate ${projection.rotate()}, scale ${r}`);
        }
    }
});
