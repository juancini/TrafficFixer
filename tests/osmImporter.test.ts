import { describe, expect, it } from 'vitest';
import plazaEspanaRaw from '../data/plaza_espana.road.json';
import { buildCompiledGraph } from '../packages/sim-core/graphBuilder.ts';
import { importOsmToRoadNetwork, type RawOsmExtract } from '../packages/sim-core/osmImporter.ts';
import { SimEngine } from '../packages/sim-core/simEngine.ts';

describe('Córdoba Plaza España OSM Importer', () => {
  it('imports real OSM ways into editable Bezier segments, roundabout, tunnel, and signals', () => {
    const net = importOsmToRoadNetwork(plazaEspanaRaw as RawOsmExtract);

    expect(net.nodes.length).toBeGreaterThan(30);
    expect(net.segments.length).toBeGreaterThan(50);

    const roundaboutSegs = net.segments.filter((s) => s.isRoundabout);
    expect(roundaboutSegs.length).toBeGreaterThanOrEqual(4);

    const tunnelSegs = net.segments.filter((s) => s.layer < 0);
    expect(tunnelSegs.length).toBeGreaterThanOrEqual(1);
    expect(tunnelSegs.some((s) => s.name.includes('Túnel'))).toBe(true);

    const signalNodes = net.nodes.filter((n) => n.control === 'signal');
    expect(signalNodes.length).toBeGreaterThanOrEqual(3);

    const portalNodes = net.nodes.filter((n) => n.isPortal);
    expect(portalNodes.length).toBeGreaterThanOrEqual(6);

    const compiled = buildCompiledGraph(net);
    expect(compiled.lanes.length).toBeGreaterThan(80);
    expect(compiled.turns.length).toBeGreaterThan(80);
    expect(compiled.portalLaneIds.length).toBeGreaterThan(4);
  });

  it('simulates 90 seconds of Plaza España traffic cleanly with completed trips', () => {
    const net = importOsmToRoadNetwork(plazaEspanaRaw as RawOsmExtract);
    const sim = new SimEngine(net, { demandRatePerSec: 4.0, maxVehicles: 250 });

    for (let i = 0; i < 1800; i++) {
      sim.step(0.05);
    }

    const tel = sim.getTelemetry();
    expect(tel.activeVehicles).toBeGreaterThan(15);
    expect(tel.completedTrips).toBeGreaterThan(5);
    for (const v of sim.vehicles) {
      expect(Number.isFinite(v.x)).toBe(true);
      expect(Number.isFinite(v.y)).toBe(true);
      expect(v.speed).toBeGreaterThanOrEqual(0);
    }
  });
});
