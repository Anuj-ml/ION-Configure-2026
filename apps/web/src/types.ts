export type CityId = 'bengaluru' | 'mumbai';
export type ViewId = 'map' | 'waves' | 'twin' | 'dag';

export interface ManifestProgress {
  stops_done: number;
  stops_total: number;
}

export interface VehicleTwin {
  vehicle_id: string;
  city: CityId;
  event_ts_ms: number;
  lat: number;
  lon: number;
  heading: number;
  speed_kmh: number;
  avg_speed_kmh?: number;
  soc_pct: number;
  soh_pct: number;
  usable_kwh: number;
  naive_range_km: number;
  effective_range_km: number;
  live_wh_per_km: number;
  drain_breakdown_wh_km: {
    base_drive: number;
    ac_thermal: number;
    traffic_grade: number;
    driver_aggression: number;
  };
  driver_aggression_score: number;
  pack_temp_c: number;
  impedance_proxy_mohm: number;
  remaining_route_km: number;
  detour_km: number;
  hazard_ahead?: boolean;
  manifest_deficit_kwh: number;
  shortfall_km?: number;
  breach_eta_min?: number | null;
  manifest_progress?: ManifestProgress;
  stops_at_risk: string[];
  is_charging: boolean;
  charger_id: string | null;
  status: 'NOMINAL' | 'DEFICIT_RISK' | 'CHARGING';
}

export interface HazardEvidence {
  vehicle_id: string;
  ts_ms: number;
  z_shock_g: number;
  abs_active: boolean;
}

export interface HazardGeofence {
  hazard_id: string;
  h3_index: string;
  city: CityId;
  hazard_type: 'POTHOLE' | 'WATERLOGGING' | 'BRAKE_ZONE' | string;
  place_name?: string;
  confidence?: number;
  confirming_count?: number;
  evidence?: HazardEvidence[];
  clear_passes?: number;
  severity: number;
  confirming_vehicles: string[];
  spawned_ts_ms: number;
  expires_ts_ms: number;
  status: 'PENDING' | 'ACTIVE' | 'CLEARING' | 'EXPIRED' | 'EXPIRED_UNCONFIRMED';
}

export interface WaveSlot {
  vehicle_id: string;
  bay: number;
  eta_min: number;
  charge_duration_min: number;
  start_soc_pct: number;
  target_soc_pct: number;
  kwh_needed: number;
  status: 'SCHEDULED' | 'CHARGING' | 'UNPLUG_NOW';
}

export interface ChargerTruth {
  charger_id: string;
  city: CityId;
  name: string;
  lat: number;
  lon: number;
  h3_index: string;
  api_status: string;
  verified_status: 'VERIFIED' | 'SUSPECT' | 'GHOST' | 'DERATED';
  rated_kw: number;
  effective_kw: number;
  bays_total: number;
  bays_occupied: number;
  ghost_evidence_vehicles: string[];
  wave_slots: WaveSlot[];
}

export interface CausalStep {
  stage: string;
  label: string;
  latency_ms: number;
}

export interface SessionTotals {
  actions: number;
  realized_inr: number;
  cost_of_inaction_inr: number;
  sla_min_saved: number;
  wasted_trips_avoided: number;
}

export interface IfIgnored {
  text: string;
  shortfall_km: number;
  stops_missed: number;
  est_loss_inr: number;
  breach_eta_min: number | null;
}

export interface DispatchAction {
  action_id: string;
  created_ts_ms: number;
  decision_deadline_ts_ms?: number;
  status?: 'PROPOSED' | 'APPROVED' | 'OVERRIDDEN' | 'EXPIRED_UNACTIONED' | 'RESOLVED';
  city: CityId;
  action_type: 'STOP_HANDOFF_AND_CHARGE' | 'PARTIAL_CHARGE' | 'UNPLUG_NOW' | 'ADVISORY' | 'REROUTE';
  urgency?: 'CRITICAL' | 'HIGH' | 'NORMAL';
  primary_vehicle_id: string;
  partner_vehicle_id: string | null;
  target_charger_id: string;
  skipped_ghost_charger_ids?: string[];
  transferred_stops: string[];
  target_soc_pct: number;
  est_charge_min: number;
  est_sla_saved_min: number;
  est_cost_avoided_inr: number;
  realized_sla_saved_min?: number | null;
  realized_cost_avoided_inr?: number | null;
  override_reason?: string | null;
  decided_by?: string | null;
  decision_reason?: string | null;
  if_ignored?: IfIgnored;
  session_totals?: SessionTotals;
  summary: string;
  causal_chain: CausalStep[];
}

export interface DlqEvent {
  dlq_id: string;
  event_ts_ms?: number;
  rejected_ts_ms: number;
  vehicle_id: string;
  city: CityId;
  reject_reason: string;
  raw: Record<string, unknown>;
}

export interface PipelineMetrics {
  events_per_sec: number;
  e2e_latency_ms: number;
  dlq_count: number;
  dlq_count_by_city?: Record<string, number>;
  topic_rates: Record<string, number>;
  topic_last_event_ms?: Record<string, number>;
  stage_transform_ms?: Record<string, number | null>;
  session_totals?: SessionTotals;
  active_clients: number;
}

export interface AgentEvidence {
  type: 'van' | 'charger' | 'hazard' | 'action' | string;
  id: string;
}

export interface BriefingPriority {
  rank: number;
  headline: string;
  why: string;
  consequence_if_ignored: string;
  entity: AgentEvidence;
  action_id: string | null;
  deadline_ts_ms: number | null;
}

export interface AgentBriefing {
  headline: string;
  tone: 'OK' | 'WATCH' | 'ACTION';
  counts: {
    needs_action: number;
    watch: number;
    on_track: number;
  };
  priorities: BriefingPriority[];
  all_clear_note: string | null;
  evidence: AgentEvidence[];
  model_chip: string;
  generated_ts_ms: number;
}

export interface AgentDraftResult {
  driver_message: string;
  language: 'en' | 'hi' | 'mr';
  customer_notices: { stop_id: string; message: string }[];
  ops_log: string;
  evidence: AgentEvidence[];
  model_chip: string;
}

export interface AgentActivityItem {
  id: string;
  ts_ms: number;
  kind: string;
  action_id?: string | null;
  vehicle_id?: string | null;
  message: string;
  model_chip?: string | null;
}

export interface AgentAutopilotDecision {
  action_id: string;
  decision: 'AUTO_APPROVE' | 'ESCALATE';
  rationale: string;
  model_chip: string;
  ts_ms: number;
}

export interface AgentAutopilotState {
  enabled: boolean;
  decisions: Record<string, AgentAutopilotDecision>;
  pre_drafts: Record<string, AgentDraftResult>;
  activity: AgentActivityItem[];
}

export interface AgentTraceEntry {
  ts_ms: number;
  surface: string;
  model: string;
  chip: string;
  latency_ms: number;
  tokens: number | null;
  tool_calls: string[];
  fallback_reason: string | null;
}

export interface AgentHealth {
  ok: boolean;
  api_key_configured: boolean;
  primary_model: string;
  backup_model: string;
  primary_available: boolean;
  backup_available: boolean;
  primary_promoted_to_backup: boolean;
  force_primary_fail: boolean;
  circuit_breaker_open: boolean;
  active_model: string;
  active_chip: string;
  autopilot_enabled: boolean;
}
