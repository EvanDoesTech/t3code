/** Bridge routes for the To-do page. The bridge forwards them to project-tracker's `/t3/*` API. */
export const PROJECT_TRACKER_TODOS_PATH = "/todos";
export const PROJECT_TRACKER_COMPLETE_PATH = "/todos/complete";

export interface ProjectTrackerProject {
  readonly id: string;
  readonly name: string;
  /** A custom uploaded image, else the linked site's favicon. */
  readonly iconSrc: string | null;
}

/** The email or meeting a batch of tasks came from. */
export interface ProjectTrackerGroup {
  readonly id: string;
  readonly kind: "email" | "meeting";
  readonly title: string;
  /** Sender for emails, "Fathom meeting" for meetings. */
  readonly subtitle: string;
  /** The Gmail thread or Fathom recording. */
  readonly url: string | null;
}

export interface ProjectTrackerTask {
  readonly id: string;
  readonly title: string;
  readonly completed: boolean;
  readonly completedAt: number | null;
  /** Null for inbox-only tasks. */
  readonly projectId: string | null;
  /** Null for tasks added by hand. */
  readonly groupId: string | null;
  /** Milliseconds since the epoch. */
  readonly createdAt: number;
}

/** Projects newest first, and project-tracker's latest 500 tasks newest first, done ones included. */
export interface ProjectTrackerSnapshot {
  readonly projects: ReadonlyArray<ProjectTrackerProject>;
  readonly groups: ReadonlyArray<ProjectTrackerGroup>;
  readonly tasks: ReadonlyArray<ProjectTrackerTask>;
}

export interface ProjectTrackerTodosResponse extends ProjectTrackerSnapshot {
  readonly fetchedAt: string | null;
  /** Why the last refresh failed, while older data is still served. */
  readonly error: string | null;
}

export interface ProjectTrackerCompleteRequest {
  readonly taskId: string;
  readonly completed: boolean;
}
