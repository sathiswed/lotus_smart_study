"use client";
import { useRef, useState } from "react";
import { api, json } from "@/lib/api";
import { Notice } from "@/components/Ui";
import type { Teacher } from "./shared";

export function StatusControl({ teacher, onSaved }: { teacher: Teacher; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deactivate = teacher.status === "active";
  const label = deactivate ? "Deactivate" : "Activate";
  return <>
    <button type="button" className={deactivate ? "danger" : "secondary"} onClick={() => { setReason(""); setError(""); dialog.current?.showModal(); }}>{label}</button>
    <dialog ref={dialog} aria-label={`${label} teacher`} onCancel={event => { if (busy) event.preventDefault(); }}>
      <form className="stack" onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError("");
        try {
          await api(`/admin/teachers/${teacher.id}/status`, { method: "PUT", body: json({ status: deactivate ? "inactive" : "active", expected_status: teacher.status, reason }) });
          dialog.current?.close(); onSaved();
        } catch (caught) { setError(caught instanceof Error ? caught.message : "Status could not be updated."); }
        finally { setBusy(false); }
      }}>
        <h2>{label} {teacher.name}?</h2>
        <p>{deactivate ? "Their sessions will be revoked and generation will stop. Students keep access to existing assigned tests and published results." : "The teacher will need to log in again."}</p>
        <label>Reason{!deactivate && " (optional)"}<textarea required={deactivate} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
        {error && <Notice kind="error">{error}</Notice>}
        <button disabled={busy || (deactivate && !reason.trim())} className={deactivate ? "danger" : undefined}>{busy ? "Saving…" : `Confirm ${label.toLowerCase()}`}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
      </form>
    </dialog>
  </>;
}
