"use client";

import { useState } from "react";
import AuthGate from "@/components/auth/AuthGate";
import AppBar from "@/components/AppBar";
import LivePill from "@/components/LivePill";
import TransfersTab from "@/components/logistics/TransfersTab";
import { useCoalesced, useWmsLive } from "@/lib/live";

function TransfersPage({ userEmail, role }: { userEmail: string | null; role: "admin" | "staff" }) {
  const [flash, setFlash] = useState(0);
  const bump = useCoalesced(() => setFlash((f) => f + 1), 600);
  const live = useWmsLive((sig) => {
    if (sig.key === "logistics") bump();
  });
  return (
    <>
      <AppBar email={userEmail} role={role} />
      <div className="wrap stock">
        <div className="header">
          <div className="titleblock">
            <h1>Ενδοδιακινήσεις</h1>
            <p>
              <LivePill connected={live.connected} lastAt={live.lastAt} flash={flash} /> Δελτία διακίνησης μεταξύ των αποθηκών μας.
            </p>
          </div>
        </div>
        <TransfersTab userEmail={userEmail} tick={flash} />
      </div>
    </>
  );
}

export default function TransfersLoader() {
  return <AuthGate>{(session) => <TransfersPage userEmail={session.email} role={session.role} />}</AuthGate>;
}
