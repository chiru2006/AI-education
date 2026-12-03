import RoleShell from "@/components/RoleShell";
export default function StudentLayout({ children }: { children: React.ReactNode }) {
  return <RoleShell role="student">{children}</RoleShell>;
}
