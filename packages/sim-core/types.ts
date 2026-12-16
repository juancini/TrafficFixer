export interface Vec2 {
  x: number;
  y: number;
}

export type NodeControlType = 'uncontrolled' | 'signal' | 'yield' | 'roundabout';

export type HighwayClass =
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'residential'
  | 'roundabout'
  | 'tunnel';

export type LaneRole = 'general' | 'bus';

export interface LaneSpec {
  role: LaneRole;
}

export interface SignalPhase {
  id: string;
  /** Segment IDs whose incoming approaches have green during this phase. */
  greenSegmentIds: number[];
  durationSec: number;
  minGreenSec: number;
  maxGreenSec: number;
}

export interface SignalPlan {
  phases: SignalPhase[];
  yellowSec: number;
  allRedSec: number;
  actuated: boolean;
}

export interface SignalRuntimeState {
  phaseIndex: number;
  state: 'green' | 'yellow' | 'all_red';
  elapsedInState: number;
}

export interface RoadNode {
  id: number;
  x: number;
  y: number;
  control: NodeControlType;
  layer: number;
  isPortal: boolean;
  signalPlan?: SignalPlan;
  label?: string;
}

export interface RoadSegment {
  id: number;
  name: string;
  startNodeId: number;
  endNodeId: number;
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
  forwardLanes: LaneSpec[];
  backwardLanes: LaneSpec[];
  speedLimit: number; // m/s
  highwayClass: HighwayClass;
  isRoundabout: boolean;
  layer: number;
  laneWidth: number;
}

export type TravelDir = 1 | -1; // 1 = start->end, -1 = end->start

export type TurnKind = 'straight' | 'right' | 'left' | 'uturn';

export interface TurnOverrideKey {
  nodeId: number;
  fromSegmentId: number;
  fromLaneIndex: number;
  toSegmentId: number;
  toLaneIndex: number;
}

export interface RoadNetworkData {
  originLat: number;
  originLon: number;
  nextNodeId: number;
  nextSegmentId: number;
  nodes: RoadNode[];
  segments: RoadSegment[];
  /** Disabled or explicitly enabled turn connection keys: `${nodeId}:${fromSeg}:${fromLane}->${toSeg}:${toLane}` */
  turnOverrides: Record<string, boolean>;
}

export interface ArcSample {
  s: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
}

export interface CompiledLane {
  id: number;
  segmentId: number;
  dir: TravelDir;
  laneIndex: number;
  role: LaneRole;
  fromNodeId: number;
  toNodeId: number;
  speedLimit: number;
  isRoundabout: boolean;
  layer: number;
  length: number;
  samples: ArcSample[];
  startSetback: number;
  endSetback: number;
  /** EMA observed travel time (seconds) for dynamic routing */
  emaTravelTime: number;
  /** Outgoing turn connection IDs from this lane */
  outgoingTurnIds: number[];
  /** Incoming turn connection IDs into this lane */
  incomingTurnIds: number[];
  /** Adjacent left/right lane IDs on the same segment & direction (for MOBIL) */
  leftAdjLaneId: number | null;
  rightAdjLaneId: number | null;
}

export interface ConflictPoint {
  otherTurnId: number;
  myS: number;
  otherS: number;
  /** True if this turn must yield to `otherTurnId` when both have green / uncontrolled */
  yieldsToOther: boolean;
}

export interface TurnConnection {
  id: number;
  key: string;
  nodeId: number;
  fromLaneId: number;
  toLaneId: number;
  fromSegmentId: number;
  toSegmentId: number;
  fromLaneIndex: number;
  toLaneIndex: number;
  turnKind: TurnKind;
  enabled: boolean;
  length: number;
  samples: ArcSample[];
  conflicts: ConflictPoint[];
}

export interface CompiledGraph {
  lanes: CompiledLane[];
  laneById: Map<number, CompiledLane>;
  turns: TurnConnection[];
  turnById: Map<number, TurnConnection>;
  turnsByNodeId: Map<number, TurnConnection[]>;
  lanesBySegmentDir: Map<string, CompiledLane[]>;
  portalLaneIds: number[];
  sinkLaneIds: number[];
  /** Diagnostic count of disconnected components / dead ends */
  deadEndNodeIds: number[];
}

export type VehicleKind = 'car' | 'bus';

export interface Vehicle {
  id: number;
  kind: VehicleKind;
  length: number;
  desiredSpeed: number;
  maxAccel: number;
  comfortDecel: number;
  /** Current position in graph: either on a lane or traversing an intersection turn */
  onTurn: boolean;
  laneId: number;
  turnId: number;
  s: number;
  speed: number;
  accel: number;
  /** Planned sequence of lane IDs from current lane to destination lane */
  routeLaneIds: number[];
  routeIndex: number;
  destLaneId: number;
  spawnTime: number;
  waitTime: number;
  lastRerouteTime: number;
  laneChangeCooldown: number;
  /** Smooth lateral animation offset (meters) after a lane change */
  visualLatOffset: number;
  x: number;
  y: number;
  heading: number;
}

export interface SimTelemetry {
  simTime: number;
  activeVehicles: number;
  completedTrips: number;
  avgTripTimeSec: number;
  avgWaitSec: number;
  throughputPerMin: number;
  gridlockCount: number;
  rerouteCount: number;
  /** Average speed ratio per segmentId (0 = jammed, 1 = freeflow) */
  segmentCongestion: Record<number, number>;
  /** Queue length (stopped vehicles) per segmentId */
  segmentQueues: Record<number, number>;
}

export interface BenchmarkSnapshot {
  id: string;
  label: string;
  seed: number;
  durationSec: number;
  completedTrips: number;
  avgTripTimeSec: number;
  avgWaitSec: number;
  throughputPerMin: number;
  activeAtEnd: number;
  gridlockCount: number;
  timestamp: number;
}

export type EditorTool =
  | 'inspect'
  | 'draw_road'
  | 'curve_node'
  | 'split_road'
  | 'lane_connector'
  | 'signal_editor'
  | 'bulldoze';
