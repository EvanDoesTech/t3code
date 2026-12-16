import {
  parseScopedProjectKey,
  scopeProjectRef,
  scopedProjectKey,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { projectTerminalRef } from "./projectTerminalRef";

const PROJECT_REF = scopeProjectRef("environment-a" as never, ProjectId.make("project-1"));

describe("projectTerminalRef", () => {
  it("produces a terminal owner key identical to the project key", () => {
    const ref = projectTerminalRef(PROJECT_REF);
    expect(scopedThreadKey(ref)).toBe(scopedProjectKey(PROJECT_REF));
    expect(scopedThreadKey(ref)).toBe("environment-a:project-1");
  });

  it("round-trips through parseScopedProjectKey back to the project ref", () => {
    const key = scopedThreadKey(projectTerminalRef(PROJECT_REF));
    expect(parseScopedProjectKey(key)).toEqual(PROJECT_REF);
  });
});
