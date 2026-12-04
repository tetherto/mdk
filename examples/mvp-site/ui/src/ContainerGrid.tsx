import { useMemo } from "react";

import { getHashrateString, MetricCard, SingleStatCard } from "@tetherto/mdk-react-devkit/domain";
import { Badge, EmptyState, LabeledCard, Typography } from "@tetherto/mdk-react-devkit/primitives";

import type { Container, Miner } from "./types";
import { isMinerOnline } from "./utils";

type Tile = { miner: Miner; slot: string | null };
type Group = { key: string; pdu: string | null; tiles: Tile[] };

// One group per PDU the layout places miners on, in the container's order, then
// one unlabelled group for the miners it could not place (no PDU declared for them).
// Empty sockets are left out: the grid shows miners, not the PDU wiring.
function layoutGroups(container: Container, miners: Miner[]): Group[] {
  if (!container.layout) return [{ key: "unplaced", pdu: null, tiles: miners.map((miner) => ({ miner, slot: null })) }];
  const byId = new Map(miners.map((m) => [m.deviceId, m]));
  const groups: Group[] = [];
  for (const p of container.layout.pdus) {
    const tiles = p.sockets.flatMap((s) => {
      const miner = s.minerId ? byId.get(s.minerId) : undefined;
      return miner ? [{ miner, slot: s.socket }] : [];
    });
    if (tiles.length > 0) groups.push({ key: `pdu-${p.pdu}`, pdu: p.pdu, tiles });
  }
  // An unplaced miner has no PDU socket. A socket without a PDU (a plain rack
  // slot, '3') is still its slot; any other pos only orders the group.
  const unplaced = [...container.layout.unplaced]
    .sort((a, b) => (a.pos ?? "").localeCompare(b.pos ?? "", undefined, { numeric: true }))
    .flatMap((u) => {
      const miner = byId.get(u.minerId);
      return miner ? [{ miner, slot: u.reason === "no_pdu" ? u.pos : null }] : [];
    });
  if (unplaced.length > 0) groups.push({ key: "unplaced", pdu: null, tiles: unplaced });
  return groups;
}

export function ContainerGrid({ container, miners }: { container: Container; miners: Miner[] }) {
  const groups = useMemo(() => layoutGroups(container, miners), [container, miners]);
  const onlineCount = miners.filter(isMinerOnline).length;
  const isOnline = container.operatingStatus === "online";

  return (
    <section className="site-container">
      <div className="site-container__head">
        <Typography variant="heading3">{container.id}</Typography>
        <Badge status={isOnline ? "success" : "error"} text={container.operatingStatus} />
      </div>

      {/* The summary was one run-on Typography line that wrapped mid-phrase.
          MetricCard is what the rest of the app shows a figure with. */}
      <div className="site-container__summary" data-testid={`container-summary-${container.id}`}>
        <MetricCard label="Miners online" value={`${onlineCount} / ${miners.length}`} unit="" />
        <MetricCard label="Power" value={(container.powerW / 1000).toFixed(1)} unit="kW" />
        <MetricCard label="Inlet temp" value={container.inletTempC.toFixed(1)} unit="°C" />
        <MetricCard label="Ambient temp" value={container.ambientTempC.toFixed(1)} unit="°C" />
      </div>

      {miners.length === 0 ? (
        <EmptyState description="No miners linked to this container." size="sm" />
      ) : (
        <div className="site-container__groups" data-testid={`container-grid-${container.id}`}>
          {groups.map(({ key, pdu, tiles }) => (
            <div className="site-container__group" key={key}>
              {pdu === null ? null : <Typography variant="caption">PDU {pdu}</Typography>}
              <div className="site-container__miners">
                {tiles.map(({ miner: m, slot }) => (
                  <div key={m.deviceId} data-testid={`miner-tile-${m.deviceId}`}>
                    <LabeledCard
                      isFullHeight
                      label={
                        <span className="site-container__miner-label">
                          {m.code}
                          {slot ? ` · ${pdu === null ? "Slot" : "Socket"} ${slot}` : null}
                          <Badge status={isMinerOnline(m) ? "success" : "error"} text={m.status} />
                        </span>
                      }
                    >
                      <div className="site-container__miner-metrics">
                        <SingleStatCard variant="compact" name="Hash rate" value={getHashrateString(m.hashrateMhs)} />
                        <SingleStatCard variant="compact" name="Power" value={m.powerW.toFixed(0)} unit="W" />
                        <SingleStatCard variant="compact" name="Temp" value={m.temperature.toFixed(0)} unit="°C" />
                      </div>
                    </LabeledCard>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
