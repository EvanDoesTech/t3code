import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ListTodoIcon } from "lucide-react";

import { useProjectTracker } from "~/projectTracker/projectTrackerStore";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebarMobile,
} from "../ui/sidebar";

/** One sidebar row that opens the To-do page, with a badge counting open project-tracker tasks. */
export function SidebarTodo() {
  const gt = useGT();
  const { tasks } = useProjectTracker();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const onTodoPage = useLocation({ select: (location) => /^\/todo\/?$/.test(location.pathname) });
  const openCount = tasks.filter((task) => !task.completed).length;

  return (
    <div className="shrink-0 border-t border-sidebar-border">
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={onTodoPage}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                void navigate({ to: "/todo" });
              }}
            >
              <ListTodoIcon />
              <span className="min-w-0 flex-1 truncate">{gt`To-do`}</span>
              {openCount > 0 ? (
                <span
                  aria-label={gt`${openCount} open to-dos`}
                  className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-2xs font-medium text-primary-foreground tabular-nums"
                >
                  {openCount}
                </span>
              ) : null}
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    </div>
  );
}
