import { useState } from "react";

import type { RecordingDetail, SensorStats, Telemetry } from "../api/types";
import { fmtDateTime, fmtDuration, fmtNum, humanStatus } from "../lib/format";
import { TripMap } from "../map/TripMap";

const FAMILY_NAMES: Record<string, string> = {
  rpm: "Engine RPM", engine_load: "Engine load", fuel_level: "Fuel level", coolant_temp: "Coolant temp",
  intake_temp: "Intake temp", ambient_temp: "Ambient temp", battery: "Battery", imu: "IMU (accel / gyro)",
};

function StatusLine({ name, status }: { name: string; status: string }) {
  const ok = status === "summary_only" || status === "present";
  const text = ok ? (status === "summary_only" ? "trip summary" : "time series")
    : status === "no_telemetry" ? "no telemetry matched" : status === "not_found" ? `no ${name} for this trip` : humanStatus(status);
  return (
    <div className="row small">
      <span className={`dot ${ok ? "ok" : status === "ambiguous" || status === "unreadable" ? "warn" : "bad"}`} />
      <b style={{ width: 40 }}>{name}</b><span className="muted">{text}</span>
    </div>
  );
}

function isStats(v: unknown): v is SensorStats {
  return !!v && typeof v === "object" && "mean" in (v as object);
}

export function TripPanel({ rec, tel, blind }: { rec: RecordingDetail; tel: Telemetry | null; blind: boolean }) {
  const [showFindings, setShowFindings] = useState(true);
  const s = tel?.summary ?? null;
  const durMin = s?.duration_min ?? (rec.duration_s !== null ? rec.duration_s / 60 : null);
  const dist = s?.distance_mi ?? rec.distance_mi;
  const avg = dist !== null && dist !== undefined && durMin ? dist / (durMin / 60) : null;
  const sensors = s?.sensors ?? {};
  const fams = Object.keys(FAMILY_NAMES);
  return (
    <div>
      <div className="panel-section col">
        <div className="row">
          <h3 className="grow">{rec.kind === "trip" ? "Trip" : "Video-only session"}</h3>
          <span className="badge" title="A: GPS+OBD · B: GPS · C: OBD · D: video only">case {rec.case_code}</span>
        </div>
        <dl className="kv">
          <dt>Start</dt><dd>{fmtDateTime(rec.started_at)}</dd>
          <dt>End</dt><dd>{fmtDateTime(rec.ended_at)}</dd>
          <dt>Duration</dt><dd>{fmtDuration(rec.duration_s)}</dd>
          <dt>Video</dt><dd>{fmtDuration(rec.video_s)} in {rec.clip_count} clips</dd>
          <dt>Distance</dt><dd>{dist === null || dist === undefined ? "–" : `${fmtNum(dist)} mi`}</dd>
          <dt>Avg speed</dt><dd>{avg === null ? "–" : <>{fmtNum(avg)} mph <span className="faint tiny">(distance ÷ duration, incl. stops)</span></>}</dd>
          <dt>Time basis</dt><dd className="small">{rec.time_basis ?? "–"}</dd>
          {!blind && rec.places && <><dt>Area</dt><dd className="small">{[rec.places.start_city, rec.places.start_county].filter(Boolean).join(", ") || "–"}</dd></>}
        </dl>
        {rec.time_basis?.startsWith("device_clock") && (
          <div className="notice warn tiny">Times come from the dashcam clock, which can be wrong (RTC resets). Trust the on-screen overlay over the wall-clock shown here.</div>
        )}
      </div>
      <div className="panel-section col" style={{ gap: 4 }}>
        <h4>Telemetry</h4>
        <StatusLine name="GPS" status={rec.gps_status} />
        <StatusLine name="OBD" status={rec.obd_status} />
        <StatusLine name="IMU" status={rec.imu_status} />
        {tel && <div className="faint tiny">{tel.note}</div>}
        {tel?.offset_to_video_s !== null && tel?.offset_to_video_s !== undefined && (
          <div className="faint tiny">First clip starts {fmtNum(tel.offset_to_video_s, 0)} s after the trip start ({tel.alignment_method}).</div>
        )}
      </div>
      <div className="panel-section">
        <TripMap start={rec.start} end={rec.end} gpsStatus={rec.gps_status} />
      </div>
      {s && (
        <div className="panel-section">
          <h4 style={{ marginBottom: 6 }}>Sensor summary <span className="faint tiny" style={{ textTransform: "none" }}>units as recorded</span></h4>
          <table className="table compact small">
            <thead><tr><th>Signal</th><th className="num">n</th><th className="num">mean</th><th className="num">min</th><th className="num">max</th></tr></thead>
            <tbody>
              {fams.map((f) => {
                const fam = sensors[f];
                if (!fam) {
                  return <tr key={f}><td>{FAMILY_NAMES[f]}</td><td colSpan={4} className="faint">not observed on this trip</td></tr>;
                }
                return Object.entries(fam).filter(([m]) => m !== "_observations").map(([m, v], i) => isStats(v) ? (
                  <tr key={`${f}:${m}`}>
                    <td>{i === 0 ? FAMILY_NAMES[f] : ""} <span className="faint tiny">{m}</span></td>
                    <td className="num">{fmtNum(v.n, 0)}</td><td className="num">{fmtNum(v.mean, 2)}</td>
                    <td className="num">{fmtNum(v.min, 2)}</td><td className="num">{fmtNum(v.max, 2)}</td>
                  </tr>
                ) : null);
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-section">
        <div className="row"><h4 className="grow">Data quality · {rec.findings.length}</h4>
          <button className="ghost sm" onClick={() => setShowFindings(!showFindings)}>{showFindings ? "Hide" : "Show"}</button></div>
        {showFindings && (rec.findings.length === 0 ? <div className="faint small">No findings for this recording.</div> : (
          <div className="col" style={{ gap: 4, marginTop: 6 }}>
            {rec.findings.map((f) => (
              <div key={f.id} className="row small">
                <span className={`badge ${f.severity === "error" ? "bad" : f.severity === "warn" ? "warn" : ""}`}>{f.severity}</span>
                <code className="small">{f.code}</code>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
