// Every student page is wrapped in RoleShell: it checks the login and shows the student menu.
import RoleShell from "@/components/RoleShell";
export default function StudentLayout({ children }: { children: React.ReactNode }) {
  return <RoleShell role="student">{children}</RoleShell>;
}
