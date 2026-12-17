import type { ReactNode } from "react";
import { RoleGate } from "@/components/AuthProvider";
import { AdminShell } from "./AdminShell";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RoleGate role="super_admin">
      <AdminShell>{children}</AdminShell>
    </RoleGate>
  );
}
