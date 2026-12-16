export const TICKTICK_BRIDGE_PORT = 4791;
export const TICKTICK_BRIDGE_HEADER = "x-t3-ticktick";

export interface TickTickBridgeTask {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly dueDate: string | null;
  readonly isAllDay: boolean;
  /** 0 none, 1 low, 3 medium, 5 high. */
  readonly priority: number;
  readonly sortOrder: number;
}

export interface TickTickBridgeTasksResponse {
  readonly tasks: ReadonlyArray<TickTickBridgeTask>;
  readonly fetchedAt: string | null;
  readonly error: string | null;
}
