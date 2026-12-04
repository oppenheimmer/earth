/**
 * Builds the 10m detail meshes off the main thread.
 *
 * wind.js fetches world-atlas countries-10m once, the first time the view settles past
 * DETAIL_ZOOM, and rebuilds its idle meshes from it. Measured in Chromium on the 3.7 MB
 * topology, that build used to cost 376 ms of straight-line CPU:
 *
 *     JSON.parse             107 ms
 *     topojson.merge          90 ms
 *     d3.geoArea ring fix    122 ms
 *     mesh coast              48 ms
 *     mesh borders             9 ms
 *
 * and inline it is 437 ms during which a 16 ms heartbeat gets zero ticks — a hard freeze,
 * landing immediately after a zoom gesture, which is the worst possible moment for one.
 * None of it touches the DOM, so all of it belongs here. Through this Worker the same
 * heartbeat's worst tick is 17 ms: the page stays interactive throughout.
 *
 * The merge and the ring fix are gone now, and with them the ~80 ms d3 import the ring fix
 * needed. objects.land is that merge already (world-atlas builds it so), and the three rings
 * it ships wound backwards were rewound once in the file itself — test/topology.test.mjs
 * holds it to that — so the land is a plain decode.
 *
 * What it costs is latency, and honestly: the result arrives well over a second after the
 * request rather than the inline 0.44 s. Most of that is structured-clone serialisation of
 * the three GeoJSON objects, which are millions of two-element coordinate arrays and about
 * the worst shape a clone can be handed. That trade is the right way round for this
 * particular asset: the globe is already drawn in 50m detail and stays interactive, and the
 * 10m lines are a progressive sharpening nobody is blocked on. It would be the wrong way
 * round for anything on the boot path.
 *
 * wind.js keeps its original inline path as a fallback — Workers cannot be constructed from
 * file:, which is a documented way to run this site.
 */
importScripts("../libs/topojson-client.min.js");

onmessage = function (e) {
    fetch(e.data.url).then(function (r) {
        if (!r.ok) throw new Error("countries 10m: HTTP " + r.status);
        return r.json();
    }).then(function (c10) {
        // Identical, coordinate for coordinate, to merging the countries and reversing every
        // polygon that claimed more than half the sphere — which is what this used to do.
        var land = topojson.feature(c10, c10.objects.land.geometries[0]).geometry;
        postMessage({
            coast: topojson.mesh(c10, c10.objects.land),
            borders: topojson.mesh(c10, c10.objects.countries, function (a, b) { return a !== b; }),
            land: land
        });
    }).catch(function (err) {
        postMessage({error: err.message});
    });
};
