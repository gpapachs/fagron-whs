"use client";

import AuthGate from "@/components/auth/AuthGate";
import AppBar from "@/components/AppBar";
import AdrBoard from "@/components/adr/AdrBoard";

export default function AdrLoader() {
  return (
    <AuthGate>
      {(session) => (
        <>
          <AppBar email={session.email} role={session.role} />
          <div className="wrap stock">
            <div className="header">
              <div className="titleblock">
                <h1>ADR / MSDS</h1>
                <p>Στοιχεία μεταφοράς (UN, κλάση, ομάδα συσκευασίας) των ενεργών πρώτων υλών, από την ενότητα 14 του MSDS της fagron.com.</p>
              </div>
            </div>
            <AdrBoard userEmail={session.email} />
          </div>
        </>
      )}
    </AuthGate>
  );
}
