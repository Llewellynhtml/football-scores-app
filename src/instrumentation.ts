export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { registerNodeLifecycle } = await import("@/instrumentation-node");
  registerNodeLifecycle();
}
