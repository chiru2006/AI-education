import RoleShell from "@/components/RoleShell";
export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  return <RoleShell role="teacher">{children}</RoleShell>;
}
