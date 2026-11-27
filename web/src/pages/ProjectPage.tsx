import { Link, useNavigate, useParams } from "react-router-dom";

import { api } from "../api/client";
import { SchemaTab } from "../annotate/SchemaEditor";
import { useAuth } from "../components/auth";
import { Shell } from "../components/Shell";
import { ErrorBox, Loading, useAsync } from "../components/ui";
import { AgreementTab, ExportTab, StatsTab } from "../review/QualityTabs";
import { SettingsTab, UsersTab } from "./project/AdminTabs";
import { RecordingsTab } from "./project/RecordingsTab";
import { TasksTab } from "./project/TasksTab";
import { StatusBar } from "./ProjectsPage";

interface TabDef { key: string; label: string; show: boolean }

export default function ProjectPage() {
  const { pid = "", "*": rest = "" } = useParams();
  const nav = useNavigate();
  const { isAdmin, isReviewer } = useAuth();
  const project = useAsync(() => api.project(pid), [pid]);
  const tab = rest.split("/")[0] || "tasks";

  const tabs: TabDef[] = [
    { key: "tasks", label: "Tasks", show: true },
    { key: "recordings", label: "Recordings", show: isReviewer },
    { key: "schema", label: "Label schema", show: true },
    { key: "stats", label: "Progress", show: true },
    { key: "agreement", label: "Agreement", show: isReviewer },
    { key: "export", label: "Export", show: isReviewer },
    { key: "settings", label: "Settings", show: isAdmin },
    { key: "users", label: "Users", show: isAdmin },
  ];

  const p = project.data;
  return (
    <Shell crumbs={<><Link to="/">Projects</Link><span className="sep">/</span><span>{p?.name ?? "…"}</span></>}>
      {project.error ? <ErrorBox error={project.error} retry={project.reload} /> : null}
      {!p && project.loading && <Loading />}
      {p && (
        <>
          <div className="row" style={{ marginBottom: 12, alignItems: "flex-start" }}>
            <div className="grow col" style={{ gap: 4 }}>
              <div className="row">
                <h1>{p.name}</h1>
                {p.blind && <span className="badge">blind</span>}
                <span className="badge">schema v{p.schema_version}</span>
              </div>
              {p.description && <div className="muted">{p.description}</div>}
            </div>
            <div style={{ width: 380 }}><StatusBar counts={p.task_counts} /></div>
          </div>
          <div className="tabs">
            {tabs.filter((t) => t.show).map((t) => (
              <button key={t.key} className={tab === t.key ? "on" : ""} onClick={() => nav(`/projects/${pid}/${t.key}`)}>{t.label}</button>
            ))}
          </div>
          {tab === "tasks" && <TasksTab project={p} />}
          {tab === "recordings" && isReviewer && <RecordingsTab project={p} onCreated={project.reload} />}
          {tab === "schema" && <SchemaTab project={p} onSaved={project.reload} />}
          {tab === "stats" && <StatsTab project={p} />}
          {tab === "agreement" && isReviewer && <AgreementTab project={p} />}
          {tab === "export" && isReviewer && <ExportTab project={p} />}
          {tab === "settings" && isAdmin && <SettingsTab project={p} onSaved={project.reload} />}
          {tab === "users" && isAdmin && <UsersTab />}
        </>
      )}
    </Shell>
  );
}
