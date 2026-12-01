"use client";

import AuthGate from "@/components/auth/AuthGate";
import OpenOrdersBoard from "@/components/openorders/OpenOrdersBoard";

export default function OpenOrdersLoader() {
  return <AuthGate>{(session) => <OpenOrdersBoard userEmail={session.email} role={session.role} />}</AuthGate>;
}
