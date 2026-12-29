/**
 * The local bridge is a loopback sidecar on this PC (`apps/web/vite/localBridge.ts`). It does
 * what the installed app's server can't for this custom frontend: reads the project-tracker
 * to-dos and switches GitHub accounts. Callers prove themselves with a key the build bakes in.
 */
export const LOCAL_BRIDGE_PORT = 4791;
export const LOCAL_BRIDGE_HEADER = "x-t3-bridge";
