// Every teacher page is wrapped in RoleShell: it checks the login and shows the teacher menu.
import RoleShell from "@/components/RoleShell";
export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  return <RoleShell role="teacher">{children}</RoleShell>;
}
